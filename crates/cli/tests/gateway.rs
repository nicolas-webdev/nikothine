#[path = "../../core/tests/mock/gateway.rs"]
mod mock;

use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};

use serde_json::{Value, json};

fn run(home: &Path, args: &[&str], input: &str) -> (bool, String, String) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_nikothine"))
        .args(args)
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let Output {
        status,
        stdout,
        stderr,
    } = child.wait_with_output().unwrap();
    let (out, err) = (
        String::from_utf8(stdout).unwrap(),
        String::from_utf8(stderr).unwrap(),
    );
    assert!(!out.contains("SECRET") && !err.contains("SECRET"));
    (status.success(), out, err)
}

#[test]
fn connect_install_serve_undo_disconnect() {
    let home = std::env::temp_dir().join(format!("nikothine-gateway-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(home.join(".codex")).unwrap();
    fs::create_dir_all(home.join(".fx")).unwrap();
    let home = home.canonicalize().unwrap();
    let gateway = mock::Mock::start(mock::contract(&["codex", "fx"]));

    let (ok, out, err) = run(
        &home,
        &[
            "gateway",
            "connect",
            &gateway.url,
            "--name",
            "box",
            "--no-open",
        ],
        "",
    );
    assert!(ok, "{err}");
    assert!(
        out.contains("ABCD-EFGH") && out.contains("/pair?code=ABCD-EFGH"),
        "{out}"
    );
    assert_eq!(gateway.seen()[0].body["machine"], "box");

    let (_, out, _) = run(&home, &["gateway", "status"], "");
    assert!(out.contains("Notion: connected, 12 tools"), "{out}");
    let (_, out, _) = run(&home, &["gateway", "status", "--json"], "");
    assert_eq!(
        serde_json::from_str::<Value>(&out).unwrap()["state"],
        "connected"
    );

    let (ok, out, err) = run(&home, &["gateway", "install", "codex", "fx"], "");
    assert!(ok && out.contains("--apply"), "{out}{err}");
    assert!(!home.join(".fx/mcp.json").exists());
    let (ok, out, err) = run(&home, &["gateway", "install", "codex", "fx", "--apply"], "");
    assert!(ok, "{err}");
    let config: Value =
        serde_json::from_slice(&fs::read(home.join(".fx/mcp.json")).unwrap()).unwrap();
    assert_eq!(
        config["mcpServers"]["nikothine"]["command"],
        env!("CARGO_BIN_EXE_nikothine")
    );

    let line = json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize" }).to_string() + "\n";
    let (ok, served, _) = run(&home, &["gateway", "serve", "--agent", "fx"], &line);
    assert!(ok);
    assert_eq!(
        serde_json::from_str::<Value>(&served).unwrap()["result"]["agent"],
        "fx"
    );

    let id = out
        .split("nikothine undo ")
        .nth(1)
        .unwrap()
        .trim_end()
        .trim_end_matches('`');
    assert!(run(&home, &["undo", id], "").0);
    assert!(!home.join(".fx/mcp.json").exists() && !home.join(".codex/config.toml").exists());

    let (ok, out, _) = run(&home, &["rpc", "gateway"], r#"{"op":"status"}"#);
    assert!(ok && out.contains("connected"));
    assert!(run(&home, &["gateway", "disconnect"], "").0);
    assert!(
        run(&home, &["gateway", "status"], "")
            .1
            .contains("Not connected")
    );
    fs::remove_dir_all(&home).unwrap();
}

#[test]
fn add_uninstall_and_the_usual_address() {
    let home = std::env::temp_dir().join(format!("nikothine-gateway2-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(home.join(".codex")).unwrap();
    fs::create_dir_all(home.join(".fx")).unwrap();
    let home = home.canonicalize().unwrap();
    let cli = |args: &[&str]| run(&home, &[&["gateway"], args].concat(), "");

    let (ok, out, _) = cli(&["connect", "--help"]);
    assert!(ok && out.contains("[URL]"), "{out}");
    assert!(!out.contains("[default:"), "{out}");
    let (ok, _, err) = cli(&["connect", "--no-open"]);
    assert!(
        !ok && err.contains("nikothine gateway connect <url>"),
        "{err}"
    );
    assert!(err.contains("https://nicolas-webdev.github.io/nikothine/docs/gateway"));
    assert!(err.contains("nikothine gateway deploy"), "{err}");
    let status = cli(&["status"]).1;
    assert!(status.contains("gateway connect <url>"));
    assert!(status.contains("nikothine gateway deploy"), "{status}");

    let (ok, out, _) = cli(&["deploy", "--help"]);
    assert!(ok && out.contains("--cloud"), "{out}");
    assert!(!cli(&["deploy", "--no-open"]).0);
    let (ok, out, err) = cli(&["deploy"]);
    assert!(ok && err.is_empty(), "{err}");
    let deploy = out
        .lines()
        .find(|l| l.starts_with("https://vercel.com/new/clone?"))
        .unwrap_or_else(|| panic!("{out}"));
    assert!(deploy.contains("&env=GATEWAY_PASSWORD&"), "{deploy}");
    assert!(out.contains("nikothine gateway connect <url>"), "{out}");
    assert!(
        out.contains("Docker")
            && out.contains("https://nicolas-webdev.github.io/nikothine/docs/gateway"),
        "{out}"
    );
    for page in [
        deploy,
        "https://nicolas-webdev.github.io/nikothine/docs/gateway",
    ] {
        let (ok, out, err) = run(&home, &["rpc", "gateway_page"], &json!(page).to_string());
        assert!(ok, "{err}");
        assert_eq!(serde_json::from_str::<Value>(&out).unwrap(), page);
    }
    let other = json!("https://nicolas-webdev.github.io/other").to_string();
    assert!(!run(&home, &["rpc", "gateway_page"], &other).0);

    let (owner, answer) = mock::contract2(&["codex"]);
    let gateway = mock::Mock::start(answer);
    let sloppy = format!("{}/mcp", gateway.url.trim_start_matches("http://"));
    let (ok, out, err) = cli(&["connect", &sloppy, "--no-open"]);
    assert!(
        ok && out.contains("https://dash.example.com/pair"),
        "{out}{err}"
    );
    assert!(out.contains("nikothine gateway add"), "{out}");

    let (ok, out, err) = cli(&["add", "fx", "--no-open", "--no-wait"]);
    assert!(
        ok && out.contains("https://dash.example.com/approvals"),
        "{out}{err}"
    );
    assert!(cli(&["status"]).1.contains("fx: waiting for approval"));
    owner.lock().unwrap().decide("fx", "approved");
    let (_, out, _) = cli(&["status"]);
    assert!(out.contains("fx: Development, 3 tools, not added"), "{out}");

    {
        let mut owner = owner.lock().unwrap();
        owner.agents.insert("codex".into(), false);
        owner.eager = true;
    }
    let (ok, out, err) = cli(&["restore", "codex", "--no-open"]);
    assert!(
        ok && out.contains("nikothine gateway install codex"),
        "{out}{err}"
    );

    assert!(cli(&["install", "codex", "fx", "--apply"]).0);
    let (ok, out, _) = cli(&["disconnect"]);
    assert!(ok && out.contains("nikothine gateway uninstall"), "{out}");
    let config = home.join(".fx/mcp.json");
    let before = fs::read(&config).unwrap();
    let (ok, out, err) = cli(&["uninstall"]);
    assert!(
        ok && out.contains("--apply") && out.contains(".fx/mcp.json"),
        "{out}{err}"
    );
    assert_eq!(fs::read(&config).unwrap(), before);
    let (ok, out, err) = cli(&["uninstall", "--apply"]);
    assert!(ok, "{err}");
    assert!(!fs::read_to_string(&config).unwrap().contains("nikothine"));
    let id = out
        .split("nikothine undo ")
        .nth(1)
        .unwrap()
        .trim_end()
        .trim_end_matches('`');
    assert!(run(&home, &["undo", id], "").0);
    assert_eq!(fs::read(&config).unwrap(), before);
    fs::remove_dir_all(&home).unwrap();
}

#[test]
fn owner_key_and_sign_in() {
    let home = std::env::temp_dir().join(format!("nikothine-gateway3-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(&home).unwrap();
    let home = home.canonicalize().unwrap();
    let cli = |args: &[&str], input: &str| run(&home, &[&["gateway"], args].concat(), input);
    const KEY: &str = "owner-SECRET-0123456789abcdef";
    let inner = mock::contract(&["codex"]);
    let gateway = mock::Mock::start(move |o, r| match r.path.as_str() {
        "/api/owner/link" if r.body["key"] == KEY => mock::reply(
            200,
            json!({ "url": format!("{o}/signin#ticket"), "expires_in": 60 }),
        ),
        "/api/owner/link" => mock::reply(401, json!({ "error": "unauthorized" })),
        _ => inner(o, r),
    });
    let url = gateway.url.as_str();

    let (ok, _, err) = cli(&["login", "--no-open"], "");
    assert!(!ok && err.contains("owner save"), "{err}");
    let (ok, _, err) = cli(&["owner", "save", url], "wrong-SECRET-0123456789abcdef\n");
    assert!(!ok && err.contains("does not accept"), "{err}");
    assert!(!cli(&["owner", "save", url], "").0);
    let (ok, out, err) = cli(&["owner", "save", url], &format!("{KEY}\n"));
    assert!(ok && out.contains("nikothine gateway login"), "{out}{err}");

    let (ok, out, _) = run(&home, &["rpc", "gateway"], r#"{"op":"owned"}"#);
    assert!(ok && out.contains(url));
    let page = format!("{url}/");
    let (ok, out, _) = run(&home, &["rpc", "gateway_page"], &json!(page).to_string());
    assert!(ok && !out.contains("ticket"), "{out}");

    if cfg!(any(debug_assertions, not(target_os = "macos"))) {
        for args in [&["login", "--no-open"][..], &["login", url, "--no-open"]] {
            let (ok, out, err) = cli(args, "");
            assert!(ok, "{err}");
            assert_eq!(out.trim(), format!("{url}/signin#ticket"));
        }
    }
    assert!(cli(&["status"], "").1.contains(url));
    let (ok, _, err) = cli(&["connect", "--no-open"], "");
    assert!(ok, "{err}");
    assert!(cli(&["status"], "").1.contains("nikothine gateway login"));

    let (ok, out, _) = cli(&["owner", "forget"], "");
    assert!(ok && out.contains(url));
    assert!(!cli(&["owner", "forget", url], "").0);
    let (ok, out, err) = cli(&["login", "--no-open"], "");
    assert!(
        ok && out.contains(&page) && out.contains("password"),
        "{out}{err}"
    );
    assert!(cli(&["disconnect"], "").0);
    // Remembered from the earlier connection.
    assert!(cli(&["connect", "--no-open"], "").0);
    fs::remove_dir_all(&home).unwrap();
}
