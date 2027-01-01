//! One made-up home folder for each rule. The rules for Codex, Grok and fx were measured with the
//! real agents on the same layouts.

use std::fs;
use std::os::unix::fs::symlink;
use std::path::Path;

use nikothine_core::{AgentId, Colour, Entry, Env, Load, OffReason, Origin, Owner, Scan, scan};
use tempfile::TempDir;

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        Home(tempfile::tempdir().unwrap())
    }

    fn write(self, path: &str, text: &str) -> Self {
        let path = self.0.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
        self
    }

    fn skill(self, dir: &str, name: &str) -> Self {
        let text = format!("---\nname: {name}\ndescription: Does {name}.\n---\nText\n");
        self.write(&format!("{dir}/SKILL.md"), &text)
    }

    /// `target` starts at the home folder.
    fn link(self, path: &str, target: &str) -> Self {
        let path = self.0.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        symlink(self.0.path().join(target), path).unwrap();
        self
    }

    fn scan(&self) -> Scan {
        scan(&Env::new(self.0.path(), Vec::new()))
    }

    /// Paths below the home folder of the loaded skills, with the name you call them by.
    fn loaded(&self, agent: AgentId) -> Vec<String> {
        let scan = self.scan();
        let loaded = scan.entries(agent).filter(|e| e.is_loaded());
        let mut out: Vec<String> = loaded
            .map(|e| format!("{} {}", e.call_name, self.short(&e.path)))
            .collect();
        out.sort();
        out
    }

    fn off(&self, agent: AgentId, path: &str) -> OffReason {
        let scan = self.scan();
        let entry: &Entry = scan
            .entries(agent)
            .find(|e| self.short(&e.path) == path)
            .unwrap_or_else(|| panic!("{path} was not found"));
        match &entry.load {
            Load::Off(reason) => reason.clone(),
            Load::Loaded => panic!("{path} is loaded"),
        }
    }

    fn short(&self, path: &Path) -> String {
        let path = path.strip_prefix(self.0.path()).unwrap();
        path.display().to_string()
    }

    fn shadowed_by(&self, path: &str) -> OffReason {
        OffReason::Shadowed {
            by: self.0.path().join(path),
        }
    }
}

#[test]
fn two_copies_of_a_name() {
    let home = Home::new()
        .skill(".claude/skills/a", "a")
        .skill(".agents/skills/a", "a")
        .skill(".codex/skills/a", "a")
        .skill(".grok/skills/a", "a")
        .skill(".gemini/config/skills/a", "a")
        .skill(".fx/skills/a", "a")
        .write(".config/opencode/opencode.json", "{}")
        .write(".fx/settings.json", "{}");
    assert_eq!(
        home.loaded(AgentId::Codex),
        ["a .agents/skills/a", "a .codex/skills/a"]
    );
    assert_eq!(home.loaded(AgentId::Grok), ["a .grok/skills/a"]);
    assert_eq!(home.loaded(AgentId::OpenCode), ["a .agents/skills/a"]);
    assert_eq!(
        home.loaded(AgentId::Antigravity),
        ["a .gemini/config/skills/a"]
    );
    assert_eq!(
        home.loaded(AgentId::Fx),
        ["a .agents/skills/a", "a .fx/skills/a"]
    );
    assert_eq!(
        home.off(AgentId::Grok, ".agents/skills/a"),
        home.shadowed_by(".grok/skills/a")
    );
    assert_eq!(
        home.off(AgentId::OpenCode, ".claude/skills/a"),
        home.shadowed_by(".agents/skills/a")
    );
}

#[test]
fn fx_reads_only_its_own_and_shared_skills() {
    let home = Home::new()
        .skill(".fx/skills/own", "own")
        .skill(".agents/skills/shared", "shared")
        .skill("linked/target", "target")
        .link(".fx/skills/link-own", "linked/target")
        .link(".agents/skills/link-shared", "linked/target")
        .skill(".claude/skills/from-claude", "from-claude")
        .skill(".codex/skills/from-codex", "from-codex")
        .skill(".config/opencode/skills/from-opencode", "from-opencode")
        .skill(".claw/skills/from-claw", "from-claw");
    assert_eq!(
        home.loaded(AgentId::Fx),
        [
            "own .fx/skills/own",
            "shared .agents/skills/shared",
            "target .agents/skills/link-shared",
        ]
    );
}

#[test]
fn two_links_to_one_folder_are_one_copy() {
    let home = Home::new()
        .skill(".agents/skills/a", "a")
        .link(".codex/skills/a", ".agents/skills/a")
        .link(".claude/skills/a", ".agents/skills/a");
    let scan = home.scan();
    assert_eq!(scan.copies.len(), 1);
    assert_eq!(home.loaded(AgentId::Codex), ["a .codex/skills/a"]);
    assert_eq!(home.loaded(AgentId::ClaudeCode), ["a .claude/skills/a"]);
}

#[test]
fn a_broken_link_is_gray_and_names_its_target() {
    let home = Home::new().link(".gemini/config/skills/gone", "nowhere");
    let reason = home.off(AgentId::Antigravity, ".gemini/config/skills/gone");
    let target = home.0.path().join("nowhere");
    assert_eq!(reason, OffReason::BrokenLink { target });
    assert_eq!(home.scan().skills[0].cells[0].colour, Colour::Gray);
}

#[test]
fn only_grok_enters_hidden_folders() {
    let home = Home::new()
        .skill(".claude/skills/.trash/1/old", "old")
        .write(".grok/config.toml", "")
        .write(".config/opencode/opencode.json", "{}");
    let path = ".claude/skills/.trash/1/old";
    assert_eq!(home.loaded(AgentId::Grok), [format!("old {path}")]);
    assert_eq!(home.off(AgentId::ClaudeCode, path), OffReason::HiddenFolder);
    assert_eq!(home.off(AgentId::OpenCode, path), OffReason::HiddenFolder);
}

#[test]
fn skills_disabled_in_settings() {
    let home = Home::new()
        .skill(".agents/skills/a", "a")
        .skill(".agents/skills/b", "b")
        .link(".claude/skills/a", ".agents/skills/a")
        .write(".claude/settings.json", r#"{"skillOverrides":{"a":"off"}}"#)
        .write(
            ".grok/config.toml",
            "[skills]\ndisabled = ['a']\nignore = ['~/.agents/skills/b']",
        )
        .write(
            ".codex/config.toml",
            "[[skills.config]]\nname = 'a'\nenabled = false\n\
             [[skills.config]]\npath = '~/.agents/skills/b'\nenabled = false\n\
             [[skills.config]]\nname = 'b'\nenabled = true\n",
        );
    for (agent, path) in [
        (AgentId::ClaudeCode, ".claude/skills/a"),
        (AgentId::Codex, ".agents/skills/a"),
        (AgentId::Grok, ".agents/skills/a"),
        (AgentId::Grok, ".agents/skills/b"),
    ] {
        let reason = home.off(agent, path);
        assert!(
            matches!(reason, OffReason::Disabled { .. }),
            "{agent:?} {reason:?}"
        );
    }
    assert_eq!(home.loaded(AgentId::Codex), ["b .agents/skills/b"]);
}

#[test]
fn nested_folders() {
    let home = Home::new()
        .skill(".agents/skills/top", "top")
        .skill(".agents/skills/top/in", "in")
        .skill(".agents/skills/1/2/3/4/5/six", "six")
        .skill(".agents/skills/1/2/3/4/5/6/seven", "seven")
        .write(".codex/config.toml", "")
        .write(".grok/config.toml", "")
        .write(".config/opencode/opencode.json", "{}")
        .write(".fx/settings.json", "{}");
    let names = |agent| -> Vec<String> {
        let loaded = home.loaded(agent);
        let names = loaded.iter().map(|l| l.split(' ').next().unwrap());
        names.map(String::from).collect()
    };
    assert_eq!(names(AgentId::Codex), ["in", "six", "top"]);
    assert_eq!(names(AgentId::Grok), ["in", "seven", "six", "top"]);
    assert_eq!(names(AgentId::OpenCode), ["six", "top"]);
    assert_eq!(names(AgentId::Fx), ["top"]);
}

#[test]
fn unreadable_or_missing_frontmatter() {
    let home = Home::new()
        .write(".agents/skills/broken/SKILL.md", "---\nname: [x\n---\nText")
        .write(".agents/skills/bare/SKILL.md", "# Title")
        .write(
            ".agents/skills/nameless/SKILL.md",
            "---\ndescription: d\n---\n",
        )
        .write(".codex/config.toml", "")
        .write(".grok/config.toml", "")
        .write(".fx/settings.json", "{}");
    assert_eq!(
        home.loaded(AgentId::Codex),
        ["nameless .agents/skills/nameless"]
    );
    assert_eq!(home.loaded(AgentId::Grok).len(), 3);
    assert_eq!(
        home.off(AgentId::Fx, ".agents/skills/nameless"),
        OffReason::Unreadable {
            why: "the frontmatter has no name".into()
        }
    );
    let broken = home.off(AgentId::Codex, ".agents/skills/broken");
    assert!(matches!(broken, OffReason::Unreadable { .. }));
}

#[test]
fn grok_compares_names_only_when_they_match_the_folder() {
    let home = Home::new()
        .skill(".grok/skills/a", "a")
        .skill(".agents/skills/other", "a")
        .skill(".grok/skills/b", "x")
        .skill(".agents/skills/b", "x");
    assert_eq!(home.loaded(AgentId::Grok).len(), 4);
}

#[test]
fn grok_plugins_keep_one_skill_per_folder_name() {
    let plugin = ".grok/installed-plugins/p-1";
    let home = Home::new();
    let path = home.0.path().join(plugin);
    let registry = format!(
        r#"{{"repos":{{"p-1":{{"path":{path:?},"plugins":{{"p":{{}},"unused":{{"subdir":"u"}}}}}}}}}}"#
    );
    let home = home
        .write(".grok/installed-plugins/registry.json", &registry)
        .write(".grok/config.toml", "[plugins]\nenabled = ['p']")
        .skill(".agents/skills/a", "a")
        .skill(&format!("{plugin}/skills/a"), "a")
        .skill(&format!("{plugin}/skills/a/upstream"), "a")
        .skill(&format!("{plugin}/skills/b/upstream"), "b")
        .skill(&format!("{plugin}/u/skills/c"), "c");
    let loaded = home.loaded(AgentId::Grok);
    let expected = [
        "a .agents/skills/a".to_string(),
        format!("p:a {plugin}/skills/a"),
        format!("p:a {plugin}/skills/a/upstream"),
    ];
    assert_eq!(loaded, expected);
}

#[test]
fn claude_code_plugins_and_synced_skills() {
    let home = Home::new();
    let cache = home.0.path().join("cache/on");
    let installed = format!(
        r#"{{"plugins":{{"on@m":[{{"scope":"user","installPath":{cache:?}}}],"off@m":[{{"scope":"user","installPath":"/x"}}]}}}}"#
    );
    let synced = ".claude/plugins/synced/me";
    let home = home
        .write(".claude/plugins/installed_plugins.json", &installed)
        .write(
            ".claude/settings.json",
            r#"{"enabledPlugins":{"on@m":true,"off@m":false,"no@synced":false}}"#,
        )
        .skill("cache/on/skills/s", "s")
        .write(
            &format!("{synced}/manifest.json"),
            r#"{"plugins":[{"name":"1","generation":2},{"name":"2"},{"name":"3"}]}"#,
        )
        .write(
            &format!("{synced}/1~g2/.claude-plugin/plugin.json"),
            r#"{"name":"new"}"#,
        )
        .skill(&format!("{synced}/1~g2/skills/n"), "n")
        .skill(&format!("{synced}/1/skills/stale"), "stale")
        .write(
            &format!("{synced}/2/.claude-plugin/plugin.json"),
            r#"{"name":"no"}"#,
        )
        .skill(&format!("{synced}/2/skills/x"), "x")
        // The account also has a plugin that is installed here. The local one is used.
        .write(
            &format!("{synced}/3/.claude-plugin/plugin.json"),
            r#"{"name":"on"}"#,
        )
        .skill(&format!("{synced}/3/skills/y"), "y")
        .skill(".claude/skills/both", "both")
        .skill(".claude/skills/synced/me/both", "both")
        .skill(".claude/skills/synced/me/mine", "mine");
    assert_eq!(
        home.loaded(AgentId::ClaudeCode),
        [
            "both .claude/skills/both".to_string(),
            "mine .claude/skills/synced/me/mine".to_string(),
            format!("new:n {synced}/1~g2/skills/n"),
            "on:s cache/on/skills/s".to_string(),
        ]
    );
}

#[test]
fn codex_uses_the_newest_plugin_version_and_its_own_manual_flag() {
    let cache = ".codex/plugins/cache/m/p";
    let home = Home::new()
        .write(".codex/config.toml", "[plugins.\"p@m\"]\nenabled = true")
        .write(
            &format!("{cache}/26.9/.codex-plugin/plugin.json"),
            r#"{"skills":"./skills/"}"#,
        )
        .skill(&format!("{cache}/26.9/skills/old"), "old")
        .write(
            &format!("{cache}/26.10/.codex-plugin/plugin.json"),
            r#"{"skills":"./skills/"}"#,
        )
        .skill(&format!("{cache}/26.10/skills/s"), "Fancy")
        .write(
            &format!("{cache}/26.10/skills/s/agents/openai.yaml"),
            "policy:\n  allow_implicit_invocation: false\n",
        );
    assert_eq!(
        home.loaded(AgentId::Codex),
        [format!("p:Fancy {cache}/26.10/skills/s")]
    );
    let scan = home.scan();
    assert!(!scan.entries(AgentId::Codex).next().unwrap().automatic);
}

#[test]
fn owners() {
    let home = Home::new()
        .skill(".agents/skills/kit", "kit")
        .write(
            &format!("{}/managed.json", nikothine_core::DATA_DIR),
            r#"{"paths":["~/.agents/skills/kit"]}"#,
        )
        .skill(".agents/skills/cli", "cli")
        .write(".agents/.skill-lock.json", r#"{"skills":{"cli":{}}}"#)
        .skill(".agents/skills/mine", "mine")
        .skill(".codex/skills/.system/sys", "sys");
    let scan = home.scan();
    let owner = |name: &str| {
        let copy = scan
            .copies
            .iter()
            .find(|c| c.manifest.name.as_deref() == Some(name));
        copy.unwrap().owner.clone()
    };
    assert_eq!(owner("kit"), Owner::Installer("the installer".into()));
    assert_eq!(owner("cli"), Owner::SkillsCli);
    assert_eq!(owner("mine"), Owner::Unknown);
    assert_eq!(owner("sys"), Owner::Agent(AgentId::Codex));
}

#[test]
fn the_origin_comes_from_the_record_of_each_installer() {
    let claude = ".claude/plugins/cache/market/tool/1";
    let grok = ".grok/installed-plugins/kit-1";
    let synced = ".claude/plugins/synced/me";
    let about = r#"{"repository":"https://github.com/said/tool"}"#;
    let home = Home::new()
        .skill(".agents/skills/cli", "cli")
        .write(
            ".agents/.skill-lock.json",
            r#"{"skills":{"cli":{"source":"a/skills","sourceUrl":"https://github.com/a/skills.git"}}}"#,
        )
        .write(".claude/settings.json", r#"{"enabledPlugins":{"tool@market":true}}"#)
        .skill(&format!("{claude}/skills/market"), "market")
        .write(&format!("{claude}/.claude-plugin/plugin.json"), about)
        .write(
            ".grok/config.toml",
            "[plugins]\nenabled = [\"kit\"]",
        )
        .write(&format!("{grok}/plugin.json"), r#"{"name":"kit","repository":"said/other"}"#)
        .skill(&format!("{grok}/skills/registry"), "registry")
        .write(
            &format!("{synced}/manifest.json"),
            r#"{"plugins":[{"name":"id1","generation":2,"marketplaceName":"directory"}]}"#,
        )
        .write(&format!("{synced}/id1~g2/.claude-plugin/plugin.json"), r#"{"name":"new"}"#)
        .skill(&format!("{synced}/id1~g2/skills/directory"), "directory")
        .write(
            ".claude/skills/synced/me/manifest.json",
            r#"{"skills":[{"name":"account","source":"anthropic-example"}]}"#,
        )
        .skill(".claude/skills/synced/me/account", "account")
        .skill("code/skills/cloned", "cloned")
        .write(
            "code/skills/.git/config",
            "[core]\n[remote \"origin\"]\n\turl = git@github.com:me/skills.git\n[branch \"main\"]\n",
        )
        .link(".claude/skills/cloned", "code/skills/cloned")
        .skill(".claude/skills/mine", "mine");
    let installed = home.0.path().join(claude);
    let kit = home.0.path().join(grok);
    let registry = format!(
        r#"{{"repos":{{"kit-1":{{"path":{kit:?},"plugins":{{"kit":{{}}}},"kind":{{"type":"Git","url":"https://github.com/b/kit"}}}}}}}}"#
    );
    let home = home.write(".grok/installed-plugins/registry.json", &registry);
    let home = home.write(
        ".claude/plugins/installed_plugins.json",
        &format!(
            r#"{{"plugins":{{"tool@market":[{{"scope":"user","installPath":"{}"}}]}}}}"#,
            installed.display()
        ),
    );
    let scan = home.scan();
    let origin = |name: &str| {
        let mut copies = scan.copies.iter();
        let copy = copies.find(|c| c.manifest.name.as_deref() == Some(name));
        copy.unwrap_or_else(|| panic!("{name}")).origin.clone()
    };
    let repo = |name: &str| Origin {
        repo: Some(name.into()),
        ..Origin::default()
    };
    assert_eq!(origin("cli"), repo("a/skills"));
    assert_eq!(
        origin("market"),
        Origin {
            marketplace: Some("market".into()),
            claimed: true,
            ..repo("said/tool")
        }
    );
    assert_eq!(origin("registry"), repo("b/kit"));
    assert_eq!(
        origin("directory").marketplace.as_deref(),
        Some("directory")
    );
    assert_eq!(
        origin("account").maker.as_deref(),
        Some("anthropic-example")
    );
    assert_eq!(origin("cloned"), repo("me/skills"));
    assert_eq!(origin("mine"), Origin::default());
}

#[test]
fn coding_apps_are_separate_from_agents_and_their_settings_are_private() {
    let empty = Home::new().write(
        "Applications/Orca.app/Contents/Info.plist",
        "<plist><dict><key>CFBundleIdentifier</key><string>org.plotly.orca</string></dict></plist>",
    );
    assert!(empty.scan().clients.is_none());
    let home = empty
        .write(".t3/userdata/settings.json", "PRIVATE-invalid")
        .write(
            "Library/Application Support/Orca/state.json",
            "PRIVATE-invalid",
        );
    let scan = home.scan();
    assert!(scan.agents.is_empty());
    assert!(scan.unsupported.is_empty());
    assert!(scan.problems.is_empty());
    assert!(scan.servers.is_empty());
    let serialized = serde_json::to_string(&scan).unwrap();
    assert!(!serialized.contains("PRIVATE"));
    assert!(!serialized.contains("userdata"));
    let clients = scan.clients.unwrap();
    assert_eq!(clients.len(), 2);
    assert!(clients.iter().all(|client| !client.installed));
}

#[cfg(target_os = "macos")]
#[test]
fn coding_apps_match_xml_and_binary_bundles() {
    use nikothine_core::CodingApp;
    let home = Home::new()
        .write(
            "Applications/T3 Code (Beta).app/Contents/Info.plist",
            "<plist><dict><key>CFBundleIdentifier</key>\n<string>com.t3tools.t3code</string></dict></plist>",
        )
        .write("Applications/Orca.app/Contents/Info.plist", "")
        .skill(".codex/skills/check", "check");
    plist::to_file_binary(
        home.0
            .path()
            .join("Applications/Orca.app/Contents/Info.plist"),
        &serde_json::json!({"CFBundleIdentifier": "com.stablyai.orca"}),
    )
    .unwrap();
    let scan = home.scan();
    assert_eq!(scan.agents.len(), 1);
    assert_eq!(scan.skills.len(), 1);
    let clients = scan.clients.unwrap();
    assert_eq!(clients.len(), 2);
    assert_eq!(clients[0].id, CodingApp::T3Code);
    assert_eq!(clients[1].id, CodingApp::Orca);
    assert!(clients.iter().all(|client| client.installed));
}

#[test]
fn a_settings_file_that_cannot_be_read_is_reported() {
    let home = Home::new()
        .write(".codex/config.toml", "[plugins")
        .write(".kiro/x", "")
        .write(".cursor/x", "");
    let scan = home.scan();
    assert_eq!(scan.problems.len(), 1);
    assert_eq!(home.short(&scan.problems[0].path), ".codex/config.toml");
    assert_eq!(scan.unsupported.len(), 1);
    assert_eq!(scan.unsupported[0].name, "Kiro");
    assert_eq!(scan.agents.len(), 1);
}

#[test]
fn opencode_hides_what_its_last_matching_permission_denies() {
    let home = tempfile::tempdir().unwrap();
    let write = |path: &str, text: &str| {
        let path = home.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    };
    for name in ["in-a", "in-b", "other"] {
        let text = format!("---\nname: {name}\ndescription: d\n---\n");
        write(&format!(".agents/skills/{name}/SKILL.md"), &text);
    }
    write(
        ".config/opencode/opencode.json",
        r#"{ "permissions": [
            { "action": "skill", "resource": "in-*", "effect": "deny" },
            { "action": "skill", "resource": "in-b", "effect": "ask" },
            { "action": "bash", "resource": "*", "effect": "deny" }
        ] }"#,
    );
    let scan = nikothine_core::scan(&nikothine_core::Env::new(home.path(), Vec::new()));
    let loaded = scan
        .entries(nikothine_core::AgentId::OpenCode)
        .filter(|e| e.is_loaded());
    let names: Vec<&str> = loaded.map(|e| e.call_name.as_str()).collect();
    assert_eq!(names, ["in-b", "other"]);
}
