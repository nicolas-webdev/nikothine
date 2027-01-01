use std::fs;

use nikothine_core::{
    AgentId, Env,
    repair::{add_zapier, preview_zapier, undo},
    scan,
};

const ENDPOINT: &str = "https://mcp.zapier.com/api/v1/connect";

#[test]
fn one_preview_for_all_six_agents_and_one_undo() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".claude")).unwrap();
    let originals = [
        (
            ".claude.json",
            r#"{"mcpServers":{"other":{"command":"test","env":{"K":"PRIVATE"}}}}"#,
        ),
        (
            ".codex/config.toml",
            "# keep\n[mcp_servers.other]\nurl = 'https://other.invalid'\n",
        ),
        (".grok/config.toml", "[compat.claude]\nmcps = false\n"),
        (
            ".config/opencode/opencode.jsonc",
            "// keep\n{\"mcp\":{\"servers\":{}},}",
        ),
        (".gemini/config/mcp_config.json", "{}"),
        (".fx/mcp.json", r#"{"other":"PRIVATE"}"#),
    ];
    for (file, original) in originals {
        let path = env.home.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, original).unwrap();
    }
    let agents = AgentId::ALL;
    let before = scan(&env);
    let preview = preview_zapier(&env, &before, &agents).unwrap();
    assert_eq!(preview.edits.len(), 6);
    assert!(preview.edits.iter().all(|e| e.lines.is_empty()));
    assert!(!serde_json::to_string(&preview).unwrap().contains("PRIVATE"));
    assert!(add_zapier(&env, &agents, "").is_err());
    assert!(add_zapier(&env, &[AgentId::Codex], &preview.stamp).is_err());
    for (file, original) in originals {
        assert_eq!(fs::read_to_string(env.home.join(file)).unwrap(), original);
    }
    let receipt = add_zapier(&env, &agents, &preview.stamp).unwrap();
    let after = scan(&env);
    let server = after.servers.iter().find(|s| s.zapier).unwrap();
    assert_eq!(server.target, ENDPOINT);
    assert_eq!(server.places.len(), 6);
    assert!(server.places.iter().all(|p| p.on == Some(true)));
    assert!(server.needs.is_empty());
    assert!(after.problems.is_empty());
    assert!(preview_zapier(&env, &after, &agents).is_err());
    for (file, original) in originals {
        let text = fs::read_to_string(env.home.join(file)).unwrap();
        for retained in ["PRIVATE", "keep", "other"]
            .iter()
            .filter(|s| original.contains(**s))
        {
            assert!(text.contains(retained));
        }
    }
    undo(&env, &receipt.id).unwrap();
    for (file, original) in originals {
        assert_eq!(fs::read_to_string(env.home.join(file)).unwrap(), original);
    }
}

#[test]
fn claude_inheritance_is_disclosed_and_a_change_invalidates_the_preview() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".claude")).unwrap();
    fs::create_dir(env.home.join(".grok")).unwrap();
    let path = env.home.join(".grok/config.toml");
    let preview = preview_zapier(&env, &scan(&env), &[AgentId::ClaudeCode]).unwrap();
    assert!(preview.notes.iter().any(|s| s.contains("Grok")));
    fs::write(&path, "[compat.claude]\nmcps = false\n").unwrap();
    assert!(add_zapier(&env, &[AgentId::ClaudeCode], &preview.stamp).is_err());
    assert!(!env.home.join(".claude.json").exists());
    fs::write(&path, "").unwrap();
    let agents = [AgentId::ClaudeCode, AgentId::Grok];
    let preview = preview_zapier(&env, &scan(&env), &agents).unwrap();
    assert_eq!(preview.edits.len(), 1);
    let receipt = add_zapier(&env, &agents, &preview.stamp).unwrap();
    assert_eq!(scan(&env).servers[0].places.len(), 2);
    assert_eq!(fs::read_to_string(path).unwrap(), "");
    undo(&env, &receipt.id).unwrap();
    assert!(!env.home.join(".claude.json").exists());
}

#[test]
fn collisions_malformed_files_and_late_changes_leave_the_batch_untouched() {
    let temp = tempfile::tempdir().unwrap();
    let env = Env::new(temp.path().canonicalize().unwrap(), vec![]);
    let agents = [AgentId::Codex, AgentId::Fx];
    assert!(preview_zapier(&env, &scan(&env), &agents).is_err());
    fs::create_dir(env.home.join(".codex")).unwrap();
    fs::create_dir(env.home.join(".fx")).unwrap();
    let path = env.home.join(".fx/mcp.json");
    let preview = preview_zapier(&env, &scan(&env), &agents).unwrap();
    fs::write(&path, "{}").unwrap();
    assert!(add_zapier(&env, &agents, &preview.stamp).is_err());
    for bad in [
        r#"{"mcpServers":"PRIVATE"}"#,
        r#"{"mcpServers":{"zapier":{}}}"#,
        r#"{"mcpServers":{"Zapier":{"command":"PRIVATE"}}}"#,
        r#"{"mcpServers":{"alias":{"url":"https://mcp.zapier.com/api/v1/connect"}}}"#,
        r#"{"mcpServers":PRIVATE}"#,
    ] {
        fs::write(&path, bad).unwrap();
        let error = preview_zapier(&env, &scan(&env), &agents).unwrap_err();
        assert!(!format!("{error:#}").contains("PRIVATE"));
        assert_eq!(fs::read_to_string(&path).unwrap(), bad);
        assert!(!env.home.join(".codex/config.toml").exists());
    }
}
