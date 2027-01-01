//! User-managed files. Persist only identifiers from this allowlist, never their contents.
use anyhow::ensure;
use std::{collections::BTreeSet, path::Path};

use super::change::{Edit, place};
use crate::{Env, store};

pub const SETTINGS: &[&str] = &[
    ".claude/settings.json",
    ".claude.json",
    ".codex/config.toml",
    ".grok/config.toml",
    ".config/opencode/opencode.json",
    ".config/opencode/opencode.jsonc",
    ".gemini/config/mcp_config.json",
    ".gemini/settings.json",
    ".cursor/mcp.json",
    ".fx/settings.json",
    ".fx/mcp.json",
];

pub const INSTRUCTIONS: &[&str] = &[
    ".agents/AGENTS.md",
    ".claude/CLAUDE.md",
    ".codex/AGENTS.md",
    ".grok/AGENTS.md",
    ".config/opencode/AGENTS.md",
    ".gemini/AGENTS.md",
    ".fx/AGENTS.md",
];

const NAME: &str = "protected-files.json";
type Paths = BTreeSet<String>;

fn validate(paths: &Paths) -> anyhow::Result<()> {
    ensure!(
        paths
            .iter()
            .all(|p| SETTINGS.contains(&p.as_str()) || INSTRUCTIONS.contains(&p.as_str())),
        "Unknown protected file. Update nikothine before changing files."
    );
    Ok(())
}

pub fn read(env: &Env) -> anyhow::Result<Paths> {
    let protected = store::read(env, NAME)?.unwrap_or_default();
    validate(&protected)?;
    Ok(protected)
}

pub fn save(env: &Env, expected: &Paths, next: &Paths) -> anyhow::Result<()> {
    validate(next)?;
    let _lock = store::lock(env)?;
    ensure!(
        read(env)? == *expected,
        "Protection changed. Reload the list and try again."
    );
    store::write(env, NAME, next)
}

// Check the link's location as well as its target. A folder replacement must
// also respect a protected file inside that folder.
fn covers(edit: &Path, protected: &Path) -> bool {
    protected.starts_with(edit) || edit.starts_with(protected)
}

pub(crate) fn check(env: &Env, edits: &[Edit]) -> anyhow::Result<()> {
    let protected = read(env)?;
    if protected.is_empty() {
        return Ok(());
    }
    let locations: Vec<_> = edits.iter().map(|e| place(&e.path)).collect();
    for name in protected {
        let path = env.home.join(&name);
        let location = place(&path);
        let target = path.canonicalize().ok();
        ensure!(
            !locations
                .iter()
                .any(|edit| covers(edit, &location)
                    || target.as_ref().is_some_and(|p| covers(edit, p))),
            "~/{name} is protected. No files in this change were written. Review file protection in Settings on that machine."
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::repair::change::{Label, apply, history, undo};
    use std::fs;

    fn label() -> Label<'static> {
        Label {
            fix: "fixture",
            title: "fixture",
            skill: None,
        }
    }

    #[test]
    fn protection_after_preview_blocks_whole_batch_but_allows_undo() {
        let temp = tempfile::tempdir().unwrap();
        let env = Env::new(temp.path(), vec![]);
        let path = env.home.join(".claude/settings.json");
        let other = env.home.join(".codex/config.toml");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{}").unwrap();
        let first = Edit::write(&env, &path, "{ }".into()).unwrap().unwrap();
        let receipt = apply(&env, label(), &[first]).unwrap();
        let edits = [
            Edit::write(&env, &other, "other".into()).unwrap().unwrap(),
            Edit::write(&env, &path, "{  }".into()).unwrap().unwrap(),
        ];
        let chosen = Paths::from([".claude/settings.json".into()]);
        save(&env, &Paths::new(), &chosen).unwrap();
        let error = apply(&env, label(), &edits).unwrap_err().to_string();
        assert!(error.contains("is protected"), "{error}");
        assert_eq!(history(&env).unwrap().len(), 1);
        assert!(!other.exists());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ }");
        undo(&env, &receipt.id).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), "{}");
        assert!(save(&env, &Paths::new(), &Paths::new()).is_err());
        save(&env, &chosen, &Paths::new()).unwrap();
        assert!(read(&env).unwrap().is_empty());
    }

    #[test]
    fn reject_unknown_files_and_protect_symlink_targets_and_missing_files() {
        let temp = tempfile::tempdir().unwrap();
        let env = Env::new(temp.path(), vec![]);
        assert!(save(&env, &Paths::new(), &Paths::from(["../file".into()])).is_err());
        let chosen = Paths::from([".claude.json".into(), ".fx/mcp.json".into()]);
        save(&env, &Paths::new(), &chosen).unwrap();
        let target = env.home.join("target");
        fs::write(&target, "{}").unwrap();
        std::os::unix::fs::symlink(&target, env.home.join(".claude.json")).unwrap();
        for path in [target, env.home.join(".fx/mcp.json")] {
            let edit = Edit::write(&env, &path, "new".into()).unwrap().unwrap();
            assert!(check(&env, &[edit]).is_err());
        }
    }
}
