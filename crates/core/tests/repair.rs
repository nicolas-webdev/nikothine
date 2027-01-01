//! A made-up home folder with five common problems.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};

use nikothine_core::instructions::instructions;
use nikothine_core::repair::{Fix, Mode, Wanted, apply, apply_all, fixes, history, undo};
use nikothine_core::{AgentId, Env, scan};
use tempfile::TempDir;

struct Home(TempDir);

fn rules(topic: &str) -> String {
    let lines = (1..=12).map(|n| format!("- Rule {n} about {topic}.\n"));
    lines.collect()
}

fn skill(name: &str, more: &str) -> String {
    format!("---\nname: {name}\ndescription: Does it. {more}\n---\nText.\n")
}

const GROK: &str = "# mine\n[models]\ndefault = \"SECRET-MARKER\"\n";
const FX_SOURCE: &str = ".agents/leading.md";
const MANAGED: &str = r#"{"paths": ["agent-kit"]}"#;

impl Home {
    fn broken() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        let claude_only = skill("chrome", "Its tools are named mcp__claude-in-chrome__*.");
        let cursor = format!("---\nalwaysApply: true\n---\n{}", rules("shared"));
        let old = rules("leading").replace("Rule 3 ", "Old rule 3 ");
        let search =
            "---\nname: search\ndescription: Searches.\nallowed-tools: Bash(rg:*)\n---\nText.\n";
        for (path, text) in [
            (".agents/AGENTS.md", rules("shared")),
            (".agents/skills/chrome/SKILL.md", claude_only),
            (".claude/skills/.trash/1/gone/SKILL.md", skill("gone", "")),
            (".claude/skills/search/SKILL.md", search.into()),
            ("bin/brew", String::new()),
            (".codex/config.toml", String::new()),
            (".grok/config.toml", GROK.into()),
            (".cursor/rules/notes.mdc", cursor),
            (
                ".cursor/rules/ui.mdc",
                "---\nalwaysApply: true\n---\nDesign well.\n".into(),
            ),
            (
                ".config/opencode/opencode.json",
                "{\n  \"model\": \"x\"\n}\n".into(),
            ),
            (
                &format!("{}/managed.json", nikothine_core::DATA_DIR),
                MANAGED.into(),
            ),
            (FX_SOURCE, rules("leading")),
            (".fx/AGENTS.md", old),
        ] {
            home.write(path, &text);
        }
        for dir in [".codex", ".grok"] {
            symlink(
                home.path(".agents/AGENTS.md"),
                home.path(dir).join("AGENTS.md"),
            )
            .unwrap();
        }
        let private = fs::Permissions::from_mode(0o600);
        fs::set_permissions(home.path(".grok/config.toml"), private).unwrap();
        home
    }

    fn path(&self, path: &str) -> PathBuf {
        self.0.path().canonicalize().unwrap().join(path)
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.path(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn env(&self) -> Env {
        Env::new(self.path(""), vec![self.path("bin")])
    }

    fn fixes(&self) -> Vec<Fix> {
        let env = self.env();
        let scan = scan(&env);
        fixes(&env, &scan, &instructions(&env, &scan, None))
    }

    fn fix(&self, id: &str) -> Fix {
        let found = self.fixes().into_iter().find(|f| f.id == id);
        found.unwrap_or_else(|| panic!("no fix {id}"))
    }

    /// Every file, link and folder outside nikothine's own data.
    fn everything(&self) -> BTreeMap<PathBuf, (u32, Vec<u8>)> {
        fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, (u32, Vec<u8>)>) {
            for path in fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()) {
                let about = path.symlink_metadata().unwrap();
                let bytes = if about.is_symlink() {
                    fs::read_link(&path)
                        .unwrap()
                        .into_os_string()
                        .into_encoded_bytes()
                } else if about.is_dir() {
                    if path.ends_with("Library") || path.ends_with(".local") {
                        continue;
                    }
                    walk(&path, out);
                    Vec::new()
                } else {
                    fs::read(&path).unwrap()
                };
                out.insert(path, (about.permissions().mode(), bytes));
            }
        }
        let mut out = BTreeMap::new();
        walk(&self.path(""), &mut out);
        out
    }
}

#[test]
fn finds_the_problems_and_nothing_is_left_after_the_repairs() {
    let home = Home::broken();
    let ids: Vec<String> = home.fixes().into_iter().map(|f| f.id).collect();
    let expected = [
        "blocked-skills",
        "trash",
        "loads-twice",
        "missing-rules-opencode",
        "outdated-copy-fx",
        "missing-command-rg",
    ];
    assert_eq!(ids, expected);
    for id in &expected[..5] {
        let fix = home.fix(id);
        assert_eq!(fix.error, None);
        apply(&home.env(), &fix, &fix.stamp).unwrap();
    }
    let left: Vec<String> = home.fixes().into_iter().map(|f| f.id).collect();
    assert_eq!(left, ["missing-command-rg"]);

    let env = home.env();
    let scan = scan(&env);
    for agent in [AgentId::Grok, AgentId::OpenCode] {
        assert!(
            !scan
                .entries(agent)
                .any(|e| e.is_loaded() && e.call_name == "chrome")
        );
    }
    let read = instructions(&env, &scan, None);
    let grok = read
        .agents
        .iter()
        .find(|a| a.agent == AgentId::Grok)
        .unwrap();
    let paths: Vec<_> = grok.files.iter().map(|f| env.short(&f.path)).collect();
    assert_eq!(paths, ["~/.grok/AGENTS.md", "~/.grok/rules/ui.md"]);
}

#[test]
fn a_missing_command_is_offered_only_with_homebrew() {
    let home = Home::broken();
    let fix = home.fix("missing-command-rg");
    assert_eq!(fix.command.as_deref(), Some("brew install ripgrep"));
    fs::remove_file(home.path("bin/brew")).unwrap();
    assert!(home.fixes().iter().all(|f| f.id != "missing-command-rg"));
}

#[test]
fn a_file_that_an_installer_writes_is_left_to_the_installer() {
    let home = Home::broken();
    let path = home.path(".fx/AGENTS.md");
    let old = fs::read_to_string(&path).unwrap();
    let mark = "<!-- generated by install.sh; do not edit -->\n";
    fs::write(&path, format!("{mark}{old}")).unwrap();
    let fix = home.fix("outdated-copy-fx");
    assert!(fix.edits.is_empty());
    assert!(fix.error.as_ref().unwrap().contains("installer"));
    assert!(apply(&home.env(), &fix, &fix.stamp).is_err());
}

#[test]
fn undo_restores_every_byte() {
    let home = Home::broken();
    let before = home.everything();
    for fix in [
        "blocked-skills",
        "loads-twice",
        "missing-rules-opencode",
        "outdated-copy-fx",
    ] {
        let fix = home.fix(fix);
        apply(&home.env(), &fix, &fix.stamp).unwrap();
    }
    assert_ne!(home.everything(), before);
    let all = history(&home.env()).unwrap();
    assert_eq!(all.len(), 4);
    // `loads-twice` changed Grok's settings after `blocked-skills` did, so that one has to wait.
    let first = all.iter().find(|r| r.fix == "blocked-skills").unwrap();
    let error = undo(&home.env(), &first.id).unwrap_err().to_string();
    assert!(
        error.contains("undo “Grok Build reads the same rules twice” first"),
        "{error}"
    );
    for receipt in &all {
        undo(&home.env(), &receipt.id).unwrap();
    }
    assert_eq!(home.everything(), before);
    assert!(history(&home.env()).unwrap().iter().all(|r| r.undone));
    assert!(undo(&home.env(), &first.id).is_err());
}

#[test]
fn an_old_preview_is_refused() {
    let home = Home::broken();
    let fix = home.fix("trash");
    home.write(".grok/config.toml", "[models]\n");
    let before = home.everything();
    assert!(apply(&home.env(), &fix, &fix.stamp).is_err());
    let now = home.fix("trash");
    assert!(apply(&home.env(), &now, &fix.stamp).is_err());
    assert_eq!(home.everything(), before);
    assert!(history(&home.env()).unwrap().is_empty());
}

#[test]
fn a_change_that_fails_halfway_is_put_back() {
    let home = Home::broken();
    let fix = home.fix("blocked-skills");
    assert_eq!(fix.edits.len(), 2);
    // The second file cannot be written.
    let locked = home.path(".config/opencode");
    let original = fs::metadata(&locked).unwrap().permissions();
    let before = home.everything();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o500)).unwrap();
    let result = apply(&home.env(), &fix, &fix.stamp);
    // The mode it had, which depends on the umask.
    fs::set_permissions(&locked, original).unwrap();
    assert!(
        result
            .unwrap_err()
            .to_string()
            .contains("nothing was changed")
    );
    assert_eq!(home.everything(), before);
    assert!(history(&home.env()).unwrap().is_empty());
}

#[test]
fn a_link_stays_a_link_and_files_of_an_installer_are_left_alone() {
    let home = Home::broken();
    let config = home.path(".grok/config.toml");
    fs::rename(&config, home.path("dotfile.toml")).unwrap();
    symlink(home.path("dotfile.toml"), &config).unwrap();
    let fix = home.fix("trash");
    apply(&home.env(), &fix, &fix.stamp).unwrap();
    assert!(config.symlink_metadata().unwrap().is_symlink());
    assert!(
        fs::read_to_string(home.path("dotfile.toml"))
            .unwrap()
            .contains(".trash")
    );

    let owned = home.path("agent-kit/grok.toml");
    fs::create_dir_all(home.path("agent-kit")).unwrap();
    fs::write(&owned, GROK).unwrap();
    fs::remove_file(&config).unwrap();
    symlink(&owned, &config).unwrap();
    let fix = home.fix("trash");
    assert!(
        fix.error
            .as_ref()
            .unwrap()
            .contains("belongs to the installer")
    );
    assert!(apply(&home.env(), &fix, &fix.stamp).is_err());
    assert_eq!(fs::read_to_string(&owned).unwrap(), GROK);
}

#[test]
fn the_preview_shows_no_other_line_and_saved_files_are_private() {
    let home = Home::broken();
    let all = serde_json::to_string(&home.fixes()).unwrap();
    assert!(all.contains(".trash") && !all.contains("SECRET-MARKER"));
    let fix = home.fix("trash");
    let receipt = apply(&home.env(), &fix, &fix.stamp).unwrap();
    let dir = home
        .path(&format!("{}/changes", nikothine_core::DATA_DIR))
        .join(receipt.id);
    let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;
    assert_eq!((mode(&dir), mode(&dir.join("0"))), (0o700, 0o600));
    assert_eq!(mode(&home.path(".grok/config.toml")), 0o600);
}

#[test]
fn only_safe_repairs_are_automatic() {
    let automatic: Vec<String> = Home::broken()
        .fixes()
        .into_iter()
        .filter(|f| f.mode == Mode::Automatic)
        .map(|f| f.id)
        .collect();
    assert_eq!(
        automatic,
        ["blocked-skills", "trash", "missing-rules-opencode"]
    );
}

#[test]
fn a_healthy_home_needs_nothing() {
    let home = Home(tempfile::tempdir().unwrap());
    home.write(".agents/AGENTS.md", &rules("shared"));
    home.write(".agents/skills/a/SKILL.md", &skill("a", ""));
    home.write(".claude/CLAUDE.md", "@~/.agents/AGENTS.md\n");
    for dir in [".codex", ".config/opencode"] {
        fs::create_dir_all(home.path(dir)).unwrap();
        symlink(
            home.path(".agents/AGENTS.md"),
            home.path(dir).join("AGENTS.md"),
        )
        .unwrap();
    }
    assert!(home.fixes().is_empty());
}

#[test]
fn several_repairs_share_a_file_and_an_old_preview_stops_only_its_own() {
    let home = Home::broken();
    let mut wanted: Vec<Wanted> = ["blocked-skills", "trash", "missing-rules-opencode"]
        .map(|id| Wanted {
            id: id.into(),
            stamp: home.fix(id).stamp,
        })
        .into();
    wanted[2].stamp = "old".into();
    let done = apply_all(&home.env(), &wanted);
    let made: Vec<&str> = done.made.iter().map(|r| r.fix.as_str()).collect();
    assert_eq!(made, ["blocked-skills", "trash"]);
    assert_eq!(done.failed.len(), 1);
    assert!(!home.path(".config/opencode/AGENTS.md").exists());
}

#[test]
fn monitoring_rechecks_approval_and_can_undo_the_only_change() {
    use nikothine_core::machine::approved_repair;
    let home = Home::broken();
    let before = home.everything();
    let fix = home.fix("trash");
    let mut approval = Wanted {
        id: fix.id,
        stamp: "stale".into(),
    };
    assert!(approved_repair(&home.env(), &approval).is_err());
    assert_eq!(home.everything(), before);
    approval.stamp = fix.stamp;
    let receipt = approved_repair(&home.env(), &approval).unwrap();
    assert_ne!(home.everything(), before);
    assert!(approved_repair(&home.env(), &approval).is_err());
    undo(&home.env(), &receipt.id).unwrap();
    assert_eq!(home.everything(), before);
}

#[test]
fn a_link_to_a_folder_that_is_gone_can_be_removed() {
    let home = Home::broken();
    let link = home.path(".gemini/config/skills/old");
    fs::create_dir_all(link.parent().unwrap()).unwrap();
    symlink("../../../.agents/skills/old", &link).unwrap();
    let before = home.everything();
    let fix = home.fix("broken-links");
    assert_eq!(
        (fix.mode, &*fix.skills),
        (Mode::Review, &["old".into()][..])
    );
    let approval = Wanted {
        id: fix.id.clone(),
        stamp: fix.stamp.clone(),
    };
    assert!(nikothine_core::machine::approved_repair(&home.env(), &approval).is_err());
    assert!(link.is_symlink());
    let receipt = apply(&home.env(), &fix, &fix.stamp).unwrap();
    assert!(!link.is_symlink());
    assert!(!home.fixes().iter().any(|f| f.id == "broken-links"));
    undo(&home.env(), &receipt.id).unwrap();
    assert_eq!(home.everything(), before);
}

#[test]
fn a_repair_on_a_protected_file_says_so_before_it_is_applied() {
    let home = Home::broken();
    let before = home.fix("blocked-skills");
    let chosen = [".grok/config.toml".to_string()].into();
    nikothine_core::repair::protection::save(&home.env(), &Default::default(), &chosen).unwrap();
    let after = home.fix("blocked-skills");
    assert!(after.error.as_deref().unwrap().contains("is protected"));
    assert_eq!(home.fix("outdated-copy-fx").error, None);
    assert!(apply(&home.env(), &before, &before.stamp).is_err());
    assert!(apply(&home.env(), &after, &after.stamp).is_err());
}
