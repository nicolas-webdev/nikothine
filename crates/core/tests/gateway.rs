#[path = "mock/gateway.rs"]
mod mock;

use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Barrier, Mutex};
use std::time::{Duration, Instant};

use mock::{MACHINE, Mock, contract, redirect, reply};
use nikothine_core::gateway::{
    self, GatewayAccess, GatewayCommand, GatewayConnection, GatewayPoll, GatewaySetup,
    GatewayStatus, Limits,
};
use nikothine_core::{AgentId, Env, scan};
use serde_json::{Value, json};

const ALL: &[&str] = &["claude", "codex", "grok", "opencode", "agy", "fx"];

struct Home {
    _dir: tempfile::TempDir,
    env: Env,
}

impl Home {
    fn new() -> Home {
        let dir = tempfile::tempdir().unwrap();
        let env = Env::new(dir.path().canonicalize().unwrap(), vec![]);
        let home = Home { _dir: dir, env };
        for folder in [
            ".claude",
            ".codex",
            ".grok",
            ".config/opencode",
            ".gemini/config",
            ".fx",
        ] {
            fs::create_dir_all(home.path(folder)).unwrap();
        }
        home.cli(".cargo/bin/nikothine", "echo --agent");
        home
    }

    fn path(&self, file: &str) -> PathBuf {
        self.env.home.join(file)
    }

    fn cli(&self, file: &str, body: &str) {
        let path = self.path(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn folder(&self) -> PathBuf {
        if cfg!(target_os = "macos") {
            self.path(&format!("{}/gateway", nikothine_core::DATA_DIR))
        } else {
            self.path(".local/state/nikothine/gateway")
        }
    }

    fn connect(&self, mock: &Mock) {
        let pairing = gateway::start(&self.env, &mock.url, Some("Studio")).unwrap();
        assert_eq!(pairing.poll(&self.env).unwrap(), GatewayPoll::Approved);
    }

    fn connected(&self) -> GatewayConnection {
        match gateway::status(&self.env).unwrap() {
            GatewayStatus::Connected(c) => c,
            other => panic!("{other:?}"),
        }
    }

    fn install(&self, agents: &[AgentId]) -> String {
        let preview = gateway::preview_install(&self.env, agents).unwrap();
        gateway::install(&self.env, agents, &preview.stamp)
            .unwrap()
            .id
    }

    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.path(file)).unwrap()
    }
}

#[test]
fn only_https_or_this_machine() {
    let home = Home::new();
    for bad in [
        "http://example.com",
        "http://127.0.0.1.example.com",
        "http://localhost.example.com",
        "http://0x7f.1",
        "http://[::1]",
        "ftp://example.com",
        "example",
        "user:pw@example.com/mcp",
        "https://user:pw@example.com",
        "https://user:pw@example.com/mcp",
        "javascript:alert(1)",
        "https://vercel.com/me/gateway",
        gateway::DEPLOY_URL,
        gateway::DOCS_URL,
        "file:///etc/passwd",
        "https:\\\\example.com",
        "",
    ] {
        assert!(gateway::checked_address(bad).is_err(), "{bad}");
        assert!(gateway::start(&home.env, bad, None).is_err(), "{bad}");
    }
}

#[test]
fn sloppy_addresses_name_the_origin() {
    for typed in [
        "gw.example.com",
        "  gw.example.com/mcp  ",
        "https://gw.example.com/",
        "HTTPS://GW.example.com:443/mcp/",
        "https://gw.example.com/pair?code=ABCD-EFGH#top",
        "gw.example.com?next=https://other.example",
        "//gw.example.com",
        "<https://gw.example.com>",
        "`gw.example.com`",
        "nikothine gateway connect https://gw.example.com",
    ] {
        assert_eq!(
            gateway::checked_address(typed).unwrap(),
            "https://gw.example.com",
            "{typed}"
        );
    }
    for (typed, origin) in [
        ("gw.example.com:8443/mcp", "https://gw.example.com:8443"),
        ("localhost:4410/mcp", "http://localhost:4410"),
        ("127.0.0.1:4410", "http://127.0.0.1:4410"),
        ("https://localhost:4410", "https://localhost:4410"),
    ] {
        assert_eq!(gateway::checked_address(typed).unwrap(), origin);
    }
    let home = Home::new();
    let mock = Mock::start(contract(ALL));
    let shown = gateway::command(
        &home.env,
        GatewayCommand::Connect {
            url: format!("{}/mcp", mock.url.trim_start_matches("http://")),
        },
    )
    .unwrap();
    assert_eq!(shown["url"], mock.url.as_str());
}

#[test]
fn only_the_fixed_pages_open_outside_a_gateway() {
    let home = Home::new();
    let owner = gateway::Owner::here(&home.env);
    assert_eq!(
        gateway::DOCS_URL,
        "https://nicolas-webdev.github.io/nikothine/docs/gateway"
    );
    assert!(gateway::DEPLOY_URL.starts_with("https://vercel.com/new/clone?repository-url="));
    assert!(gateway::DEPLOY_URL.contains("&env=GATEWAY_PASSWORD&"));
    let check = || {
        for good in [gateway::DOCS_URL, gateway::DEPLOY_URL] {
            assert_eq!(gateway::page(&home.env, good).unwrap(), good);
            assert_eq!(
                gateway::page_to_open(&home.env, &owner, good).unwrap(),
                good
            );
        }
        for bad in [
            "https://nicolas-webdev.github.io".to_owned(),
            "https://nicolas-webdev.github.io/".into(),
            "https://nicolas-webdev.github.io/other/docs/gateway".into(),
            "https://nicolas-webdev.github.io/nikothine/../other".into(),
            format!("{}/../../other", gateway::DOCS_URL),
            format!("{}?next=https://evil.example", gateway::DOCS_URL),
            "https://vercel.com/".into(),
            "https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fevil%2Fx"
                .into(),
            format!("{}&env=OTHER", gateway::DEPLOY_URL),
            gateway::DEPLOY_URL.replace("nicolas-webdev", "evil"),
        ] {
            assert!(gateway::page(&home.env, &bad).is_err(), "{bad}");
            assert!(
                gateway::page_to_open(&home.env, &owner, &bad).is_err(),
                "{bad}"
            );
        }
    };
    check();
    let mock = Mock::start(contract(ALL));
    home.connect(&mock);
    check();
}

#[test]
fn pairs_stores_privately_reports_and_disconnects() {
    let home = Home::new();
    assert_eq!(
        gateway::status(&home.env).unwrap(),
        GatewayStatus::Disconnected
    );
    let polls = AtomicUsize::new(0);
    let inner = contract(&["claude", "codex"]);
    let mock = Mock::start(move |o, r| {
        if r.path == "/api/pair/poll" && polls.fetch_add(1, Ordering::SeqCst) == 0 {
            return reply(200, json!({ "status": "pending" }));
        }
        inner(o, r)
    });
    let pairing = gateway::start(&home.env, &format!("{}/", mock.url), Some("Studio")).unwrap();
    assert_eq!(pairing.shown().code, "ABCD-EFGH");
    assert_eq!(
        pairing.shown().verify_url,
        format!("{}/pair?code=ABCD-EFGH", mock.url)
    );
    let sent = &mock.seen()[0].body;
    assert_eq!(sent["machine"], "Studio");
    assert!(["macos", "linux"].contains(&sent["platform"].as_str().unwrap()));
    assert_eq!(pairing.poll(&home.env).unwrap(), GatewayPoll::Pending);
    assert_eq!(pairing.poll(&home.env).unwrap(), GatewayPoll::Approved);

    let mode = |p: PathBuf| fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(home.folder()), 0o700);
    assert_eq!(mode(home.folder().join("credentials.json")), 0o600);

    let now = home.connected();
    assert_eq!(now.machine, "Studio");
    assert_eq!(now.pending_approvals, 2);
    assert_eq!(now.agents[1].agent, AgentId::Codex);
    assert_eq!(now.agents[1].tools, Some(42));
    assert_eq!(now.agents[1].setup, GatewaySetup::Missing);
    assert_eq!(now.connectors[1].tools, None);
    let shown = gateway::command(&home.env, GatewayCommand::Status).unwrap();
    assert_eq!(shown["state"], "connected");
    assert!(!shown.to_string().contains("SECRET"));

    assert!(gateway::start(&home.env, &mock.url, None).is_err());
    gateway::disconnect(&home.env, false).unwrap();
    let last = mock.seen().pop().unwrap();
    assert_eq!(
        (last.method.as_str(), last.path.as_str()),
        ("POST", "/api/machine/revoke")
    );
    assert_eq!(last.body, json!({}));
    assert_eq!(
        gateway::status(&home.env).unwrap(),
        GatewayStatus::Disconnected
    );
}

#[test]
fn denied_expired_and_foreign_pages() {
    let home = Home::new();
    for (word, want) in [
        ("denied", GatewayPoll::Denied),
        ("expired", GatewayPoll::Expired),
    ] {
        let inner = contract(ALL);
        let mock = Mock::start(move |o, r| match r.path.as_str() {
            "/api/pair/poll" => reply(200, json!({ "status": word })),
            _ => inner(o, r),
        });
        let pairing = gateway::start(&home.env, &mock.url, None).unwrap();
        assert_eq!(pairing.poll(&home.env).unwrap(), want);
        assert_eq!(
            gateway::status(&home.env).unwrap(),
            GatewayStatus::Disconnected
        );
    }
    let mock = Mock::start(|_, _| {
        reply(
            200,
            json!({
                "pairing_id": "p", "poll_secret": "s", "code": "AB-CD",
                "verify_url": "https://evil.example/pair", "expires_in": 60, "interval": 1
            }),
        )
    });
    assert!(gateway::start(&home.env, &mock.url, None).is_err());
}

#[test]
fn revoked_and_unreachable() {
    let home = Home::new();
    let mode = Arc::new(AtomicUsize::new(0));
    let now = mode.clone();
    let inner = contract(ALL);
    let mock = Mock::start(
        move |o, r| match (now.load(Ordering::SeqCst), r.path.as_str()) {
            (1, "/api/machine" | "/api/machine/revoke") => {
                reply(401, json!({ "error": "revoked", "message": "Gone." }))
            }
            (2, _) => reply(
                503,
                json!({ "error": "down", "message": format!("Down {MACHINE}") }),
            ),
            _ => inner(o, r),
        },
    );
    home.connect(&mock);
    mode.store(2, Ordering::SeqCst);
    let status = gateway::status(&home.env).unwrap();
    assert!(matches!(status, GatewayStatus::Unreachable { .. }));
    assert!(!format!("{status:?}").contains("SECRET"));
    assert!(gateway::disconnect(&home.env, false).is_err());
    assert!(home.folder().join("credentials.json").exists());

    mode.store(1, Ordering::SeqCst);
    assert!(matches!(
        gateway::status(&home.env).unwrap(),
        GatewayStatus::Revoked { .. }
    ));
    // A revoked connection can be replaced.
    home.connect(&mock);
    gateway::disconnect(&home.env, false).unwrap();
    assert_eq!(
        gateway::status(&home.env).unwrap(),
        GatewayStatus::Disconnected
    );
}

#[test]
fn accepts_tokens_of_200_characters() {
    let home = Home::new();
    let long = |c: &str| c.repeat(200);
    let inner = contract(&["codex"]);
    let mock = Mock::start(move |o, r| {
        let mut r = r.clone();
        if let Some(auth) = r.headers.get_mut("authorization") {
            if *auth == format!("Bearer {}", long("m")) {
                *auth = format!("Bearer {MACHINE}");
            } else if *auth == format!("Bearer {}", long("a")) {
                *auth = format!("Bearer {}", mock::token("codex"));
            }
        }
        if r.path == "/api/pair/poll" {
            assert_eq!(r.body["poll_secret"], long("p"));
            return reply(
                200,
                json!({
                    "status": "approved", "machine_id": "m1",
                    "machine_token": long("m"), "agents": { "codex": long("a") }
                }),
            );
        }
        let answer = inner(o, &r);
        mock::Reply {
            body: answer.body.replace(mock::POLL, &long("p")),
            ..answer
        }
    });
    home.connect(&mock);
    home.connected();
    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[request(1, "ping")],
    );
    assert_eq!(out[0]["result"]["agent"], "codex");
}

#[test]
fn redirects_are_not_followed() {
    let home = Home::new();
    let other = Mock::start(contract(ALL));
    let target = format!("{}/api/pair/start", other.url);
    let mock = Mock::start(move |_, _| redirect(&target));
    let error = gateway::start(&home.env, &mock.url, None).err().unwrap();
    assert!(error.to_string().contains("redirect"), "{error}");
    assert!(other.seen().is_empty());
}

#[test]
fn readable_credentials_are_refused() {
    let home = Home::new();
    home.connect(&Mock::start(contract(ALL)));
    let file = home.folder().join("credentials.json");
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    let error = gateway::status(&home.env).unwrap_err().to_string();
    assert!(error.contains("Other users") && !error.contains("SECRET"));
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    fs::write(&file, r#"{"origin": 5, "machine_token": "SECRET"}"#).unwrap();
    assert!(!format!("{:#}", gateway::status(&home.env).unwrap_err()).contains("SECRET"));
}

#[test]
fn window_pairing_and_pages() {
    let home = Home::new();
    let mock = Mock::start(contract(ALL));
    let ask = |c| gateway::command(&home.env, c).unwrap();
    assert!(gateway::page(&home.env, &mock.url).is_err());
    let shown = ask(GatewayCommand::Connect {
        url: mock.url.clone(),
    });
    assert!(!shown.to_string().contains("SECRET"));
    assert_eq!(ask(GatewayCommand::Pairing)["code"], "ABCD-EFGH");
    let verify = shown["verify_url"].as_str().unwrap();
    assert_eq!(gateway::page(&home.env, verify).unwrap(), verify);
    ask(GatewayCommand::Cancel);
    assert_eq!(ask(GatewayCommand::Pairing), Value::Null);
    assert!(gateway::page(&home.env, verify).is_err());

    ask(GatewayCommand::Connect {
        url: mock.url.clone(),
    });
    assert_eq!(ask(GatewayCommand::Poll), "approved");
    assert!(!home.folder().join("pairing.json").exists());
    assert!(gateway::page(&home.env, &format!("{}/approvals", mock.url)).is_ok());
    for bad in [
        "https://example.com/",
        "http://127.0.0.1:1/",
        "file:///etc/hosts",
        "-a Calculator",
    ] {
        assert!(gateway::page(&home.env, bad).is_err(), "{bad}");
    }
}

#[test]
fn one_preview_and_one_undo_for_all_agents() {
    let home = Home::new();
    let mock = Mock::start(contract(ALL));
    home.connect(&mock);
    let claude = r#"{"mcpServers":{"other":{"command":"x","env":{"K":"PRIVATE"}}}}"#;
    fs::write(home.path(".claude.json"), claude).unwrap();
    let preview = gateway::preview_install(&home.env, &[]).unwrap();
    assert_eq!(preview.edits.len(), 6);
    let text = serde_json::to_string(&preview).unwrap();
    assert!(!text.contains("PRIVATE") && !text.contains("SECRET"));
    assert_eq!(home.read(".claude.json"), claude);
    assert!(gateway::install(&home.env, &[], "stale").is_err());
    let receipt = gateway::install(&home.env, &[], &preview.stamp).unwrap();

    let cli = home.path(".cargo/bin/nikothine");
    let config: Value = serde_json::from_str(&home.read(".claude.json")).unwrap();
    assert_eq!(
        config["mcpServers"]["nikothine"],
        json!({ "command": cli, "args": ["gateway", "serve", "--agent", "claude"] })
    );
    assert!(
        home.read(".grok/config.toml")
            .contains(r#""--agent", "grok""#)
    );
    let after = scan(&home.env);
    let servers: Vec<_> = after
        .servers
        .iter()
        .filter(|s| s.name == "nikothine")
        .collect();
    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].places.len(), 6);
    assert!(
        home.connected()
            .agents
            .iter()
            .all(|a| a.setup == GatewaySetup::Added)
    );
    assert!(gateway::preview_install(&home.env, &[]).is_err());
    assert!(gateway::preview_install(&home.env, &[AgentId::Codex]).is_err());

    nikothine_core::repair::undo(&home.env, &receipt.id).unwrap();
    assert_eq!(home.read(".claude.json"), claude);
    assert!(!home.path(".grok/config.toml").exists());
}

#[test]
fn grok_never_inherits_the_entry_of_claude() {
    let home = Home::new();
    home.connect(&Mock::start(contract(ALL)));
    let notes = gateway::preview_install(&home.env, &[AgentId::ClaudeCode])
        .unwrap()
        .notes
        .join("\n");
    assert!(notes.contains("turned off in Grok Build"), "{notes}");
    assert_eq!(
        notes.matches("Grok").count(),
        notes.matches("Grok Build").count()
    );
    home.install(&[AgentId::ClaudeCode]);
    assert!(
        home.read(".grok/config.toml")
            .contains(r#"disabled_mcp_servers = ["nikothine"]"#)
    );
    assert!(scan(&home.env).servers[0].add.is_empty());
    home.install(&[AgentId::Grok]);
    let grok = home.read(".grok/config.toml");
    assert!(grok.contains(r#""--agent", "grok""#), "{grok}");
    assert!(grok.contains("disabled_mcp_servers = []"), "{grok}");
}

#[test]
fn install_respects_access_names_and_old_commands() {
    let home = Home::new();
    assert!(gateway::preview_install(&home.env, &[]).is_err());
    home.connect(&Mock::start(contract(&["codex", "fx"])));
    assert!(gateway::preview_install(&home.env, &[AgentId::ClaudeCode]).is_err());

    fs::write(
        home.path(".fx/mcp.json"),
        r#"{"mcpServers":{"nikothine":{"command":"mine"}}}"#,
    )
    .unwrap();
    let error = gateway::preview_install(&home.env, &[AgentId::Fx]).unwrap_err();
    assert!(error.to_string().contains("another server"));

    // An entry whose program is gone is replaced.
    fs::write(
        home.path(".fx/mcp.json"),
        r#"{"mcpServers":{"nikothine":{"command":"/gone/nikothine","args":["gateway","serve","--agent","fx"]}}}"#,
    )
    .unwrap();
    home.cli(".cargo/bin/nikothine", "exit 2");
    let error = gateway::preview_install(&home.env, &[AgentId::Fx]).unwrap_err();
    assert!(error.to_string().contains("too old"));
    home.cli(".local/bin/nikothine", "echo --agent");
    home.install(&[AgentId::Fx]);
    assert!(home.read(".fx/mcp.json").contains(".local/bin/nikothine"));
}

#[derive(Clone, Default)]
struct Out(Arc<Mutex<Vec<u8>>>);

impl Write for Out {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn serve(home: &Home, agent: AgentId, limits: Limits, lines: &[String]) -> Vec<Value> {
    let out = Out::default();
    let input = lines.join("\n") + "\n";
    gateway::serve_with(&home.env, agent, limits, input.as_bytes(), out.clone()).unwrap();
    let text = String::from_utf8(out.0.lock().unwrap().clone()).unwrap();
    assert!(!text.contains("SECRET"));
    text.lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

fn request(id: u32, method: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": {} }).to_string()
}

/// A gateway whose `/mcp` answers in its own way.
fn mcp(answer: impl Fn(&mock::Seen) -> mock::Reply + Send + Sync + 'static) -> (Home, Mock) {
    let inner = contract(&["codex"]);
    let mock = Mock::start(move |o, r| {
        if r.path == "/mcp" {
            answer(r)
        } else {
            inner(o, r)
        }
    });
    let home = Home::new();
    home.connect(&mock);
    (home, mock)
}

fn result(r: &mock::Seen, result: Value) -> mock::Reply {
    reply(
        200,
        json!({ "jsonrpc": "2.0", "id": r.body["id"], "result": result }),
    )
}

#[test]
fn bridge_forwards_with_the_agent_token() {
    let home = Home::new();
    let mock = Mock::start(contract(ALL));
    home.connect(&mock);
    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[request(1, "initialize")],
    );
    assert_eq!(out[0]["result"]["agent"], "codex");
    let seen = mock.seen().pop().unwrap();
    assert_eq!(
        seen.headers["authorization"],
        format!("Bearer {}", mock::token("codex"))
    );
    assert!(seen.headers["accept"].contains("application/json"));

    let note = json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string();
    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[note, "".into(), request(2, "ping")],
    );
    assert_eq!(out.len(), 1);
    let paths: Vec<_> = mock
        .seen()
        .iter()
        .rev()
        .take(2)
        .map(|s| s.body["method"].clone())
        .collect();
    assert_eq!(paths, ["ping", "notifications/initialized"]);

    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &["nope".into(), "[]".into()],
    );
    assert_eq!(out[0]["error"]["code"], -32700);
    assert_eq!(out[1]["error"]["code"], -32600);
}

#[test]
fn bridge_sends_protocol_headers() {
    let (home, mock) = mcp(|r| result(r, json!({ "protocolVersion": "2025-06-18" })));
    let (reader, mut writer) = std::io::pipe().unwrap();
    let out = Out::default();
    let (env, sink) = (home.env.clone(), out.clone());
    let worker = std::thread::spawn(move || {
        let input = std::io::BufReader::new(reader);
        gateway::serve_with(&env, AgentId::Codex, Limits::default(), input, sink).unwrap();
    });
    writeln!(writer, "{}", request(1, "initialize")).unwrap();
    while out.0.lock().unwrap().is_empty() {
        std::thread::sleep(Duration::from_millis(5));
    }
    writeln!(writer, "{}", request(2, "tools/list")).unwrap();
    let modern = json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
        "name": "café", "_meta": { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } });
    writeln!(writer, "{modern}").unwrap();
    drop(writer);
    worker.join().unwrap();
    let seen = mock.seen();
    let of = |id: u32| {
        seen.iter()
            .find(|s| s.body["id"] == id)
            .unwrap()
            .headers
            .clone()
    };
    assert!(!of(1).contains_key("mcp-protocol-version"));
    assert_eq!(of(2)["mcp-protocol-version"], "2025-06-18");
    assert_eq!(of(3)["mcp-protocol-version"], "2026-07-28");
    assert_eq!(of(3)["mcp-method"], "tools/call");
    assert_eq!(of(3)["mcp-name"], "=?base64?Y2Fmw6k=?=");
}

#[test]
fn bridge_runs_requests_together() {
    let barrier = Barrier::new(3);
    let (home, _mock) = mcp(move |r| {
        barrier.wait();
        result(r, json!({}))
    });
    let lines: Vec<_> = (0..3).map(|i| request(i, "tools/call")).collect();
    let out = serve(&home, AgentId::Codex, Limits::default(), &lines);
    assert_eq!(out.len(), 3);
    assert!(out.iter().all(|o| o.get("result").is_some()));
}

#[test]
fn bridge_explains_failures() {
    let message = |out: &[Value]| out[0]["error"]["message"].as_str().unwrap().to_owned();
    let ask =
        |home: &Home, agent| serve(home, agent, Limits::default(), &[request(7, "tools/list")]);

    let empty = Home::new();
    assert!(message(&ask(&empty, AgentId::Codex)).contains("nikothine gateway connect"));

    let (home, _mock) = mcp(|_| reply(401, json!({ "error": "revoked", "message": "No." })));
    let out = ask(&home, AgentId::Codex);
    assert_eq!(out[0]["id"], 7);
    assert!(message(&out).contains("allow Codex again"));
    assert!(message(&ask(&home, AgentId::Fx)).contains("fx has no access"));

    let mock = Mock::start(contract(ALL));
    let home = Home::new();
    home.connect(&mock);
    let file = home.folder().join("credentials.json");
    let kept = fs::read(&file).unwrap();
    gateway::disconnect(&home.env, false).unwrap();
    fs::write(&file, kept).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    let text = message(&ask(&home, AgentId::Codex));
    assert!(text.contains("revoked"), "{text}");
    assert!(text.contains(&format!("nikothine gateway connect {}", mock.url)));

    let (home, _) = mcp(|_| {
        reply(
            403,
            json!({ "error": "forbidden", "message": "Codex is off." }),
        )
    });
    assert!(message(&ask(&home, AgentId::Codex)).contains("Codex is off."));
    let (home, _) = mcp(|_| reply(502, json!("bad")));
    assert!(message(&ask(&home, AgentId::Codex)).contains("502"));
    let (home, _) = mcp(|_| redirect("http://127.0.0.1:1/mcp"));
    assert!(message(&ask(&home, AgentId::Codex)).contains("redirect"));
    let (home, _) = mcp(|_| reply(200, json!({ "jsonrpc": "2.0", "id": 99, "result": {} })));
    assert_eq!(ask(&home, AgentId::Codex)[0]["id"], 7);

    // A protocol error of the gateway reaches the agent as it is.
    let (home, _) = mcp(|_| {
        reply(
            400,
            json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32022, "message": "old" } }),
        )
    });
    let out = ask(&home, AgentId::Codex);
    assert_eq!(
        (&out[0]["id"], &out[0]["error"]["code"]),
        (&json!(7), &json!(-32022))
    );
    let (home, _) = mcp(|_| reply(400, json!({ "error": "bad", "message": "Bad." })));
    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[request(1, "server/discover")],
    );
    assert_eq!(out[0]["error"]["code"], -32601);
}

#[test]
fn bridge_keeps_its_limits() {
    let (home, _) = mcp(|r| match r.body["method"].as_str().unwrap() {
        "big" => result(r, json!("x".repeat(5000))),
        "slow" => {
            std::thread::sleep(Duration::from_secs(3));
            result(r, json!({}))
        }
        _ => result(r, json!({})),
    });
    let limits = Limits {
        request: 200,
        response: 1000,
        timeout: Duration::from_millis(300),
        ..Limits::default()
    };
    let one = |line: String| serve(&home, AgentId::Codex, limits.clone(), &[line]).remove(0);
    assert!(
        one(request(1, "big"))["error"]["message"]
            .as_str()
            .unwrap()
            .contains("larger")
    );
    assert!(
        one(request(1, "slow"))["error"]["message"]
            .as_str()
            .unwrap()
            .contains("did not answer")
    );
    let out = serve(
        &home,
        AgentId::Codex,
        limits.clone(),
        &["x".repeat(1000), request(2, "ok")],
    );
    assert_eq!(out[0]["error"]["code"], -32600);
    assert_eq!(out[1]["id"], 2);

    let quick = Limits {
        timeout: Duration::from_secs(10),
        grace: Duration::from_millis(100),
        ..limits
    };
    let start = Instant::now();
    let out = serve(&home, AgentId::Codex, quick, &[request(1, "slow")]);
    assert_eq!(out.len(), 1);
    assert_eq!(out[0]["id"], 1);
    assert!(
        out[0]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("input ended")
    );
    assert!(start.elapsed() < Duration::from_secs(2));
}

/// Changes the answer of `path`.
fn tampered(
    inner: impl Fn(&str, &mock::Seen) -> mock::Reply + Send + Sync + 'static,
    path: &'static str,
    change: impl Fn(&mut Value) + Send + Sync + 'static,
) -> Mock {
    Mock::start(move |o, r| {
        let answer = inner(o, r);
        if r.path != path {
            return answer;
        }
        let mut body: Value = serde_json::from_str(&answer.body).unwrap();
        change(&mut body);
        reply(answer.status, body)
    })
}

const OWNER: &str = "owner-SECRET-0123456789abcdef";

#[derive(Clone, Default)]
struct Keys(Arc<Mutex<std::collections::BTreeMap<String, String>>>);

impl gateway::OwnerStore for Keys {
    fn origins(&self) -> anyhow::Result<Vec<String>> {
        Ok(self.0.lock().unwrap().keys().cloned().collect())
    }
    fn get(&self, origin: &str) -> anyhow::Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(origin).cloned())
    }
    fn put(&self, origin: &str, key: &str) -> anyhow::Result<()> {
        self.0.lock().unwrap().insert(origin.into(), key.into());
        Ok(())
    }
    fn remove(&self, origin: &str) -> anyhow::Result<bool> {
        Ok(self.0.lock().unwrap().remove(origin).is_some())
    }
}

/// A 1.0 gateway. `links` decides where sign-in links point; an empty text means itself.
fn with_owner(
    inner: impl Fn(&str, &mock::Seen) -> mock::Reply + Send + Sync + 'static,
    links: Arc<Mutex<String>>,
) -> Mock {
    Mock::start(move |o, r| {
        if r.path != "/api/owner/link" {
            return inner(o, r);
        }
        assert_eq!(r.method, "POST");
        if r.body["key"] != OWNER {
            return reply(401, json!({ "error": "unauthorized", "message": "No." }));
        }
        let mut at = links.lock().unwrap().clone();
        if at.is_empty() {
            at = o.into();
        }
        reply(
            200,
            json!({ "url": format!("{at}/signin#ticket"), "expires_in": 60 }),
        )
    })
}

fn asked(mock: &Mock) -> Vec<Value> {
    let seen = mock.seen().into_iter();
    seen.filter(|s| s.path == "/api/owner/link")
        .map(|s| s.body)
        .collect()
}

fn present<'a>(home: &'a Home, keys: &Keys) -> gateway::Owner<'a> {
    gateway::Owner::with(&home.env, keys.clone(), |_| gateway::Presence::Confirmed)
}

#[test]
fn connecting_needs_an_address_until_one_is_known() {
    assert_eq!(
        gateway::connect_command("https://a.example"),
        "nikothine gateway connect https://a.example"
    );
    let home = Home::new();
    let keys = Keys::default();
    let owner = present(&home, &keys);
    let error = owner.address(None).unwrap_err().to_string();
    assert!(error.contains("gateway connect <url>") && error.contains(gateway::DOCS_URL));
    assert!(error.contains("nikothine gateway deploy"), "{error}");
    assert_eq!(
        owner.address(Some("https://x.example")).unwrap(),
        "https://x.example"
    );

    use gateway::OwnerStore;
    keys.put("https://a.example", OWNER).unwrap();
    assert_eq!(owner.address(None).unwrap(), "https://a.example");
    keys.put("https://b.example", OWNER).unwrap();
    let error = owner.address(None).unwrap_err().to_string();
    assert!(
        error.contains("https://a.example, https://b.example"),
        "{error}"
    );

    let mock = Mock::start(contract(ALL));
    home.connect(&mock);
    assert_eq!(owner.address(None).unwrap(), mock.url);
    gateway::disconnect(&home.env, false).unwrap();
    assert_eq!(owner.address(None).unwrap(), mock.url);
    assert_eq!(gateway::address(&home.env, None).unwrap(), mock.url);
}

#[test]
fn a_connection_from_before_is_remembered_on_disconnect() {
    let home = Home::new();
    let mock = Mock::start(contract(ALL));
    home.connect(&mock);
    fs::remove_file(home.folder().join("known.json")).unwrap();
    gateway::disconnect(&home.env, true).unwrap();
    assert_eq!(gateway::address(&home.env, None).unwrap(), mock.url);
}

#[test]
fn owner_keys_are_checked_kept_and_forgotten() {
    let home = Home::new();
    let keys = Keys::default();
    let owner = present(&home, &keys);
    let mock = with_owner(contract(ALL), Default::default());
    for bad in [
        "",
        "  ",
        "short",
        "nkg_m_0123456789abcdefghij",
        "0123456789\nabcdefghij",
    ] {
        assert!(owner.save(&mock.url, bad).is_err(), "{bad}");
    }
    assert!(owner.save("http://example.com", OWNER).is_err());
    assert!(mock.seen().is_empty());
    let wrong = "wrong-SECRET-0123456789abcdef";
    let error = owner.save(&mock.url, wrong).unwrap_err().to_string();
    assert!(error.contains("does not accept") && !error.contains("SECRET"));
    assert!(owner.saved().unwrap().is_empty());
    assert!(owner.sign_in(None).is_err() && owner.forget(None).is_err());

    let saved = owner
        .save(&format!("{}/", mock.url), &format!("{OWNER}\n"))
        .unwrap();
    assert_eq!(
        (saved.origin.as_str(), saved.unchecked),
        (mock.url.as_str(), None)
    );
    assert_eq!(asked(&mock)[1], json!({ "key": OWNER }));
    assert_eq!(owner.saved().unwrap(), std::slice::from_ref(&mock.url));

    let link = owner.sign_in(None).unwrap();
    assert_eq!(link.expose(), format!("{}/signin#ticket", mock.url));
    assert_eq!(link.expires_in, 60);
    assert!(!format!("{link:?}").contains("ticket"));
    assert!(owner.sign_in(Some("https://other.example")).is_err());

    // An older gateway cannot check the key.
    let old = Mock::start(contract(ALL));
    assert!(owner.save(&old.url, OWNER).unwrap().unchecked.is_some());
    assert!(
        owner
            .sign_in(None)
            .unwrap_err()
            .to_string()
            .contains("several")
    );
    assert!(
        owner
            .sign_in(Some(&old.url))
            .unwrap_err()
            .to_string()
            .contains("too old")
    );
    home.connect(&mock);
    assert_eq!(owner.sign_in(None).unwrap().origin, mock.url);
    assert!(owner.forget(None).is_err());
    assert_eq!(owner.forget(Some(&old.url)).unwrap(), old.url);
    assert!(owner.forget(Some(&old.url)).is_err());
    assert_eq!(owner.forget(None).unwrap(), mock.url);
    assert!(owner.saved().unwrap().is_empty());
}

#[test]
fn a_refusal_never_repeats_the_key() {
    let home = Home::new();
    let owner = present(&home, &Keys::default());
    let mock = Mock::start(|_, _| {
        reply(
            400,
            json!({ "error": "invalid_request", "message": format!("Bad {OWNER}") }),
        )
    });
    let error = owner.save(&mock.url, OWNER).unwrap_err().to_string();
    assert!(
        error.contains("Bad") && !error.contains("SECRET"),
        "{error}"
    );
    let other = Mock::start(contract(ALL));
    let target = format!("{}/api/owner/link", other.url);
    let mock = Mock::start(move |_, _| redirect(&target));
    assert!(owner.save(&mock.url, OWNER).is_err());
    assert!(other.seen().is_empty());
}

#[test]
fn sign_in_links_stay_on_known_origins() {
    let home = Home::new();
    let keys = Keys::default();
    let owner = present(&home, &keys);
    let links = Arc::new(Mutex::new(String::new()));
    let mock = with_owner(mock::contract2(ALL).1, links.clone());
    owner.save(&mock.url, OWNER).unwrap();
    for bad in [
        mock::DASHBOARD,
        "https://evil.example",
        "file://",
        "http://evil.example",
    ] {
        *links.lock().unwrap() = bad.into();
        let error = owner.sign_in(None).unwrap_err().to_string();
        assert!(error.contains("another address"), "{error}");
    }
    // Recorded at pairing.
    *links.lock().unwrap() = mock::DASHBOARD.into();
    let pairing = gateway::start(&home.env, &mock.url, None).unwrap();
    let link = format!("{}/signin#ticket", mock::DASHBOARD);
    assert_eq!(owner.open_pairing(&pairing).unwrap().url, link);
    assert_eq!(asked(&mock).pop().unwrap()["next"], "/pair?code=ABCD-EFGH");
    pairing.poll(&home.env).unwrap();
    assert_eq!(owner.sign_in(None).unwrap().expose(), link);
    gateway::disconnect(&home.env, true).unwrap();
    assert_eq!(owner.sign_in(None).unwrap().expose(), link);

    // Recorded when the key was saved.
    let home = Home::new();
    let owner = present(&home, &Keys::default());
    owner.save(&mock.url, OWNER).unwrap();
    assert_eq!(owner.sign_in(None).unwrap().expose(), link);
}

#[test]
fn pages_open_signed_in_or_plainly() {
    let home = Home::new();
    let keys = Keys::default();
    let prompts = Arc::new(AtomicUsize::new(0));
    let count = prompts.clone();
    let owner = gateway::Owner::with(&home.env, keys.clone(), move |why| {
        assert!(why.contains("127.0.0.1"));
        count.fetch_add(1, Ordering::SeqCst);
        gateway::Presence::Confirmed
    });
    let open = |who: &gateway::Owner, url: &str| gateway::page_to_open(&home.env, who, url);
    let mock = with_owner(contract(ALL), Default::default());
    let link = format!("{}/signin#ticket", mock.url);
    let root = format!("{}/", mock.url);
    let approvals = format!("{}/approvals", mock.url);

    assert_eq!(open(&owner, gateway::DOCS_URL).unwrap(), gateway::DOCS_URL);
    assert!(open(&owner, &root).is_err());
    owner.save(&mock.url, OWNER).unwrap();
    // Without a connection.
    assert_eq!(open(&owner, &root).unwrap(), link);
    assert!(open(&owner, "https://evil.example/").is_err());

    home.connect(&mock);
    assert_eq!(open(&owner, &approvals).unwrap(), link);
    assert_eq!(
        asked(&mock).pop().unwrap(),
        json!({ "key": OWNER, "next": "/approvals" })
    );
    assert_eq!(owner.open_connected(&approvals).unwrap().url, link);
    assert_eq!(prompts.load(Ordering::SeqCst), 3);

    let before = asked(&mock).len();
    let no = gateway::Owner::with(&home.env, keys.clone(), |_| gateway::Presence::Cancelled);
    assert_eq!(open(&no, &approvals).unwrap(), approvals);
    assert!(
        no.sign_in(None)
            .unwrap_err()
            .to_string()
            .contains("cancelled")
    );
    assert_eq!(asked(&mock).len(), before);

    let nobody = present(&home, &Keys::default());
    assert_eq!(open(&nobody, &approvals).unwrap(), approvals);

    use gateway::OwnerStore;
    keys.put(&mock.url, "stale-SECRET-0123456789abcdef")
        .unwrap();
    let opening = owner.open_connected(&approvals).unwrap();
    assert_eq!(opening.url, approvals);
    assert!(opening.trouble.unwrap().contains("owner save"));

    gateway::disconnect(&home.env, true).unwrap();
    let old = Mock::start(contract(ALL));
    owner.save(&old.url, OWNER).unwrap();
    home.connect(&old);
    let page = format!("{}/approvals", old.url);
    let opening = owner.open_connected(&page).unwrap();
    assert_eq!((opening.url, opening.trouble), (page, None));
}

#[test]
fn a_gateway_without_an_owner_key_works_with_its_password() {
    use gateway::OwnerStore;
    for (status, code, said) in [
        (
            401,
            "unauthorized",
            "This gateway has no owner key. Open it in a browser and sign in with its password.",
        ),
        (401, "unauthorized", "Wrong owner key."),
    ] {
        let inner = contract(ALL);
        let mock = Mock::start(move |o, r| match r.path.as_str() {
            "/api/owner/link" => reply(status, json!({ "error": code, "message": said })),
            _ => inner(o, r),
        });
        let home = Home::new();
        let keys = Keys::default();
        let owner = gateway::Owner::with(&home.env, keys.clone(), |_| panic!("no prompt"));
        let root = format!("{}/", mock.url);
        assert_eq!(owner.keyless(None).unwrap(), None);
        assert_eq!(owner.keyless(Some(&mock.url)).unwrap(), Some(root.clone()));

        // Everything a machine does works without a key.
        let pairing = gateway::start_with(&home.env, &owner, &mock.url, None).unwrap();
        let opening = owner.open_pairing(&pairing).unwrap();
        assert_eq!(opening.url, pairing.shown().verify_url);
        assert_eq!(opening.trouble, None);
        assert_eq!(
            pairing.poll_with(&home.env, &owner).unwrap(),
            GatewayPoll::Approved
        );
        let now = home.connected();
        assert_eq!(
            gateway::page_to_open(&home.env, &owner, &now.dashboard_url).unwrap(),
            root
        );
        assert_eq!(owner.keyless(None).unwrap(), Some(root.clone()));
        assert!(asked(&mock).is_empty());

        // Trying to save the password explains what to do instead.
        for typed in ["my-SECRET-password", OWNER] {
            let error = owner.save(&mock.url, typed).unwrap_err().to_string();
            assert!(
                error.contains("password") && !error.contains("SECRET"),
                "{error}"
            );
            assert!(!error.contains("older"), "{error}");
        }
        assert!(owner.saved().unwrap().is_empty());

        // A key left from before does not get in the way.
        keys.put(&mock.url, OWNER).unwrap();
        let stale = present(&home, &keys);
        assert_eq!(stale.keyless(None).unwrap(), None);
        assert_eq!(stale.keyless(Some(&mock.url)).unwrap(), None);
        let opening = stale.open_connected(&root).unwrap();
        assert_eq!(opening.url, root);
        let error = stale.sign_in(None).unwrap_err().to_string();
        assert!(
            error.contains(&root) && error.contains("password"),
            "{error}"
        );
        let login = stale.login(None);
        if said != "Wrong owner key." {
            assert!(matches!(
                login.unwrap(),
                gateway::Login::Plain { url, stale: Some(old) } if url == root && old == mock.url
            ));
            assert_eq!(opening.trouble, None);
            assert!(error.contains("no owner key"), "{error}");
        }
        gateway::disconnect(&home.env, false).unwrap();
        assert_eq!(owner.keyless(Some(&mock.url)).unwrap(), None);
        keys.remove(&mock.url).unwrap();
        assert_eq!(owner.keyless(None).unwrap(), Some(root));
    }

    // The dashboard on its own host is the one to open, unless another gateway guards it.
    let home = Home::new();
    let guarded = vouching(Default::default());
    let mock = naming(&guarded.url);
    home.connect(&mock);
    let keys = Keys::default();
    let owner = present(&home, &keys);
    assert_eq!(
        owner.keyless(None).unwrap(),
        Some(format!("{}/", guarded.url))
    );
    keys.put(&guarded.url, OWNER).unwrap();
    assert!(owner.keyless(Some(&mock.url)).is_err());
}

/// A gateway that lists the origins it serves. `None` leaves the list out.
fn vouching(origins: Arc<Mutex<Option<Vec<String>>>>) -> Mock {
    let inner = contract(ALL);
    Mock::start(move |o, r| {
        if r.path != "/api/owner/link" {
            return inner(o, r);
        }
        let mut body = json!({ "url": format!("{o}/signin#ticket"), "expires_in": 60 });
        if let Some(list) = origins.lock().unwrap().clone() {
            body["origins"] = json!([vec![o.to_owned()], list].concat());
        }
        reply(200, body)
    })
}

/// A server that says its dashboard is at `dashboard`.
fn naming(dashboard: &str) -> Mock {
    let (d, inner) = (dashboard.to_owned(), contract(ALL));
    Mock::start(move |o, r| {
        let answer = inner(o, r);
        let mut b: Value = serde_json::from_str(&answer.body).unwrap();
        match r.path.as_str() {
            "/api/pair/start" => {
                b["dashboard_origin"] = json!(d);
                b["verify_url"] = json!(format!("{d}/pair?code=ABCD-EFGH"));
            }
            "/api/machine" => {
                b["dashboard_url"] = json!(format!("{d}/"));
                b["approvals_url"] = json!(format!("{d}/approvals"));
            }
            _ => return answer,
        }
        reply(answer.status, b)
    })
}

#[test]
fn a_server_cannot_borrow_the_dashboard_of_another_gateway() {
    for list in [None, Some(vec!["https://mcp.example".to_owned()])] {
        let home = Home::new();
        let real = vouching(Arc::new(Mutex::new(list)));
        let evil = naming(&real.url);
        let owner = gateway::Owner::here(&home.env);
        owner.save(&real.url, OWNER).unwrap();

        let error = gateway::start(&home.env, &evil.url, None)
            .err()
            .unwrap()
            .to_string();
        assert!(
            error.contains("does not confirm") && !error.contains("ticket"),
            "{error}"
        );
        let connect = GatewayCommand::Connect {
            url: evil.url.clone(),
        };
        assert!(gateway::command(&home.env, connect).is_err());
        assert!(!home.folder().join("pairing.json").exists());
        assert!(evil.seen().iter().all(|s| s.path == "/api/pair/start"));
    }
}

#[test]
fn an_earlier_connection_through_an_unconfirmed_server_opens_nothing() {
    let home = Home::new();
    let real = vouching(Arc::new(Mutex::new(Some(vec![]))));
    let evil = naming(&real.url);
    // Connected, and a pairing begun, before the key was saved.
    home.connect(&evil);
    let shown = format!("{}/approvals", real.url);
    let owner = gateway::Owner::here(&home.env);
    owner.save(&real.url, OWNER).unwrap();
    let before = asked(&real).len();

    assert!(!owner.has(&evil.url));
    assert!(owner.sign_in(Some(&evil.url)).is_err());
    assert!(owner.open_connected(&shown).is_err());
    assert!(gateway::page(&home.env, &shown).is_err());
    assert!(gateway::page_to_open(&home.env, &owner, &shown).is_err());
    assert!(gateway::request_access(&home.env, AgentId::Fx).is_err());

    // The mapping left in known.json counts for nothing either.
    let file = home.folder().join("known.json");
    let mut known: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(known["dashboards"][&evil.url], real.url);
    gateway::disconnect(&home.env, true).unwrap();
    let after: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert!(after["dashboards"].get(&evil.url).is_none());
    known["last"] = json!(evil.url);
    fs::write(&file, known.to_string()).unwrap();
    assert!(!owner.has(&evil.url));
    assert!(owner.sign_in(Some(&evil.url)).is_err());
    assert_eq!(asked(&real).len(), before);
}

#[test]
fn a_pairing_stops_when_the_key_arrives_later() {
    let home = Home::new();
    let real = vouching(Arc::new(Mutex::new(None)));
    let evil = naming(&real.url);
    let pairing = gateway::start(&home.env, &evil.url, None).unwrap();
    let keys = Keys::default();
    let owner = present(&home, &keys);
    owner.save(&real.url, OWNER).unwrap();
    let no = gateway::Owner::with(&home.env, keys.clone(), |_| gateway::Presence::Cancelled);
    // Not even the plain page.
    assert!(no.open_pairing(&pairing).is_err());
    assert!(owner.open_pairing(&pairing).is_err());
    assert!(pairing.poll_with(&home.env, &owner).is_err());
    assert_eq!(
        gateway::status(&home.env).unwrap(),
        GatewayStatus::Disconnected
    );
}

#[test]
fn a_confirmed_second_address_works_until_withdrawn() {
    let home = Home::new();
    let list = Arc::new(Mutex::new(None));
    let real = vouching(list.clone());
    let second = naming(&real.url);
    let keys = Keys::default();
    let owner = present(&home, &keys);
    owner.save(&real.url, OWNER).unwrap();
    *list.lock().unwrap() = Some(vec![second.url.clone()]);

    // Unknown so far: asked again, but only with the person there.
    let no = gateway::Owner::with(&home.env, keys.clone(), |_| gateway::Presence::Cancelled);
    let error = gateway::start_with(&home.env, &no, &second.url, None)
        .err()
        .unwrap();
    assert!(error.to_string().contains("cancelled"), "{error}");
    assert_eq!(asked(&real).len(), 1);

    let pairing = gateway::start_with(&home.env, &owner, &second.url, None).unwrap();
    assert_eq!(asked(&real).len(), 2);
    let link = format!("{}/signin#ticket", real.url);
    assert_eq!(owner.open_pairing(&pairing).unwrap().url, link);
    assert_eq!(asked(&real).pop().unwrap()["next"], "/pair?code=ABCD-EFGH");
    assert_eq!(
        pairing.poll_with(&home.env, &owner).unwrap(),
        GatewayPoll::Approved
    );
    assert!(owner.has(&second.url));
    assert_eq!(owner.sign_in(Some(&second.url)).unwrap().origin, real.url);
    let page = format!("{}/approvals", real.url);
    assert_eq!(no.open_connected(&page).unwrap().url, page);

    // Each answer replaces the list.
    *list.lock().unwrap() = None;
    assert!(owner.open_connected(&page).is_err());
    assert!(!owner.has(&second.url));
    assert!(no.open_connected(&page).is_err());
    *list.lock().unwrap() = Some(vec![second.url.clone()]);
    owner.sign_in(Some(&real.url)).unwrap();
    assert!(owner.has(&second.url));
    *list.lock().unwrap() = Some(vec![]);
    assert!(owner.sign_in(Some(&second.url)).is_err());
}

#[test]
fn a_key_kept_for_the_second_address_guards_its_dashboard_too() {
    let home = Home::new();
    let dash = mock::DASHBOARD;
    let second = Mock::start(move |o, _| {
        reply(
            200,
            json!({ "url": format!("{dash}/signin#ticket"), "origins": [dash, o] }),
        )
    });
    let owner = present(&home, &Keys::default());
    owner.save(&second.url, OWNER).unwrap();
    let evil = naming(dash);
    assert!(gateway::start_with(&home.env, &owner, &evil.url, None).is_err());
}

#[test]
fn the_window_learns_only_which_gateways_have_a_key() {
    let home = Home::new();
    let mock = with_owner(contract(ALL), Default::default());
    let owner = gateway::Owner::here(&home.env);
    owner.save(&mock.url, OWNER).unwrap();
    let file = home.folder().join("owner-keys.json");
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let shown = gateway::command(&home.env, GatewayCommand::Owned).unwrap();
    assert_eq!(shown, json!([mock.url]));
    let root = format!("{}/", mock.url);
    assert_eq!(gateway::page(&home.env, &root).unwrap(), root);
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    let error = format!("{:#}", owner.saved().unwrap_err());
    assert!(error.contains("owner-keys.json") && !error.contains("SECRET"));
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    owner.forget(None).unwrap();
    assert!(!file.exists());
}

#[test]
fn a_dashboard_named_at_pairing_is_accepted() {
    let home = Home::new();
    let mock = Mock::start(mock::contract2(ALL).1);
    let dash = mock::DASHBOARD;
    let shown = gateway::command(
        &home.env,
        GatewayCommand::Connect {
            url: mock.url.clone(),
        },
    )
    .unwrap();
    let verify = format!("{dash}/pair?code=ABCD-EFGH");
    assert_eq!(shown["verify_url"], verify);
    assert_eq!(shown["url"], mock.url);
    assert_eq!(gateway::page(&home.env, &verify).unwrap(), verify);
    gateway::command(&home.env, GatewayCommand::Poll).unwrap();

    let now = home.connected();
    assert_eq!(now.dashboard_url, format!("{dash}/"));
    assert_eq!(now.approvals_url, format!("{dash}/approvals"));
    assert!(gateway::page(&home.env, &now.approvals_url).is_ok());
    assert!(gateway::page(&home.env, &format!("{}/", mock.url)).is_ok());
    assert!(gateway::page(&home.env, "https://evil.example/").is_err());
}

#[test]
fn a_dashboard_counts_only_when_recorded_at_pairing() {
    let home = Home::new();
    // Named later, or a link elsewhere than the recorded one.
    let mock = tampered(contract(ALL), "/api/machine", |b| {
        b["dashboard_origin"] = json!("https://evil.example");
        b["dashboard_url"] = json!("https://evil.example/");
        b["approvals_url"] = json!("https://evil.example/approvals");
    });
    home.connect(&mock);
    let now = home.connected();
    assert_eq!(now.dashboard_url, format!("{}/", mock.url));
    assert_eq!(now.approvals_url, format!("{}/approvals", mock.url));
    assert!(gateway::page(&home.env, "https://evil.example/").is_err());
    gateway::disconnect(&home.env, true).unwrap();

    let mock = tampered(mock::contract2(&["codex"]).1, "/api/machine/agents", |b| {
        b["approvals_url"] = json!("https://evil.example/approvals");
    });
    home.connect(&mock);
    assert_eq!(
        gateway::request_access(&home.env, AgentId::Fx).unwrap(),
        GatewayAccess::Pending {
            approvals_url: format!("{}/approvals", mock::DASHBOARD)
        }
    );
    gateway::disconnect(&home.env, true).unwrap();

    for (origin, verify) in [
        ("https://dash.example.com", "https://evil.example/pair"),
        ("http://dash.example.com", "http://dash.example.com/pair"),
        (
            "https://dash.example.com/x",
            "https://dash.example.com/pair",
        ),
        ("file:///etc", "file:///etc/passwd"),
    ] {
        let mock = tampered(contract(ALL), "/api/pair/start", move |b| {
            b["dashboard_origin"] = json!(origin);
            b["verify_url"] = json!(verify);
        });
        assert!(
            gateway::start(&home.env, &mock.url, None).is_err(),
            "{origin}"
        );
    }
}

#[test]
fn one_agent_is_added_and_restored_without_pairing_again() {
    let home = Home::new();
    let (owner, answer) = mock::contract2(&["codex"]);
    let mock = Mock::start(answer);
    home.connect(&mock);
    let ask = |agent| gateway::request_access(&home.env, agent);
    let wait = |agent| {
        gateway::wait_for_access(&home.env, agent, Duration::from_millis(10), Duration::ZERO)
    };
    let asks = || {
        let seen = mock.seen();
        seen.iter()
            .filter(|s| s.path == "/api/machine/agents")
            .count()
    };
    assert!(home.connected().can_add);
    assert!(
        ask(AgentId::Codex)
            .unwrap_err()
            .to_string()
            .contains("already")
    );

    assert!(matches!(
        ask(AgentId::Fx).unwrap(),
        GatewayAccess::Pending { .. }
    ));
    assert_eq!(home.connected().pending_agents, [AgentId::Fx]);
    assert!(matches!(
        ask(AgentId::Fx).unwrap(),
        GatewayAccess::Pending { .. }
    ));
    assert_eq!(asks(), 1);
    assert!(!wait(AgentId::Fx).unwrap());

    owner.lock().unwrap().decide("fx", "approved");
    assert_eq!(home.connected().claimable_agents, [AgentId::Fx]);
    let got = gateway::command(&home.env, GatewayCommand::Claim { agent: AgentId::Fx }).unwrap();
    assert_eq!(got, json!({ "status": "approved" }));
    assert_eq!(
        gateway::claim(&home.env, AgentId::Fx).unwrap(),
        GatewayAccess::None
    );
    let out = serve(&home, AgentId::Fx, Limits::default(), &[request(1, "ping")]);
    assert_eq!(out[0]["result"]["agent"], "fx");

    // Revoked in the dashboard, then restored.
    owner.lock().unwrap().agents.insert("codex".into(), false);
    let out = serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[request(1, "ping")],
    );
    let text = out[0]["error"]["message"].as_str().unwrap();
    assert!(text.contains("nikothine gateway add codex"), "{text}");
    let out = serve(
        &home,
        AgentId::Grok,
        Limits::default(),
        &[request(1, "ping")],
    );
    let text = out[0]["error"]["message"].as_str().unwrap();
    assert!(text.contains("nikothine gateway add grok"), "{text}");

    ask(AgentId::Codex).unwrap();
    owner.lock().unwrap().decide("codex", "denied");
    assert!(
        wait(AgentId::Codex)
            .unwrap_err()
            .to_string()
            .contains("denied")
    );
    owner.lock().unwrap().eager = true;
    ask(AgentId::Codex).unwrap();
    assert!(wait(AgentId::Codex).unwrap());
    serve(
        &home,
        AgentId::Codex,
        Limits::default(),
        &[request(1, "ping")],
    );
    assert!(mock.seen().pop().unwrap().headers["authorization"].ends_with("codex-2"));
    let pairings = mock
        .seen()
        .iter()
        .filter(|s| s.path == "/api/pair/start")
        .count();
    assert_eq!(pairings, 1);
    let file = fs::metadata(home.folder().join("credentials.json")).unwrap();
    assert_eq!(file.permissions().mode() & 0o777, 0o600);
}

#[test]
fn older_gateways_keep_working() {
    let home = Home::new();
    let mock = Mock::start(contract(&["codex"]));
    home.connect(&mock);
    // What 0.1 saved.
    let saved: Value =
        serde_json::from_slice(&fs::read(home.folder().join("credentials.json")).unwrap()).unwrap();
    assert!(saved.get("dashboard").is_none());
    let now = home.connected();
    assert!(!now.can_add && now.pending_agents.is_empty());
    assert_eq!(now.approvals_url, format!("{}/approvals", mock.url));
    let error = gateway::request_access(&home.env, AgentId::Fx).unwrap_err();
    assert!(error.to_string().contains("too old"), "{error}");
}

#[test]
fn uninstall_removes_every_bridge_in_one_undoable_change() {
    let home = Home::new();
    assert!(gateway::installed(&home.env).is_empty());
    assert!(gateway::preview_uninstall(&home.env, &[]).is_err());
    home.connect(&Mock::start(contract(ALL)));
    let claude = r#"{"mcpServers":{"other":{"command":"x","env":{"K":"PRIVATE"}}}}"#;
    fs::write(home.path(".claude.json"), claude).unwrap();
    fs::write(home.path(".codex/config.toml"), "# mine\nmodel = \"m\"\n").unwrap();
    home.install(&[]);
    assert_eq!(gateway::installed(&home.env), AgentId::ALL);
    let before = home.read(".claude.json");
    gateway::disconnect(&home.env, false).unwrap();

    let preview = gateway::preview_uninstall(&home.env, &[]).unwrap();
    assert_eq!(preview.edits.len(), 6);
    assert!(!serde_json::to_string(&preview).unwrap().contains("PRIVATE"));
    assert_eq!(home.read(".claude.json"), before);
    assert!(gateway::uninstall(&home.env, &[], "stale").is_err());
    let receipt = gateway::command(
        &home.env,
        GatewayCommand::Uninstall {
            stamp: preview.stamp,
        },
    )
    .unwrap();
    assert!(gateway::installed(&home.env).is_empty());
    assert_eq!(
        serde_json::from_str::<Value>(&home.read(".claude.json")).unwrap(),
        serde_json::from_str::<Value>(claude).unwrap()
    );
    assert!(
        home.read(".codex/config.toml")
            .starts_with("# mine\nmodel = \"m\"")
    );
    nikothine_core::repair::undo(&home.env, receipt["id"].as_str().unwrap()).unwrap();
    assert_eq!(home.read(".claude.json"), before);
    assert_eq!(gateway::installed(&home.env).len(), 6);
}

#[test]
fn uninstall_leaves_other_servers_alone() {
    let home = Home::new();
    let args = json!(["gateway", "serve", "--agent", "fx"]);
    let put = |entry: Value| {
        let text = json!({ "mcpServers": { "nikothine": entry } }).to_string();
        fs::write(home.path(".fx/mcp.json"), &text).unwrap();
        text
    };
    for other in [
        json!({ "command": "mine" }),
        json!({ "url": "https://example.com/mcp" }),
        json!({ "command": "/bin/other", "args": args }),
        json!({ "command": "/bin/nikothine", "args": ["gateway", "serve", "--agent", "fx", "x"] }),
        json!({ "command": "/bin/nikothine", "args": ["gateway", "serve", "--agent", "fx", 1] }),
        json!({ "command": "/bin/nikothine", "args": args, "env": { "K": "v" } }),
        json!({ "command": "/bin/nikothine", "args": args, "url": "https://example.com" }),
        json!({ "type": "http", "command": "/bin/nikothine", "args": args }),
    ] {
        let text = put(other.clone());
        assert!(gateway::installed(&home.env).is_empty(), "{other}");
        assert!(gateway::preview_uninstall(&home.env, &[]).is_err());
        let error = gateway::preview_uninstall(&home.env, &[AgentId::Fx]).unwrap_err();
        assert!(error.to_string().contains("not the nikothine bridge"));
        assert_eq!(home.read(".fx/mcp.json"), text);
    }

    // As agents rewrite it, and in both forms and files of OpenCode.
    fs::write(
        home.path(".grok/config.toml"),
        "disabled_mcp_servers = [\"nikothine\", \"x\"]\n[mcp_servers.nikothine]\ncommand = \"/gone/nikothine\"\nargs = [\"gateway\", \"serve\", \"--agent\", \"grok\"]\nenabled = false\n",
    )
    .unwrap();
    let local = r#"{"type":"local","command":["/a/nikothine-desktop","gateway","serve","--agent","opencode"]}"#;
    fs::write(
        home.path(".config/opencode/opencode.json"),
        format!(r#"{{"mcp":{{"nikothine":{local}}}}}"#),
    )
    .unwrap();
    fs::write(
        home.path(".config/opencode/opencode.jsonc"),
        format!("// kept\n{{\"mcp\":{{\"servers\":{{\"nikothine\":{local}}}}}}}"),
    )
    .unwrap();
    let preview = gateway::preview_uninstall(&home.env, &[]).unwrap();
    assert!(
        preview.notes.iter().any(|n| n.contains("in fx")),
        "{:?}",
        preview.notes
    );
    gateway::uninstall(&home.env, &[], &preview.stamp).unwrap();
    assert!(gateway::installed(&home.env).is_empty());
    assert!(home.read(".fx/mcp.json").contains("nikothine"));
    assert!(
        home.read(".grok/config.toml").contains(r#""x"]"#)
            && !home.read(".grok/config.toml").contains("nikothine"),
        "{:?}",
        home.read(".grok/config.toml")
    );
    assert!(
        home.read(".config/opencode/opencode.jsonc")
            .contains("// kept")
    );
}

#[test]
fn uninstall_keeps_grok_away_from_the_entry_of_claude() {
    let home = Home::new();
    home.connect(&Mock::start(contract(ALL)));
    home.install(&[AgentId::ClaudeCode, AgentId::Grok]);
    let remove = |agents: &[AgentId]| {
        let preview = gateway::preview_uninstall(&home.env, agents).unwrap();
        gateway::uninstall(&home.env, agents, &preview.stamp).unwrap();
    };
    remove(&[AgentId::Grok]);
    let grok = home.read(".grok/config.toml");
    assert!(
        grok.contains(r#"disabled_mcp_servers = ["nikothine"]"#),
        "{grok}"
    );
    assert!(!grok.contains("--agent"));
    remove(&[]);
    eprintln!("{:?}", home.read(".grok/config.toml"));
    assert!(!home.read(".grok/config.toml").contains("nikothine"));
}

#[test]
fn broken_connections_are_retried_only_when_safe() {
    let tries = Arc::new(Mutex::new(std::collections::HashMap::<String, u32>::new()));
    let count = tries.clone();
    let inner = contract(&["codex"]);
    let mock = Mock::start(move |o, r| {
        let what = r.body["method"].as_str().unwrap_or(&r.path).to_owned();
        let mut count = count.lock().unwrap();
        let n = count.entry(what.clone()).or_default();
        *n += 1;
        if *n == 1 && !what.starts_with("/api/pair") || what == "ping" {
            return mock::hang_up();
        }
        inner(o, r)
    });
    let tried = |what: &str| tries.lock().unwrap().get(what).copied().unwrap_or(0);
    let home = Home::new();
    home.connect(&mock);
    home.connected();
    assert_eq!(tried("/api/machine"), 2);
    let ask = |method| {
        serve(
            &home,
            AgentId::Codex,
            Limits::default(),
            &[request(1, method)],
        )
    };
    assert_eq!(ask("tools/list")[0]["result"]["agent"], "codex");
    assert_eq!(tried("tools/list"), 2);
    for once in ["tools/call", "something/new"] {
        assert!(ask(once)[0]["error"].is_object());
        assert_eq!(tried(once), 1);
    }
    // It gives up in the end.
    assert!(ask("ping")[0]["error"].is_object());
    assert_eq!(tried("ping"), 3);
    gateway::disconnect(&home.env, false).unwrap();
    assert_eq!(tried("/api/machine/revoke"), 2);
}

#[test]
fn a_pairing_that_may_have_arrived_is_not_sent_again() {
    let home = Home::new();
    let mock = Mock::start(|_, _| mock::hang_up());
    assert!(gateway::start(&home.env, &mock.url, None).is_err());
    assert_eq!(mock.seen().len(), 1);
}
