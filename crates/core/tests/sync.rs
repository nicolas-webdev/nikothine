//! Copies of a skill, and versions of a plugin, that are no longer the same.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use nikothine_core::instructions::instructions;
use nikothine_core::repair::{
    Action, Fix, Mode, Receipt, Wanted, What, apply_all, change_skill, fixes, preview, undo,
};
use nikothine_core::{AgentId, Env, scan};
use tempfile::TempDir;

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        for dir in [
            ".claude/skills",
            ".codex/skills",
            ".grok/skills",
            ".fx/skills",
        ] {
            fs::create_dir_all(home.path(dir)).unwrap();
        }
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

    /// `age` in days.
    fn skill(&self, dir: &str, text: &str, age: u64) {
        let file = format!("{dir}/SKILL.md");
        self.write(
            &file,
            &format!("---\nname: notes\ndescription: d\n---\n{text}\n"),
        );
        let then = SystemTime::now() - Duration::from_secs(age * 86_400);
        let file = fs::File::options()
            .write(true)
            .open(self.path(&file))
            .unwrap();
        file.set_modified(then).unwrap();
    }

    fn env(&self) -> Env {
        Env::new(self.path(""), Vec::new())
    }

    fn fixes(&self) -> Vec<Fix> {
        let env = self.env();
        let scan = scan(&env);
        fixes(&env, &scan, &instructions(&env, &scan, None))
    }

    fn drift(&self) -> Option<Fix> {
        self.fixes().into_iter().find(|f| f.id == "out-of-sync")
    }

    fn repair(&self) -> Receipt {
        let fix = self.drift().unwrap();
        let wanted = Wanted {
            id: fix.id,
            stamp: fix.stamp,
        };
        let mut done = apply_all(&self.env(), &[wanted]);
        assert_eq!(done.failed, Vec::<String>::new());
        done.made.remove(0)
    }

    fn sync(&self, from: &str) -> anyhow::Result<Receipt> {
        let env = self.env();
        let action = Action::Sync {
            skill: "notes".into(),
            from: self.path(from),
        };
        let seen = preview(&env, &scan(&env), &action)?;
        change_skill(&env, &action, Some(&seen.stamp))
    }

    fn reads(&self, dir: &str) -> String {
        fs::read_to_string(self.path(dir).join("SKILL.md")).unwrap()
    }

    /// Everything but the Trash and nikothine's own data.
    fn all(&self) -> BTreeMap<PathBuf, String> {
        fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, String>) {
            for entry in fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.ends_with(".Trash") || path.ends_with("Library") || path.ends_with(".local")
                {
                    continue;
                }
                if path.is_symlink() {
                    out.insert(
                        path.clone(),
                        fs::read_link(path).unwrap().display().to_string(),
                    );
                } else if path.is_dir() {
                    out.insert(path.clone(), String::new());
                    walk(&path, out);
                } else {
                    out.insert(path.clone(), fs::read_to_string(path).unwrap());
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(&self.path(""), &mut out);
        out
    }
}

#[test]
fn the_newest_copy_replaces_the_others_and_they_cannot_differ_again() {
    let home = Home::new();
    home.skill(".claude/skills/notes", "old", 9);
    home.write(".claude/skills/notes/extra.txt", "x");
    let file = fs::File::options()
        .write(true)
        .open(home.path(".claude/skills/notes/extra.txt"));
    file.unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(9 * 86_400))
        .unwrap();
    home.skill(".codex/skills/notes", "new", 1);
    let before = home.all();
    let fix = home.drift().unwrap();
    assert_eq!(fix.title, "notes is out of sync");
    assert_eq!(fix.mode, Mode::Review);
    assert!(matches!(fix.edits[0].what, What::SwapForLink { .. }));
    assert_eq!(fix.edits[0].path, home.path(".claude/skills/notes"));
    assert!(!fix.edits[0].lines.is_empty());

    let receipt = home.repair();
    assert!(home.reads(".claude/skills/notes").contains("new"));
    assert!(
        home.path(&format!("{}/notes/extra.txt", nikothine_core::TRASH_DIR))
            .is_file()
    );
    assert!(home.drift().is_none());
    home.skill(".claude/skills/notes", "newer", 0);
    assert!(home.reads(".codex/skills/notes").contains("newer"));
    home.skill(".codex/skills/notes", "new", 1);

    undo(&home.env(), &receipt.id).unwrap();
    assert_eq!(home.all(), before);
}

#[test]
fn you_can_keep_an_older_copy_and_a_link_follows_it() {
    let home = Home::new();
    home.skill(".claude/skills/notes", "old", 9);
    home.skill(".codex/skills/notes", "new", 1);
    symlink(
        home.path(".codex/skills/notes"),
        home.path(".grok/skills/notes"),
    )
    .unwrap();
    let before = home.all();
    let receipt = home.sync(".claude/skills/notes").unwrap();
    for dir in [".claude", ".codex", ".grok"] {
        assert!(
            home.reads(&format!("{dir}/skills/notes")).contains("old"),
            "{dir}"
        );
    }
    undo(&home.env(), &receipt.id).unwrap();
    assert_eq!(home.all(), before);
}

#[test]
fn a_folder_outside_the_agents_stays_as_it_is() {
    let home = Home::new();
    home.skill("code/notes", "mine", 9);
    home.skill(".codex/skills/notes", "new", 1);
    symlink(home.path("code/notes"), home.path(".claude/skills/notes")).unwrap();
    home.repair();
    assert!(home.reads("code/notes").contains("mine"));
    assert!(home.reads(".claude/skills/notes").contains("new"));
}

#[test]
fn fx_gets_a_copy_because_it_follows_no_links() {
    let home = Home::new();
    home.skill(".fx/skills/notes", "old", 9);
    home.skill(".codex/skills/notes", "new", 1);
    home.repair();
    assert!(!home.path(".fx/skills/notes").is_symlink());
    assert!(home.reads(".fx/skills/notes").contains("new"));
    assert!(home.drift().is_none());
}

#[test]
fn what_an_installer_keeps_wins_over_a_newer_copy() {
    let home = Home::new();
    home.skill(".agents/skills/notes", "kept", 9);
    home.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"marker":".managed-by-kit"}"#,
    );
    home.write(".agents/skills/notes/.managed-by-kit", "x");
    home.skill(".claude/skills/notes", "new", 0);
    let error = home.sync(".claude/skills/notes").unwrap_err();
    assert!(error.to_string().contains("the installer keeps"), "{error}");
    home.repair();
    assert!(home.reads(".claude/skills/notes").contains("kept"));
}

#[test]
fn equal_copies_deleted_ones_and_skills_of_others_are_in_sync() {
    let home = Home::new();
    home.skill(".claude/skills/notes", "same", 9);
    home.skill(".codex/skills/notes", "same", 1);
    home.write(".codex/skills/notes/.DS_Store", "x");
    home.skill(".claude/skills/.trash/1-notes", "old", 1);
    home.skill(".codex/skills/.system/notes", "from OpenAI", 1);
    assert!(
        home.drift().is_none(),
        "{:?}",
        home.drift().map(|f| f.skills)
    );
    // They can still be joined, so that they stay the same.
    home.sync(".codex/skills/notes").unwrap();
    assert!(home.path(".claude/skills/notes").is_symlink());
}

#[test]
fn a_reviewed_subset_leaves_other_differences_alone_and_rechecks_the_preferred_copy() {
    use nikothine_core::repair::{preview_copies, sync_copies};

    let home = Home::new();
    let env = home.env();
    for skill in ["docs", "design", "keep"] {
        for (agent, age) in [("codex", 1), ("claude", 2)] {
            let path = format!(".{agent}/skills/{skill}/SKILL.md");
            home.write(
                &path,
                &format!("---\nname: {skill}\ndescription: d\n---\n{agent}\n"),
            );
            let then = SystemTime::now() - Duration::from_secs(age * 86_400);
            fs::File::open(home.path(&path))
                .unwrap()
                .set_modified(then)
                .unwrap();
        }
    }
    let choose = ["docs".to_owned(), "design".to_owned()];
    let preview = preview_copies(&env, &choose).unwrap();
    assert_eq!(preview.edits.len(), 2);
    assert!(preview.edits.iter().all(|e| !e.path.ends_with("keep")));
    assert!(preview_copies(&env, &[]).is_err());
    assert!(preview_copies(&env, &["docs".into(), "docs".into()]).is_err());
    assert!(preview_copies(&env, &["docs".into(), "unknown".into()]).is_err());
    assert!(sync_copies(&env, &choose[..1], &preview.stamp).is_err());
    home.write(".codex/skills/docs/notes.md", "Changed after preview");
    let before = home.all();
    assert!(sync_copies(&env, &choose, &preview.stamp).is_err());
    assert_eq!(before, home.all());
    let preview = preview_copies(&env, &choose).unwrap();
    let receipt = sync_copies(&env, &choose, &preview.stamp).unwrap();
    assert_eq!(receipt.files.len(), 2);
    assert_eq!(home.drift().unwrap().skills, ["keep"]);
    assert!(!home.path(".claude/skills/keep").is_symlink());
    undo(&env, &receipt.id).unwrap();
    assert_eq!(before, home.all());
}

#[test]
fn a_file_beside_the_skill_counts_too() {
    let home = Home::new();
    home.skill(".claude/skills/notes", "same", 9);
    home.skill(".codex/skills/notes", "same", 1);
    home.write(".codex/skills/notes/run.sh", "echo new");
    let before = home.drift().unwrap().versions.unwrap();
    let changed = home.path(".codex/skills/notes");
    let unchanged = home.path(".claude/skills/notes");
    assert_eq!(before.len(), 2);
    home.write(".codex/skills/notes/run.sh", "echo changed");
    let after = home.drift().unwrap().versions.unwrap();
    assert_ne!(before[&changed], after[&changed]);
    assert_eq!(before[&unchanged], after[&unchanged]);
    assert!(!serde_json::to_string(&after).unwrap().contains("echo"));
    home.write(".claude/skills/notes/run.sh", "echo changed");
    assert!(home.drift().is_none());
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(changed.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
    assert!(home.drift().is_some());
}

fn plugin(home: &Home, dir: &str, manifest: &str, name: &str, version: &str, text: &str) {
    home.write(
        &format!("{dir}/{manifest}"),
        &format!(r#"{{"name": "{name}", "version": "{version}", "repository": "https://github.com/a/deploy"}}"#),
    );
    home.skill(&format!("{dir}/skills/notes"), text, 1);
}

#[test]
fn an_agent_with_an_older_plugin_gets_its_own_update_command() {
    let home = Home::new();
    let claude = ".claude/plugins/cache/store/deploy/0.9.0";
    plugin(
        &home,
        claude,
        ".claude-plugin/plugin.json",
        "deploy",
        "0.9.0",
        "old",
    );
    let place = home.path(claude);
    home.write(
        ".claude/settings.json",
        r#"{"enabledPlugins": {"deploy@store": true}}"#,
    );
    home.write(
        ".claude/plugins/installed_plugins.json",
        &format!(
            r#"{{"plugins": {{"deploy@store": [{{"scope": "user", "installPath": "{}"}}]}}}}"#,
            place.display()
        ),
    );
    let agy = ".gemini/config/plugins/deploy-plugin";
    plugin(
        &home,
        agy,
        "plugin.json",
        "deploy-plugin",
        "0.10.0-agy.1",
        "new",
    );
    let all = home.fixes();
    let fix = all.iter().find(|f| f.id == "older-plugin-deploy").unwrap();
    // 0.10 is newer than 0.9.
    assert_eq!(fix.agents, [AgentId::ClaudeCode]);
    assert_eq!(fix.skills, ["notes"]);
    assert_eq!(
        fix.command.as_deref(),
        Some("claude plugin marketplace update store && claude plugin update deploy@store")
    );
    assert!(home.drift().is_none());
    let wanted = Wanted {
        id: fix.id.clone(),
        stamp: fix.stamp.clone(),
    };
    assert!(apply_all(&home.env(), &[wanted]).made.is_empty());
}

#[test]
fn antigravity_plugin_manifest_under_antigravity_plugin_dir_is_loaded_and_compared() {
    let home = Home::new();
    let claude = ".claude/plugins/cache/store/deploy/0.56.0";
    plugin(
        &home,
        claude,
        ".claude-plugin/plugin.json",
        "deploy",
        "0.56.0",
        "old",
    );
    let place = home.path(claude);
    home.write(
        ".claude/settings.json",
        r#"{"enabledPlugins": {"deploy@store": true}}"#,
    );
    home.write(
        ".claude/plugins/installed_plugins.json",
        &format!(
            r#"{{"plugins": {{"deploy@store": [{{"scope": "user", "installPath": "{}"}}]}}}}"#,
            place.display()
        ),
    );
    let agy = ".gemini/config/plugins/deploy-plugin";
    plugin(
        &home,
        agy,
        ".antigravity-plugin/plugin.json",
        "deploy-plugin",
        "0.58.3",
        "new",
    );
    let scan = nikothine_core::scan(&home.env());
    let agy_copy = scan
        .copies
        .iter()
        .find(|c| c.owner == nikothine_core::Owner::Plugin("deploy-plugin".into()))
        .expect("Antigravity plugin skill should be scanned");
    assert_eq!(agy_copy.origin.repo.as_deref(), Some("a/deploy"));
    let all = home.fixes();
    let fix = all.iter().find(|f| f.id == "older-plugin-deploy").unwrap();
    assert_eq!(fix.agents, [AgentId::ClaudeCode]);
    assert!(fix.why.contains("Antigravity has 0.58.3"));
}
