//! Turning a skill on and off, and adding, moving and deleting it, in a made-up home folder.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};

use nikothine_core::repair::{Action, Way, What, change_skill, history, preview, undo};
use nikothine_core::{AgentId, Env, Switch, scan};
use tempfile::TempDir;

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        for dir in [
            ".claude/skills",
            ".codex/skills",
            ".grok/skills",
            ".config/opencode/skills",
            ".gemini/config/skills",
            ".fx/skills",
        ] {
            fs::create_dir_all(home.path(dir)).unwrap();
        }
        home.skill(".agents/skills/shared", "shared");
        home.write(".agents/skills/shared/scripts/run.sh", "echo hi\n");
        let run = home.path(".agents/skills/shared/scripts/run.sh");
        fs::set_permissions(run, fs::Permissions::from_mode(0o755)).unwrap();
        symlink(
            "../../.agents/skills/shared",
            home.path(".claude/skills/shared"),
        )
        .unwrap();
        home.write(".codex/config.toml", "# mine\nmodel = \"SECRET-MARKER\"\n");
        home.write(".claude/settings.json", "{\n  \"model\": \"x\"\n}\n");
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

    fn skill(&self, dir: &str, name: &str) {
        let text = format!("---\nname: {name}\ndescription: Does {name}.\n---\nText\n");
        self.write(&format!("{dir}/SKILL.md"), &text);
    }

    fn env(&self) -> Env {
        Env::new(self.path(""), Vec::new())
    }

    fn loads(&self, skill: &str) -> Vec<AgentId> {
        let scan = scan(&self.env());
        let skill = scan.skills.iter().find(|s| s.name == skill);
        let cells = skill.iter().flat_map(|s| &s.cells);
        cells
            .filter(|c| c.entries.iter().any(|e| e.is_loaded()))
            .map(|c| c.agent)
            .collect()
    }

    fn switch(&self, skill: &str, agent: AgentId) -> Switch {
        let scan = scan(&self.env());
        let skill = scan.skills.into_iter().find(|s| s.name == skill).unwrap();
        let mut cells = skill.cells.into_iter();
        cells.find(|c| c.agent == agent).unwrap().switch
    }

    fn turn(&self, skill: &str, agent: AgentId, on: bool) -> Result<String, String> {
        let skill = skill.into();
        let action = Action::Switch { skill, agent, on };
        let done = change_skill(&self.env(), &action, None);
        done.map(|r| r.id).map_err(|e| format!("{e:#}"))
    }

    /// Looks at the preview, then makes the change. Returns the notes and the id.
    fn make(&self, action: Action) -> Result<(Vec<String>, String), String> {
        let env = self.env();
        let made = preview(&env, &scan(&env), &action).and_then(|shown| {
            let receipt = change_skill(&env, &action, Some(&shown.stamp))?;
            Ok((shown.notes, receipt.id))
        });
        made.map_err(|e| format!("{e:#}"))
    }

    fn add(&self, from: &str, agent: AgentId, way: Way) -> Result<(Vec<String>, String), String> {
        self.make(Action::Add {
            skill: "shared".into(),
            agent,
            from: self.path(from),
            way,
        })
    }

    fn delete(&self, skill: &str, path: &str) -> Result<(Vec<String>, String), String> {
        self.make(Action::Delete {
            skill: skill.into(),
            path: self.path(path),
        })
    }

    /// Every file, link and folder outside the Trash and nikothine's own data.
    fn everything(&self) -> BTreeMap<PathBuf, (u32, Vec<u8>)> {
        fn walk(dir: &Path, out: &mut BTreeMap<PathBuf, (u32, Vec<u8>)>) {
            for path in fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()) {
                if path.ends_with("Library") || path.ends_with(".Trash") || path.ends_with(".local")
                {
                    continue;
                }
                let about = path.symlink_metadata().unwrap();
                let bytes = if about.is_symlink() {
                    let to = fs::read_link(&path).unwrap();
                    to.into_os_string().into_encoded_bytes()
                } else if about.is_dir() {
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

use AgentId::*;

const ALL: [AgentId; 6] = [ClaudeCode, Codex, Grok, OpenCode, Antigravity, Fx];

#[test]
fn a_switch_reaches_one_agent_and_going_back_restores_the_settings() {
    let home = Home::new();
    assert_eq!(home.loads("shared"), ALL);
    for agent in [ClaudeCode, Codex, Grok, OpenCode, Antigravity] {
        assert_eq!(home.switch("shared", agent), Switch::On);
        home.turn("shared", agent, false).unwrap();
        let others: Vec<AgentId> = ALL.into_iter().filter(|a| *a != agent).collect();
        assert_eq!(home.loads("shared"), others);
        assert_eq!(home.switch("shared", agent), Switch::Off);
        assert!(home.turn("shared", agent, false).is_err());
        home.turn("shared", agent, true).unwrap();
        assert_eq!(home.loads("shared"), ALL);
    }
    let text = |path: &str| fs::read_to_string(home.path(path)).unwrap();
    assert_eq!(
        text(".codex/config.toml"),
        "# mine\nmodel = \"SECRET-MARKER\"\n"
    );
    assert!(text(".claude/settings.json").contains("\"model\": \"x\""));
}

#[test]
fn claude_skill_changes_leave_model_and_release_preferences_to_claude() {
    let home = Home::new();
    let path = ".claude/settings.json";
    let before = r#"{"model":"fable","autoUpdatesChannel":"latest","minimumVersion":"2.1.350"}"#;
    home.write(path, before);
    let id = home.turn("shared", ClaudeCode, false).unwrap();
    let mut current: serde_json::Value =
        serde_json::from_slice(&fs::read(home.path(path)).unwrap()).unwrap();
    assert_eq!(current["model"], "fable");
    assert_eq!(current["autoUpdatesChannel"], "latest");
    assert_eq!(current["minimumVersion"], "2.1.350");
    undo(&home.env(), &id).unwrap();
    assert_eq!(fs::read_to_string(home.path(path)).unwrap(), before);

    let id = home.turn("shared", ClaudeCode, false).unwrap();
    current["model"] = "sonnet".into();
    current["autoUpdatesChannel"] = "stable".into();
    let picked_later = current.to_string();
    home.write(path, &picked_later);
    assert!(undo(&home.env(), &id).is_err());
    assert_eq!(fs::read_to_string(home.path(path)).unwrap(), picked_later);
}

#[test]
fn undoing_a_switch_restores_every_byte() {
    let home = Home::new();
    let before = home.everything();
    let ids = [ClaudeCode, Codex, Grok, OpenCode, Antigravity]
        .map(|agent| home.turn("shared", agent, false).unwrap());
    for id in ids {
        undo(&home.env(), &id).unwrap();
    }
    assert_eq!(home.everything(), before);
}

#[test]
fn where_there_is_no_switch_the_reason_is_given() {
    let home = Home::new();
    home.skill(".gemini/skills/own", "own");
    home.skill(".claude/skills/synced/me/cloud", "cloud");
    home.skill(".claude/skills/.trash/gone", "gone");
    home.write(
        ".grok/config.toml",
        "[skills]\nignore = [\"~/.claude/skills/.trash\"]\n",
    );
    for (skill, agent, why) in [
        ("shared", Fx, "fx has no switch"),
        ("own", Antigravity, "no switch for skills in this folder"),
        ("cloud", ClaudeCode, "claude.ai"),
        ("gone", Grok, "ignores the whole folder"),
    ] {
        let Switch::None { why: found } = home.switch(skill, agent) else {
            panic!("{skill} has a switch in {agent:?}");
        };
        assert!(found.contains(why), "{found}");
        assert!(home.turn(skill, agent, false).unwrap_err().contains(why));
    }
}

#[test]
fn a_wider_setting_is_answered_or_the_change_is_put_back() {
    let home = Home::new();
    let deny = "{ \"permissions\": [{ \"action\": \"skill\", \"resource\": \"*\", \"effect\": \"deny\" }] }\n";
    home.write(".config/opencode/opencode.json", deny);
    assert_eq!(home.switch("shared", OpenCode), Switch::Off);
    home.turn("shared", OpenCode, true).unwrap();
    assert!(home.loads("shared").contains(&OpenCode));

    // OpenCode reads the second file later, so its rule wins over ours in the first.
    home.write(".config/opencode/opencode.json", "{}\n");
    home.write(".config/opencode/opencode.jsonc", deny);
    home.turn("shared", OpenCode, true).unwrap();
    assert!(home.loads("shared").contains(&OpenCode));

    let before = home.everything();
    home.write(".claude/settings.json", "{ \"skillOverrides\": [] }\n");
    let error = home.turn("shared", ClaudeCode, false).unwrap_err();
    assert!(error.contains("skillOverrides"), "{error}");
    home.write(".claude/settings.json", "{\n  \"model\": \"x\"\n}\n");
    assert_eq!(home.everything(), before);
}

#[test]
fn a_copy_belongs_to_the_agent_and_a_link_shares_the_folder() {
    let home = Home::new();
    // Only Claude Code's folder holds it, so Codex, Antigravity and fx do not have it.
    fs::remove_file(home.path(".claude/skills/shared")).unwrap();
    fs::rename(
        home.path(".agents/skills/shared"),
        home.path(".claude/skills/shared"),
    )
    .unwrap();
    home.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"marker":".managed-by-kit"}"#,
    );
    home.write(".claude/skills/shared/.managed-by-kit", "x");
    assert_eq!(home.loads("shared"), [ClaudeCode, Grok, OpenCode]);
    let before = home.everything();

    let (notes, copied) = home.add(".claude/skills/shared", Codex, Way::Copy).unwrap();
    assert_eq!(notes, [] as [&str; 0]);
    let script = home.path(".codex/skills/shared/scripts/run.sh");
    assert_eq!(
        script.metadata().unwrap().permissions().mode() & 0o777,
        0o755
    );
    assert!(!home.path(".codex/skills/shared/.managed-by-kit").exists());

    let (_, linked) = home
        .add(".claude/skills/shared", Antigravity, Way::Link)
        .unwrap();
    assert_eq!(
        home.loads("shared"),
        [ClaudeCode, Codex, Grok, OpenCode, Antigravity]
    );
    assert!(home.path(".gemini/config/skills/shared").is_symlink());
    let again = home.add(".claude/skills/shared", Codex, Way::Copy);
    assert!(again.unwrap_err().contains("loads this skill already"));

    undo(&home.env(), &linked).unwrap();
    undo(&home.env(), &copied).unwrap();
    assert_eq!(home.everything(), before);
}

#[test]
fn a_skill_in_the_trash_of_claude_code_goes_to_no_other_agent() {
    let home = Home::new();
    let trashed = ".claude/skills/.trash/1/gone";
    home.skill(trashed, "gone");
    assert!(home.loads("gone").contains(&Grok));
    symlink(home.path(trashed), home.path(".codex/skills/gone")).unwrap();
    let before = home.everything();
    let env = home.env();
    for from in [trashed, ".codex/skills/gone"] {
        for way in [Way::Link, Way::Copy, Way::Move] {
            let action = Action::Add {
                skill: "gone".into(),
                agent: Antigravity,
                from: home.path(from),
                way,
            };
            let shown = preview(&env, &scan(&env), &action).unwrap_err();
            assert!(shown.to_string().contains("trash folder"), "{shown:#}");
            let made = change_skill(&env, &action, Some("old")).unwrap_err();
            assert!(made.to_string().contains("trash folder"), "{made:#}");
        }
    }
    assert_eq!(home.everything(), before);
    assert!(history(&env).unwrap().is_empty());

    // Other ways to deal with it stay open.
    let found = scan(&env);
    let instructions = nikothine_core::instructions::instructions(&env, &found, None);
    let fixes = nikothine_core::repair::fixes(&env, &found, &instructions);
    let fix = fixes.iter().find(|f| f.id == "trash").unwrap();
    assert!(fix.error.is_none() && !fix.edits.is_empty());
    let (_, id) = home.delete("gone", ".codex/skills/gone").unwrap();
    undo(&env, &id).unwrap();
    assert_eq!(home.everything(), before);

    // A live copy with the same name can still be given.
    home.skill(".gemini/config/skills/gone", "gone");
    home.make(Action::Add {
        skill: "gone".into(),
        agent: Fx,
        from: home.path(".gemini/config/skills/gone"),
        way: Way::Copy,
    })
    .unwrap();
}

#[test]
fn a_move_keeps_the_links_and_says_who_gains_and_loses() {
    let home = Home::new();
    home.turn("shared", Grok, false).unwrap();
    fs::remove_file(home.path(".claude/skills/shared")).unwrap();
    symlink(
        "../../../.agents/skills/shared",
        home.path(".config/opencode/skills/shared"),
    )
    .unwrap();
    assert_eq!(home.loads("shared"), [Codex, OpenCode, Antigravity, Fx]);
    let before = home.everything();
    let (notes, id) = home
        .add(".agents/skills/shared", ClaudeCode, Way::Move)
        .unwrap();
    assert_eq!(notes, ["Codex, Antigravity and fx lose the skill"]);
    assert!(!home.path(".agents/skills/shared").exists());
    assert_eq!(
        home.path(".config/opencode/skills/shared")
            .canonicalize()
            .unwrap(),
        home.path(".claude/skills/shared")
    );
    assert_eq!(home.loads("shared"), [ClaudeCode, OpenCode]);
    // It is in its new place, so nothing goes to the Trash.
    assert!(!home.path(nikothine_core::TRASH_DIR).exists());
    undo(&home.env(), &id).unwrap();
    assert_eq!(home.everything(), before);
}

#[test]
fn a_deleted_folder_is_in_the_trash_and_undo_needs_no_trash() {
    let home = Home::new();
    home.write(
        &format!("{}/shared", nikothine_core::TRASH_DIR),
        "something older",
    );
    let before = home.everything();
    let (notes, id) = home.delete("shared", ".agents/skills/shared").unwrap();
    assert_eq!(
        notes,
        ["Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx lose the skill"]
    );
    assert!(home.loads("shared").is_empty());
    assert!(!home.path(".claude/skills/shared").is_symlink());
    assert!(
        home.path(&format!(
            "{}/shared 2/scripts/run.sh",
            nikothine_core::TRASH_DIR
        ))
        .is_file()
    );
    fs::remove_dir_all(home.path(nikothine_core::TRASH_DIR)).unwrap();
    undo(&home.env(), &id).unwrap();
    assert_eq!(home.everything(), before);

    // A link goes away alone.
    let (notes, _) = home.delete("shared", ".claude/skills/shared").unwrap();
    assert_eq!(notes, ["Claude Code loses the skill"]);
    assert!(home.path(".agents/skills/shared/SKILL.md").is_file());
}

#[test]
fn files_of_others_stay_where_they_are() {
    let home = Home::new();
    home.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"marker":".managed-by-kit"}"#,
    );
    home.write(".agents/skills/shared/.managed-by-kit", "x");
    home.skill(".codex/skills/.system/inside", "inside");
    home.skill(".agents/skills/npx", "npx");
    // Grok and OpenCode see this one as a skill of yours.
    home.skill(".claude/skills/synced/me/cloud", "cloud");
    let lock = "{ \"skills\": { \"npx\": {} } }";
    home.write(".agents/.skill-lock.json", lock);
    let before = home.everything();
    for (skill, path, why) in [
        ("shared", ".agents/skills/shared", "the installer"),
        ("shared", ".claude/skills/shared", "the installer"),
        ("inside", ".codex/skills/.system/inside", "comes with"),
        ("cloud", ".claude/skills/synced/me/cloud", "claude.ai"),
        ("npx", ".agents/skills/npx", "npx skills remove npx"),
        ("npx", ".agents/skills/shared", "not a place of this skill"),
    ] {
        let error = home.delete(skill, path).unwrap_err();
        assert!(error.contains(why), "{error}");
    }
    let moved = home.add(".agents/skills/shared", ClaudeCode, Way::Move);
    assert!(moved.is_err());
    assert_eq!(home.everything(), before);
    assert!(history(&home.env()).unwrap().is_empty());
}

#[test]
fn fx_gets_a_copy_because_its_folder_follows_no_links() {
    let home = Home::new();
    fs::remove_file(home.path(".claude/skills/shared")).unwrap();
    fs::rename(
        home.path(".agents/skills/shared"),
        home.path(".grok/skills/shared"),
    )
    .unwrap();
    assert_eq!(home.loads("shared"), [Grok]);
    let linked = home.add(".grok/skills/shared", Fx, Way::Link);
    assert!(linked.unwrap_err().contains("make a copy"));
    home.add(".grok/skills/shared", Fx, Way::Copy).unwrap();
    assert_eq!(home.loads("shared"), [Grok, Fx]);
    let (notes, _) = home
        .add(".grok/skills/shared", ClaudeCode, Way::Link)
        .unwrap();
    assert_eq!(
        notes,
        ["OpenCode reads that folder too, and will also get the skill"]
    );
}

#[test]
fn a_change_needs_a_current_preview_and_shows_no_other_line() {
    let home = Home::new();
    let env = home.env();
    let action = Action::Delete {
        skill: "shared".into(),
        path: home.path(".agents/skills/shared"),
    };
    let shown = preview(&env, &scan(&env), &action).unwrap();
    assert!(matches!(
        shown.edits[0].what,
        What::RemoveFolder { files: 2 }
    ));
    assert!(change_skill(&env, &action, None).is_err());
    home.write(".agents/skills/shared/new.md", "new");
    assert!(change_skill(&env, &action, Some(&shown.stamp)).is_err());
    assert!(home.path(".agents/skills/shared/new.md").is_file());

    let skill = "shared".into();
    let off = Action::Switch {
        skill,
        agent: Codex,
        on: false,
    };
    let shown = preview(&env, &scan(&env), &off).unwrap();
    let text = serde_json::to_string(&shown).unwrap();
    assert!(text.contains("skills.config") && !text.contains("SECRET-MARKER"));
}

#[test]
fn a_link_out_of_the_skill_stops_a_copy() {
    let home = Home::new();
    fs::remove_file(home.path(".claude/skills/shared")).unwrap();
    home.write(".agents/skills/common.md", "x");
    symlink("../common.md", home.path(".agents/skills/shared/common.md")).unwrap();
    let error = home.add(".agents/skills/shared", ClaudeCode, Way::Copy);
    // Claude Code reads only its own folder, so it does not have the skill yet.
    assert!(error.unwrap_err().contains("outside its folder"));
    home.add(".agents/skills/shared", ClaudeCode, Way::Link)
        .unwrap();
}

#[test]
fn environment_composes_skill_server_and_instruction_changes_with_one_undo() {
    use nikothine_core::repair::{Environment, ServerAction, Step};
    let home = Home::new();
    let path = ".codex/config.toml";
    let original =
        "model = 'personal'\n[mcp_servers.docs]\nurl = 'https://example.com/mcp'\nenabled = true\n";
    home.write(path, original);
    let env = home.env();
    let before = scan(&env);
    let server = before.servers.iter().find(|s| s.name == "docs").unwrap();
    let setup = Environment {
        skills: vec![Step::Switch{agent:Codex,skill:"shared".into(),on:false}],
        servers:vec![ServerAction{agent:Codex,name:"docs".into(),path:home.path(path),expected:Some(serde_json::to_value(server).unwrap()["identity_hash"].as_str().unwrap().into()),enabled:false}],
        copies:vec![serde_json::from_value(serde_json::json!({
            "document":{"item":{"kind":"instructions"},"files":{"AGENTS.md":"Use concise language.\n"},"programs":[],"upstream":null},
            "agent":"codex","baseline":null
        })).unwrap()],
    };
    let preview = setup.preview(&env, &before).unwrap();
    assert_eq!(preview.edits.len(), 2);
    assert!(
        !serde_json::to_string(&preview)
            .unwrap()
            .contains("personal")
    );
    home.write(path, &format!("{original}# user change\n"));
    assert!(setup.apply(&env, &preview.stamp).is_err());
    assert!(!home.path(".codex/AGENTS.md").exists());
    home.write(path, original);
    let receipt = setup.apply(&env, &preview.stamp).unwrap();
    assert_eq!(home.switch("shared", Codex), Switch::Off);
    assert!(
        fs::read_to_string(home.path(path))
            .unwrap()
            .contains("personal")
    );
    assert!(home.path(".codex/AGENTS.md").exists());
    undo(&env, &receipt.id).unwrap();
    assert_eq!(fs::read_to_string(home.path(path)).unwrap(), original);
    assert!(!home.path(".codex/AGENTS.md").exists());
}
