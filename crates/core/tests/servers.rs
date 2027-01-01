//! Each edit is made in a disposable home. A value shares a line with the
//! switch to catch leaks through an ordinary line-based diff.
use std::fs;

use nikothine_core::repair::{
    ServerAction, change_server, change_servers, history, preview_server, preview_servers, undo,
};
use nikothine_core::{AgentId, Colour, Env, scan};

#[test]
fn server_switches_require_a_current_preview_and_keep_private_values_local() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let dir = env.home.join(".agents/skills/draft");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join("SKILL.md"),
        "---\nname: draft\ndescription: For mcp__my_notes__search\n---\n",
    )
    .unwrap();
    for (agent, file, original, enabled) in [
        (
            AgentId::Codex,
            ".codex/config.toml",
            "# keep\n[mcp_servers.my-notes]\nenabled = false\ncommand = 'notes'\nenv = { NOTE_KEY = 'PRIVATE' }\n",
            true,
        ),
        (
            AgentId::Grok,
            ".grok/config.toml",
            "# keep\ndisabled_mcp_servers = ['my-notes', 'other']\n[mcp_servers.my-notes]\nenabled = true\ncommand = 'notes'\nenv = { NOTE_KEY = 'PRIVATE' }\n",
            true,
        ),
        (
            AgentId::OpenCode,
            ".config/opencode/opencode.jsonc",
            "// keep\n{\"mcp\":{\"servers\":{\"my-notes\":{\"type\":\"remote\",\"url\":\"PRIVATE\",\"headers\":{\"Authorization\":\"PRIVATE\"}}}}}",
            false,
        ),
    ] {
        let path = env.home.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, original).unwrap();
        let action = ServerAction {
            expected: None,
            agent,
            name: "my-notes".into(),
            path: path.clone(),
            enabled,
        };
        let before = scan(&env);
        let server = before
            .servers
            .iter()
            .find(|s| s.places.iter().any(|p| p.agent == agent))
            .unwrap();
        let place = server.places.iter().find(|p| p.agent == agent).unwrap();
        assert_eq!(place.on, Some(!enabled));
        assert!(place.editable);
        assert!(server.needs == ["NOTE_KEY"] || server.needs == ["Authorization"]);
        assert!(!serde_json::to_string(&before).unwrap().contains("PRIVATE"));
        let preview = preview_server(&env, &before, &action).unwrap();
        assert!(!serde_json::to_string(&preview).unwrap().contains("PRIVATE"));
        assert!(preview.edits[0].lines.is_empty());
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        fs::write(&path, format!("{original}\n")).unwrap();
        assert!(change_server(&env, &action, &preview.stamp).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), format!("{original}\n"));
        fs::write(&path, original).unwrap();
        let done = change_server(&env, &action, &preview.stamp).unwrap();
        assert!(!serde_json::to_string(&done).unwrap().contains("PRIVATE"));
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("PRIVATE") && text.contains("keep"));
        if agent == AgentId::Grok {
            assert!(text.contains("other"));
            assert!(
                !text
                    .lines()
                    .find(|line| line.starts_with("disabled_mcp_servers"))
                    .unwrap()
                    .contains("my-notes")
            );
        }
        let verdict = |s: &nikothine_core::Scan| {
            s.skills[0]
                .cells
                .iter()
                .find(|c| c.agent == agent)
                .unwrap()
                .colour
        };
        let after = scan(&env);
        let good = if enabled { &after } else { &before };
        let missing = if enabled { &before } else { &after };
        assert_eq!(verdict(good), Colour::Green);
        assert_eq!(verdict(missing), Colour::Red);
        undo(&env, &done.id).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), original);
    }
}

#[test]
fn only_a_documented_boolean_switch_in_the_agents_own_settings_is_editable() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path(), vec![]);
    for (file, original) in [
        (
            ".codex/config.toml",
            "[mcp_servers.broken]\ncommand='notes'\nenabled='sometimes'",
        ),
        (".grok/config.toml", "[compat.claude]\nmcps = false\n"),
        (
            ".claude.json",
            r#"{"mcpServers":{"claude-only":{"command":"notes"}}}"#,
        ),
        (
            ".config/opencode/opencode.json",
            r#"{"mcp":{"flat":{"command":["notes"]}}}"#,
        ),
    ] {
        let path = env.home.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, original).unwrap();
    }
    let before = scan(&env);
    let places: Vec<_> = before.servers.iter().flat_map(|s| &s.places).collect();
    assert!(
        places
            .iter()
            .all(|p| !p.editable && p.agent != AgentId::Grok)
    );
    assert!(places.iter().any(|p| p.name == "broken" && p.on.is_none()));
    assert!(
        places
            .iter()
            .any(|p| p.name == "flat" && p.agent == AgentId::OpenCode)
    );
}

#[test]
fn no_switch_for_other_paths_or_unknown_servers() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path(), vec![]);
    fs::create_dir(env.home.join(".codex")).unwrap();
    let path = env.home.join(".codex/config.toml");
    fs::write(&path, "[mcp_servers.notes]\ncommand = 'notes'").unwrap();
    let before = scan(&env);
    for (agent, name, path) in [
        (AgentId::Codex, "notes", env.home.join("elsewhere")),
        (AgentId::Codex, "unknown", path.clone()),
        (AgentId::Grok, "notes", path.clone()),
    ] {
        let action = ServerAction {
            expected: None,
            agent,
            name: name.into(),
            path,
            enabled: false,
        };
        assert!(preview_server(&env, &before, &action).is_err());
        assert!(change_server(&env, &action, "").is_err());
    }
}

#[test]
fn one_server_set_combines_file_edits_rechecks_every_switch_and_undoes_together() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let config = env.home.join(".codex/config.toml");
    let opencode = env.home.join(".config/opencode/opencode.jsonc");
    let grok = env.home.join(".grok/config.toml");
    let original = [
        (
            &config,
            "# preserve\n[mcp_servers.design]\ncommand='app'\nenv={ EXAMPLE='PRIVATE' }\n[mcp_servers.code]\ncommand='code'\nenabled=false\n",
        ),
        (
            &opencode,
            "// keep\n{\"mcp\":{\"servers\":{\"design\":{\"type\":\"remote\",\"url\":\"PRIVATE\"},\"code\":{\"type\":\"remote\",\"url\":\"PRIVATE\",\"disabled\":true}}}}",
        ),
        (
            &grok,
            "# keep\ndisabled_mcp_servers = ['code','other']\n[mcp_servers.design]\ncommand='design'\n[mcp_servers.code]\ncommand='code'\n",
        ),
    ];
    for (file, text) in original {
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, text).unwrap();
    }
    let before = scan(&env);
    let actions: Vec<_> = [
        (AgentId::Codex, &config),
        (AgentId::OpenCode, &opencode),
        (AgentId::Grok, &grok),
    ]
    .into_iter()
    .flat_map(|(agent, path)| {
        [("design", false), ("code", true)]
            .into_iter()
            .map(move |(name, enabled)| ServerAction {
                expected: None,
                agent,
                path: path.clone(),
                name: name.into(),
                enabled,
            })
    })
    .collect();
    let check_before = || {
        for (file, text) in original {
            assert_eq!(fs::read_to_string(file).unwrap(), text);
        }
    };
    let preview = preview_servers(&env, &before, &actions).unwrap();
    assert_eq!(preview.edits.len(), 3);
    assert!(preview.edits.iter().all(|e| e.lines.is_empty()));
    assert!(!serde_json::to_string(&preview).unwrap().contains("PRIVATE"));
    check_before();
    // A stale preview in one file cancels the entire batch.
    fs::write(&opencode, format!("{}\n", original[1].1)).unwrap();
    assert!(change_servers(&env, &actions, &preview.stamp).is_err());
    assert_eq!(fs::read_to_string(&config).unwrap(), original[0].1);
    assert!(history(&env).unwrap().is_empty());
    fs::write(&opencode, original[1].1).unwrap();
    assert!(change_servers(&env, &actions[1..], &preview.stamp).is_err());
    check_before();
    let made = change_servers(&env, &actions, &preview.stamp).unwrap();
    let after = scan(&env);
    for action in &actions {
        assert!(
            after
                .servers
                .iter()
                .flat_map(|s| &s.places)
                .any(|p| p.agent == action.agent
                    && p.path == action.path
                    && p.name == action.name
                    && p.on == Some(action.enabled))
        );
    }
    assert!(
        fs::read_to_string(&config)
            .unwrap()
            .contains("EXAMPLE='PRIVATE'")
    );
    assert!(fs::read_to_string(&grok).unwrap().contains("other"));
    assert!(fs::read_to_string(&opencode).unwrap().contains("// keep"));
    assert_eq!(history(&env).unwrap().len(), 1);
    assert!(
        !serde_json::to_string(&history(&env).unwrap())
            .unwrap()
            .contains("PRIVATE")
    );
    undo(&env, &made.id).unwrap();
    check_before();
}

#[test]
fn invalid_or_repeated_switches_cannot_be_part_of_a_server_set() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let path = env.home.join(".codex/config.toml");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let original = "[mcp_servers.code]\ncommand='app'\n";
    fs::write(&path, original).unwrap();
    let switch = |name: &str| ServerAction {
        expected: None,
        agent: AgentId::Codex,
        name: name.into(),
        path: path.clone(),
        enabled: false,
    };
    let before = scan(&env);
    assert!(preview_servers(&env, &before, &[]).is_err());
    assert!(preview_servers(&env, &before, &[switch("code"), switch("code")]).is_err());
    assert!(preview_servers(&env, &before, &[switch("code"), switch("missing")]).is_err());
    assert!(
        preview_servers(
            &env,
            &before,
            &[
                switch("code"),
                ServerAction {
                    path: env.home.join("other.toml"),
                    ..switch("elsewhere")
                }
            ]
        )
        .is_err()
    );
    assert_eq!(fs::read_to_string(path).unwrap(), original);
}

#[test]
fn a_name_reused_after_scan_cannot_redirect_a_switch() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let path = env.home.join(".codex/config.toml");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "[mcp_servers.code]\ncommand='first'\n").unwrap();
    let scan = scan(&env);
    let replaced = "[mcp_servers.code]\ncommand='second'\n";
    fs::write(&path, replaced).unwrap();
    let action = ServerAction {
        expected: None,
        agent: AgentId::Codex,
        name: "code".into(),
        path: path.clone(),
        enabled: false,
    };
    let preview = preview_server(&env, &scan, &action).unwrap();
    assert!(change_server(&env, &action, &preview.stamp).is_err());
    let expected = serde_json::to_value(&scan.servers[0]).unwrap()["identity_hash"]
        .as_str()
        .unwrap()
        .to_owned();
    let saved = ServerAction {
        expected: Some(expected),
        ..action
    };
    let fresh = nikothine_core::scan(&env);
    assert!(preview_servers(&env, &fresh, &[saved]).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), replaced);
    assert!(history(&env).unwrap().is_empty());
}
