//! Which agent has which MCP server, and that no key from an entry leaves the settings.

use std::fs;
use std::os::unix::fs::PermissionsExt;

use nikothine_core::{AgentId, Env, Server, ServerFrom, scan};

fn servers(files: &[(&str, &str)]) -> (Vec<Server>, String) {
    let home = tempfile::tempdir().unwrap();
    let write = |path: &str, text: &str| {
        let path = home.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, text).unwrap();
        path
    };
    for (command, folder) in [("codex", ".codex"), ("claude", ".claude"), ("fx", ".fx")] {
        let path = write(&format!("bin/{command}"), "#!/bin/sh\necho 1.0.0\n");
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        fs::create_dir_all(home.path().join(folder)).unwrap();
    }
    for (path, text) in files {
        write(path, text);
    }
    let scan = scan(&Env::new(home.path(), vec![home.path().join("bin")]));
    let all = serde_json::to_string(&scan).unwrap();
    (scan.servers, all)
}

fn commands(server: &Server) -> Vec<&str> {
    server.add.iter().map(|a| a.command.as_str()).collect()
}

#[test]
fn only_the_exact_public_zapier_registration_offers_a_local_login() {
    let (found, _) = servers(&[
        (
            ".codex/config.toml",
            "[mcp_servers.zapier]\nurl = 'https://mcp.zapier.com/api/v1/connect'",
        ),
        (
            ".claude.json",
            r#"{"mcpServers":{"zapier":{"url":"https://example.org/connect"}}}"#,
        ),
        (
            ".fx/mcp.json",
            r#"{"mcpServers":{"zapier":{"url":"https://mcp.zapier.com/api/v1/connect?private=1"}}}"#,
        ),
    ]);
    let zapier = found.iter().find(|s| s.zapier).unwrap();
    assert_eq!(zapier.places.len(), 1);
    assert_eq!(
        zapier.places[0].login.as_deref(),
        Some("codex mcp login zapier")
    );
    assert!(
        found
            .iter()
            .filter(|s| !s.zapier)
            .flat_map(|s| &s.places)
            .all(|p| p.login.is_none())
    );
    assert!(zapier.add.is_empty());
}

#[test]
fn one_server_in_two_agents_is_one_row_and_the_third_agent_can_get_it() {
    let (found, _) = servers(&[
        (
            ".codex/config.toml",
            "[mcp_servers.vercel]\nurl = \"https://mcp.vercel.com\"\nenabled = false\n",
        ),
        (
            ".fx/mcp.json",
            r#"{"mcpServers":{"vercel":{"type":"http","url":"https://mcp.vercel.com/"}}}"#,
        ),
    ]);
    let [server] = found.as_slice() else {
        panic!("{found:?}")
    };
    let places: Vec<_> = server
        .places
        .iter()
        .map(|p| (p.agent, p.on.unwrap()))
        .collect();
    assert_eq!(places, [(AgentId::Codex, false), (AgentId::Fx, true)]);
    assert_eq!(server.places[0].from, ServerFrom::Settings);
    assert_eq!(
        commands(server),
        ["claude mcp add --scope user --transport http vercel https://mcp.vercel.com"]
    );
}

#[test]
fn a_program_keeps_its_arguments_and_they_are_quoted() {
    let (found, _) = servers(&[(
        ".claude.json",
        r#"{"mcpServers":{"files":{"command":"npx","args":["-y","server","/me/My $(id) files"]}}}"#,
    )]);
    assert_eq!(found[0].target, "npx");
    assert_eq!(
        commands(&found[0]),
        [
            "codex mcp add files -- npx -y server '/me/My $(id) files'",
            "fx mcp add files -- npx -y server '/me/My $(id) files'"
        ]
    );
}

#[test]
fn a_key_never_leaves_the_settings_and_such_a_server_has_no_command() {
    let key = "hunter2hunter2hunter2";
    for about in [
        r#""url":"https://a.example/mcp","headers":{"Authorization":"KEY"}"#,
        r#""url":"https://a.example/mcp?k=KEY""#,
        r#""url":"https://me:KEY@a.example/mcp""#,
        r#""url":"https://a.example/s/KEY/mcp""#,
        r#""command":"npx","env":{"API_KEY":"KEY"}"#,
        r#""command":"npx","args":["server","--api-key","KEY"]"#,
        r#""command":"npx","args":["server","--token=KEY"]"#,
    ] {
        let about = about
            .replace("KEY\"", &format!("{key}\""))
            .replace("KEY@", &format!("{key}@"));
        let about = about.replace("/KEY/", &format!("/{key}/"));
        let about = about.replace(&format!("API_{key}"), "API_KEY");
        assert!(about.contains(key), "{about}");
        let text = format!(r#"{{"mcpServers":{{"a":{{{about}}}}}}}"#);
        let (found, all) = servers(&[(".claude.json", &text)]);
        assert_eq!(found.len(), 1, "{about}");
        assert!(found[0].add.is_empty(), "{about}: {:?}", found[0].add);
        assert!(!all.contains(key), "{about}");
    }
}

#[test]
fn opencode_has_its_servers_in_one_of_two_places() {
    for text in [
        r#"{"mcp":{"a":{"type":"local","command":["npx","server"]}}}"#,
        r#"{"mcp":{"servers":{"a":{"type":"local","command":["npx","server"]}}}}"#,
    ] {
        let (found, _) = servers(&[(".config/opencode/opencode.json", text)]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].places[0].agent, AgentId::OpenCode);
        assert_eq!(commands(&found[0])[1], "codex mcp add a -- npx server");
    }
}

#[test]
fn another_server_with_the_same_name_is_not_replaced() {
    let (found, _) = servers(&[
        (
            ".codex/config.toml",
            "[mcp_servers.docs]\nurl = \"https://one.example\"\n",
        ),
        (
            ".fx/mcp.json",
            r#"{"mcpServers":{"docs":{"url":"https://two.example"}}}"#,
        ),
    ]);
    assert_eq!(found.len(), 2);
    for server in &found {
        let agents: Vec<_> = server.add.iter().map(|a| a.agent).collect();
        assert_eq!(agents, [AgentId::ClaudeCode]);
    }
}
