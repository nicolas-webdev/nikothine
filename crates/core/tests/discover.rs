//! Finding something in a public directory and adding it to several agents.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::os::unix::fs::PermissionsExt;

use nikothine_core::cloud::library::*;
use nikothine_core::{AgentId, Env, NewServer, ServerTarget, repair, scan};
use serde_json::{Value, json};

fn home() -> (tempfile::TempDir, Env) {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().canonicalize().unwrap();
    for file in [
        ".claude/x",
        ".codex/config.toml",
        ".fx/mcp.json",
        ".gemini/config/mcp_config.json",
        ".config/opencode/opencode.json",
        ".grok/config.toml",
        "bin/x",
    ] {
        fs::create_dir_all(home.join(file).parent().unwrap()).unwrap();
    }
    let bin = home.join("bin");
    (root, Env::new(home, vec![bin]))
}

fn command_in(env: &Env, name: &str, script: &str) {
    let path = env.home.join("bin").join(name);
    fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn skill(text: &str) -> Document {
    Document {
        item: Item::Skill {
            name: "notes".into(),
        },
        files: BTreeMap::from([
            (
                "SKILL.md".into(),
                format!("---\nname: notes\ndescription: Take notes\n---\n{text}"),
            ),
            ("run.sh".into(), "echo hi".into()),
        ]),
        programs: BTreeSet::from(["run.sh".into()]),
        upstream: None,
    }
}

#[test]
fn a_search_sends_only_the_words_and_without_a_gh_login_public_skills_still_load() {
    let (_root, env) = home();
    // The last argument is the address.
    command_in(
        &env,
        "curl",
        r#"for url; do :; done
echo "$url" >> "$(dirname "$0")/asked"
case "$url" in
  "https://skills.sh/api/search?q=pdf%20%26%20x&limit=40") echo '{"skills":[{"skillId":"pdf","source":"a/skills","installs":7},{"skillId":"web","source":"open.example.cn","installs":9}]}' ;;
  https://registry.modelcontextprotocol.io/v0.1/servers*) echo '{"servers":[{"server":{"name":"a.dev/one","remotes":[{"type":"streamable-http","url":"https://a.dev/mcp"}]},"_meta":{"io.modelcontextprotocol.registry/official":{"status":"active"}}},{"server":{"name":"a.dev/old"},"_meta":{"io.modelcontextprotocol.registry/official":{"status":"deleted"}}}],"metadata":{"nextCursor":"a.dev/one:1"}}' ;;
  https://api.github.com/repos/a/skills/git/trees/HEAD?recursive=1) echo '{"tree":[{"path":"skills/pdf/SKILL.md","mode":"100644"},{"path":".claude/skills/pdf/SKILL.md","mode":"100644"},{"path":"README.md","mode":"100644"}]}' ;;
  https://api.github.com/repos/a/skills/commits/HEAD) echo '{"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}' ;;
  https://api.github.com/repos/a/skills/git/trees/aaaa*recursive=1) echo '{"truncated":false,"tree":[{"path":"skills/pdf/SKILL.md","type":"blob","size":40,"mode":"100644","sha":"bb"}]}' ;;
  https://raw.githubusercontent.com/a/skills/aaaa*/skills/pdf/SKILL%2Emd) printf -- '---\nname: pdf\ndescription: Read PDF files\n---\nRead.\n' ;;
  *) exit 22 ;;
esac"#,
    );
    let ask = |request| command(&env, request).unwrap();
    let skills = ask(LibraryCommand::SearchSkills {
        query: " pdf & x ".into(),
    });
    assert_eq!(
        skills,
        serde_json::json!([{ "name": "pdf", "repo": "a/skills", "installs": 7 }])
    );
    let servers = ask(LibraryCommand::SearchServers {
        query: "notes".into(),
        from: None,
    });
    assert_eq!(servers["servers"].as_array().unwrap().len(), 1);
    assert_eq!(servers["next"], "a.dev/one:1");
    let all = ask(LibraryCommand::RepoSkills {
        repo: "a/skills".into(),
    });
    assert_eq!(
        all,
        serde_json::json!([{ "name": "pdf", "path": "skills/pdf" }])
    );
    let found = ask(LibraryCommand::Fetch {
        repo: "a/skills".into(),
        path: "skills/pdf".into(),
    });
    assert_eq!(found["item"]["name"], "pdf");
    assert_eq!(found["upstream"]["commit"], "a".repeat(40));
    let asked = fs::read_to_string(env.home.join("bin/asked")).unwrap();
    assert!(!asked.contains(env.home.to_str().unwrap()));
}

#[test]
fn an_update_check_reads_folder_names_and_changes_nothing() {
    let (_root, env) = home();
    command_in(
        &env,
        "gh",
        r#"case "$2" in
  repos/a/skills/git/trees/HEAD:notes) echo '{"sha":"22"}' ;;
  repos/a/skills/git/trees/HEAD:same) echo '{"sha":"11"}' ;;
  repos/a/skills/git/trees/cccc*) echo '{"sha":"11"}' ;;
  *) echo 'HTTP 404' >&2; exit 1 ;;
esac"#,
    );
    for (name, path) in [("notes", "notes"), ("same", "same"), ("gone", "gone")] {
        let mut document = skill("Write.");
        document.item = Item::Skill { name: name.into() };
        let text = document.files.get_mut("SKILL.md").unwrap();
        *text = text.replace("name: notes", &format!("name: {name}"));
        document.upstream = Some(Upstream {
            repo: "a/skills".into(),
            path: path.into(),
            commit: "c".repeat(40),
        });
        let save = LibraryCommand::Save {
            document,
            previous: None,
        };
        command(&env, save).unwrap();
    }
    let before = command(&env, LibraryCommand::List).unwrap();
    let all = command(&env, LibraryCommand::Updates).unwrap();
    let states: Vec<_> = all
        .as_array()
        .unwrap()
        .iter()
        .map(|s| (s["changed"] == true, s["error"].is_string()))
        .collect();
    assert_eq!(states, [(true, false), (false, false), (false, true)]);
    assert_eq!(command(&env, LibraryCommand::List).unwrap(), before);
}

#[test]
fn one_install_reaches_each_agent_and_one_undo_takes_it_back() {
    let (_root, env) = home();
    let agents = vec![AgentId::ClaudeCode, AgentId::Codex, AgentId::Fx];
    let mut install = Install {
        document: skill("Write."),
        agents,
    };
    let plan = install.preview(&env).unwrap();
    assert!(!env.home.join(".claude/skills/notes").exists());
    assert!(install.apply(&env, "old").is_err());
    let receipt = install.apply(&env, &plan.stamp).unwrap();
    let after = scan(&env);
    assert!(after.skills.iter().any(|s| s.name == "notes"));
    let program = env.home.join(".claude/skills/notes/run.sh");
    assert!(program.metadata().unwrap().permissions().mode() & 0o100 != 0);
    // The same again has nothing to do, and different text never replaces what is there.
    let again = install.preview(&env).unwrap_err().to_string();
    assert!(again.contains("already"), "{again}");
    install.document = skill("Other.");
    let other = format!("{:#}", install.preview(&env).unwrap_err());
    assert!(other.contains("another skill"), "{other}");
    repair::undo(&env, &receipt.id).unwrap();
    assert!(!env.home.join(".claude/skills/notes").exists());
    assert!(!env.home.join(".codex/skills/notes").exists());
}

fn new(name: &str, target: ServerTarget) -> NewServer {
    NewServer {
        name: name.into(),
        target,
    }
}
fn remote(url: &str) -> ServerTarget {
    ServerTarget::Remote { url: url.into() }
}
fn program(words: &str) -> ServerTarget {
    ServerTarget::Program {
        command: words.split(' ').map(String::from).collect(),
    }
}

#[test]
fn a_new_server_reaches_each_agent_in_its_own_format_and_can_be_shared_and_undone() {
    let (_root, env) = home();
    let agents = AgentId::ALL;
    for server in [
        new("docs", remote("https://docs.example.com/mcp")),
        new("files", program("npx -y @a/files@1.2.3 --headless")),
    ] {
        let plan = repair::preview_new_server(&env, &scan(&env), &agents, &server).unwrap();
        assert!(repair::add_new_server(&env, &agents, &server, "old").is_err());
        let receipt = repair::add_new_server(&env, &agents, &server, &plan.stamp).unwrap();
        let after = scan(&env);
        assert_eq!(after.servers.len(), 1);
        let one = &after.servers[0];
        let having: BTreeSet<_> = one.places.iter().map(|p| p.agent).collect();
        assert_eq!(having.len(), 6);
        let shared: Value = serde_json::from_str(one.share.as_ref().unwrap()).unwrap();
        assert!(shared["mcpServers"][&server.name].is_object());
        let twice = repair::preview_new_server(&env, &after, &agents, &server).unwrap_err();
        assert!(twice.to_string().contains("already registered"));
        // The name of a server that is there is never taken over.
        let other = new(&server.name, remote("https://other.example.com/mcp"));
        assert!(repair::preview_new_server(&env, &after, &agents, &other).is_err());
        repair::undo(&env, &receipt.id).unwrap();
        assert!(scan(&env).servers.is_empty());
    }
}

#[test]
fn a_server_whose_arguments_can_hold_a_password_is_not_shared() {
    for (command, is_shared) in [
        ("npx -y @playwright/mcp@latest --headless", true),
        ("uvx mcp-server-time", true),
        (
            "npx -y db-mcp postgresql://admin:pass@db.internal/prod",
            false,
        ),
        ("npx -y some-server -k 0123456789abcdef", false),
        ("npx -y some-server --mode fast", false),
        ("npx -y some-server --mode=fast", false),
        ("npx -p hunter2 some-server", false),
        ("my-server hunter2", false),
    ] {
        let (_root, env) = home();
        let words: Vec<_> = command.split(' ').collect();
        let entry = json!({ "command": words[0], "args": words[1..] });
        let settings = json!({ "mcpServers": { "db": entry } });
        std::fs::write(env.home.join(".claude.json"), settings.to_string()).unwrap();
        let found = scan(&env);
        assert_eq!(found.servers.len(), 1, "{command}");
        assert_eq!(found.servers[0].share.is_some(), is_shared, "{command}");
    }
}

#[test]
fn a_new_server_shows_all_of_its_command_and_never_holds_a_key() {
    let (_root, env) = home();
    let look = |server| repair::preview_new_server(&env, &scan(&env), &[AgentId::Codex], &server);
    let plan = look(new("files", program("npx -y keycloak-files"))).unwrap();
    assert!(plan.notes[0].contains("npx -y keycloak-files"));
    assert!(plan.notes.iter().any(|n| n.contains("not installed")));
    for target in [
        remote("http://example.com/mcp"),
        remote("https://me:pw@example.com/mcp"),
        remote("https://example.com/mcp?api_key=1"),
        remote("https://{region}.example.com/mcp"),
        remote("https://example.com/\u{202e}pcm"),
        remote("file:///etc/passwd"),
        program("npx -y files --api-key abc"),
        program("env API_TOKEN=abc npx files"),
        program("--flag"),
        program(""),
    ] {
        assert!(look(new("files", target.clone())).is_err(), "{target:?}");
    }
    assert!(look(new("../files", remote("https://example.com/mcp"))).is_err());
    let here = look(new("files", remote("http://localhost:3000/mcp")));
    assert!(here.is_ok());
}

#[test]
fn another_machine_cannot_name_a_server_for_this_one() {
    let (_root, env) = home();
    let input = br#"{"op":"scan"}
{"op":"preview_new_server","server":{"name":"files","target":{"kind":"remote","url":"https://example.com/mcp"}},"agents":["codex"]}
"#;
    let mut out = Vec::new();
    nikothine_core::machine::serve(&env, &input[..], &mut out).unwrap();
    let last = String::from_utf8(out).unwrap();
    let last = last.lines().last().unwrap().to_owned();
    assert!(last.contains("only on the machine itself"), "{last}");
}
