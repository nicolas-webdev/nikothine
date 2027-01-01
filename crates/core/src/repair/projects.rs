//! Opt-in Claude Code instructions in one checkout. Only the fixed block at the
//! start of CLAUDE.local.md belongs to us. Never send the rest to the webview.
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};

use super::{Edit, Label, Preview, Receipt, change};
use crate::Env;

const START: &str = "<!-- nikothine project instructions -->";
const END: &str = "<!-- end nikothine project instructions -->";
const LIMIT: usize = 1 << 20;
const FILE: &str = "CLAUDE.local.md";
pub(super) const FIX: &str = "project-instructions";

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    pub plan: bool,
    pub tests: bool,
}

impl Preferences {
    fn block(self) -> String {
        if self == Self::default() {
            return String::new();
        }
        let mut lines = vec![START];
        if self.plan {
            lines.push("- Before editing files, show me a short plan and wait for my approval.");
        }
        if self.tests {
            lines.push("- After making changes, run the relevant tests and report any failures or skipped checks.");
        }
        lines.push(END);
        lines.join("\n") + "\n\n"
    }
}

fn split(text: &str) -> anyhow::Result<(Preferences, &str)> {
    for (plan, tests) in [(true, false), (false, true), (true, true), (false, false)] {
        let prefs = Preferences { plan, tests };
        if let Some(rest) = text.strip_prefix(&prefs.block()) {
            ensure!(
                !rest.contains(START) && !rest.contains(END),
                "The project instruction block was moved or edited. Check CLAUDE.local.md first."
            );
            return Ok((prefs, rest));
        }
    }
    unreachable!("the empty prefix always matches")
}

fn checkout(env: &Env, root: &Path) -> anyhow::Result<(u64, u64)> {
    let home = env.home.canonicalize()?;
    ensure!(
        !env.over_ssh
            && root.is_absolute()
            && root.canonicalize()? == root
            && !home.starts_with(root)
            && root != home.join(".claude"),
        "Choose a local repository folder without symbolic links."
    );
    let folder = fs::symlink_metadata(root)?;
    let git =
        fs::symlink_metadata(root.join(".git")).context("Choose the root of a Git repository.")?;
    ensure!(
        folder.is_dir() && (git.is_dir() || git.is_file()),
        "Choose a Git checkout without links."
    );
    Ok((folder.dev(), folder.ino()))
}

pub(super) fn validate_target(env: &Env, path: &Path) -> anyhow::Result<(u64, u64)> {
    let root = path.parent().context("Missing project folder")?;
    let identity = checkout(env, root)?;
    ensure!(path == root.join(FILE), "Invalid project file");
    match fs::symlink_metadata(path) {
        Ok(meta) => ensure!(
            meta.is_file() && meta.nlink() == 1 && meta.len() <= LIMIT as u64,
            "Choose a regular CLAUDE.local.md file under 1 MB without links."
        ),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(e.into()),
    }
    Ok(identity)
}

#[derive(Clone, Serialize)]
pub struct Project {
    path: PathBuf,
    #[serde(skip)]
    identity: (u64, u64),
    current: Preferences,
}

impl Project {
    pub fn select(env: &Env, root: &Path) -> anyhow::Result<Self> {
        let path = root.join(FILE);
        let identity = validate_target(env, &path)?;
        let (current, _) = split(&super::read(&path)?)?;
        Ok(Self {
            path,
            identity,
            current,
        })
    }

    pub fn preview(&self, env: &Env, wanted: Preferences) -> anyhow::Result<Preview> {
        ensure!(
            validate_target(env, &self.path)? == self.identity,
            "The project folder changed. Choose it again."
        );
        let edit = Edit::project(env, &self.path, |text| {
            let (current, rest) = split(text)?;
            ensure!(
                current == self.current,
                "The instructions changed. Choose the project again."
            );
            ensure!(current != wanted, "No project instructions changed.");
            let before = current.block();
            let after = wanted.block();
            ensure!(
                after.len() + rest.len() <= LIMIT,
                "The updated file would exceed 1 MB."
            );
            Ok((
                format!("{after}{rest}"),
                crate::compare::hunks(&before, &after, 0),
            ))
        })?;
        let edits = vec![edit];
        Ok(Preview {
            title: "Update Claude Code project instructions".into(),
            notes: vec![],
            stamp: change::stamp(&edits),
            edits,
        })
    }

    pub fn apply(&self, env: &Env, wanted: Preferences, stamp: &str) -> anyhow::Result<Receipt> {
        let preview = self.preview(env, wanted)?;
        ensure!(
            stamp == preview.stamp,
            "The project changed. Preview it again."
        );
        change::apply(
            env,
            Label {
                fix: FIX,
                title: &preview.title,
                skill: None,
            },
            &preview.edits,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    const BOTH: Preferences = Preferences {
        plan: true,
        tests: true,
    };

    fn fixture() -> (tempfile::TempDir, Env, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
        let root = env.home.join("checkout");
        fs::create_dir_all(root.join(".git")).unwrap();
        (temp, env, root)
    }

    #[test]
    fn private_text_stays_local_and_undo_restores_exact_bytes() {
        let (_temp, env, root) = fixture();
        let path = root.join(FILE);
        let private = "private-token\r\nno final newline";
        fs::write(&path, private).unwrap();
        fs::write(env.home.join(FILE), "global").unwrap();
        let project = Project::select(&env, &root).unwrap();
        let preview = project.preview(&env, BOTH).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), private);
        assert_eq!(preview.edits[0].path, path);
        let json = serde_json::to_string(&(&project, &preview)).unwrap();
        assert!(!json.contains("private-token"));
        assert!(json.contains("wait for my approval"));
        assert!(json.contains("run the relevant tests"));
        assert!(project.apply(&env, BOTH, "").is_err());
        let receipt = project.apply(&env, BOTH, &preview.stamp).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), BOTH.block() + private);
        assert_eq!(fs::read_to_string(env.home.join(FILE)).unwrap(), "global");
        assert!(
            !serde_json::to_string(&change::history(&env).unwrap())
                .unwrap()
                .contains("private-token")
        );
        let selected = Project::select(&env, &root).unwrap();
        assert_eq!(selected.current, BOTH);
        assert!(selected.preview(&env, BOTH).is_err());
        let remove = selected.preview(&env, Preferences::default()).unwrap();
        assert!(
            !serde_json::to_string(&remove)
                .unwrap()
                .contains("private-token")
        );
        change::undo(&env, &receipt.id).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), private);
    }

    #[test]
    fn new_file_is_scoped_and_stale_or_redirected_edits_are_refused() {
        let (_temp, env, root) = fixture();
        let project = Project::select(&env, &root).unwrap();
        let path = root.join(FILE);
        let preview = project.preview(&env, BOTH).unwrap();
        assert!(!path.exists());
        let receipt = project.apply(&env, BOTH, &preview.stamp).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), BOTH.block());
        let moved = env.home.join("moved");
        fs::rename(&root, &moved).unwrap();
        symlink(&moved, &root).unwrap();
        assert!(change::undo(&env, &receipt.id).is_err());
        fs::rename(&root, env.home.join("link")).unwrap();
        fs::rename(moved, &root).unwrap();
        change::undo(&env, &receipt.id).unwrap();
        assert!(!path.exists());
        fs::write(&path, "later").unwrap();
        assert!(project.apply(&env, BOTH, &preview.stamp).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "later");
        let new = project.preview(&env, BOTH).unwrap();
        let other = env.home.join("other");
        fs::rename(&path, &other).unwrap();
        symlink(&other, &path).unwrap();
        assert!(project.apply(&env, BOTH, &new.stamp).is_err());
        assert_eq!(fs::read_to_string(&other).unwrap(), "later");
    }

    #[test]
    fn worktree_can_disable_instructions_without_touching_the_rest() {
        let (_temp, env, root) = fixture();
        let worktree = env.home.join("worktree");
        fs::create_dir(&worktree).unwrap();
        fs::write(
            worktree.join(".git"),
            "gitdir: ../checkout/.git/worktrees/worktree",
        )
        .unwrap();
        let original = "Keep this note.\n";
        let path = worktree.join(FILE);
        fs::write(&path, BOTH.block() + original).unwrap();
        let project = Project::select(&env, &worktree).unwrap();
        let off = Preferences::default();
        let preview = project.preview(&env, off).unwrap();
        assert!(
            project
                .apply(
                    &env,
                    Preferences {
                        plan: true,
                        tests: false
                    },
                    &preview.stamp
                )
                .is_err()
        );
        let receipt = project.apply(&env, off, &preview.stamp).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        assert!(!root.join(FILE).exists());
        change::undo(&env, &receipt.id).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), BOTH.block() + original);
    }

    #[test]
    fn rejects_unscoped_folders_links_and_modified_markers() {
        let (_temp, env, root) = fixture();
        fs::create_dir(env.home.join(".git")).unwrap();
        assert!(Project::select(&env, &env.home).is_err());
        assert!(Project::select(&env, Path::new("checkout")).is_err());
        assert!(Project::select(&env, &root.join(".git")).is_err());
        let link = env.home.join("alias");
        symlink(&root, &link).unwrap();
        assert!(Project::select(&env, &link).is_err());
        fs::write(root.join(FILE), format!("{START}\nprivate-token")).unwrap();
        assert!(Project::select(&env, &root).is_err());
    }
}
