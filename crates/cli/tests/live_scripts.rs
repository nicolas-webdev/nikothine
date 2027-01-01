//! The safety checks of `scripts/live/`, without a network.
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use serde_json::{Value, json};

const NAME: &str = "nikothine-livetest-0123456789ab";

struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn live() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/live")
}

fn python() -> Option<String> {
    let out = Command::new("python3")
        .args(["-c", "import sys; print(sys.executable)"])
        .output()
        .ok()?;
    let path = String::from_utf8(out.stdout).ok()?.trim().to_owned();
    (out.status.success() && !path.is_empty()).then_some(path)
}

fn exe(path: &Path, body: &str) {
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn feed(mut command: Command, input: &str) -> Output {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let _ = child.stdin.take().unwrap().write_all(input.as_bytes());
    child.wait_with_output().unwrap()
}

#[test]
fn the_github_guard_reaches_only_the_throwaway_repository() {
    let Some(python) = python() else {
        return;
    };
    let dir = std::env::temp_dir().join(format!("nikothine-guard-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("bin")).unwrap();
    fs::create_dir_all(dir.join("home")).unwrap();
    let s = Scratch(fs::canonicalize(dir).unwrap());
    let at = |name: &str| s.0.join(name).display().to_string();
    exe(
        &s.0.join("real-gh"),
        &format!(
            r#"#!/bin/sh
echo "$*" >> '{calls}'
case "$*" in
  "api user") echo '{{"login":"me"}}' ;;
  "api -X POST user/repos --input -") cat > '{made}'; echo '{{"full_name":"me/{NAME}","private":true}}' ;;
  "api repos/me/{NAME}")
    if [ -f '{made}' ]; then echo '{{"full_name":"me/{NAME}","private":true}}'; else echo 'HTTP 404' >&2; exit 1; fi ;;
  *) echo '{{}}' ;;
esac
"#,
            calls = at("calls"),
            made = at("made"),
        ),
    );
    let config = json!({"gh": at("real-gh"), "name": NAME, "login": "me", "log": at("log"),
        "marker": at("marker"), "env": {"PATH": "/usr/bin:/bin"}});
    fs::write(at("config"), config.to_string()).unwrap();
    let guard = live().join("gh_guard.py");
    exe(
        &s.0.join("bin/gh"),
        &format!(
            "#!/bin/sh\nexec '{python}' -I -B '{}' '{}' \"$@\"\n",
            guard.display(),
            at("config")
        ),
    );

    // The real CLI connects through the guard and believes it uses its usual name.
    let mut cli = Command::new(env!("CARGO_BIN_EXE_nikothine"));
    cli.args(["rpc", "cloud_connect"])
        .env("HOME", at("home"))
        .env("PATH", format!("{}:/usr/bin:/bin", at("bin")));
    let out = feed(cli, r#"{"skills":true}"#);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let link: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(link["repo"], "me/nikothine-settings");
    let made: Value = serde_json::from_slice(&fs::read(at("made")).unwrap()).unwrap();
    assert_eq!(made["name"], NAME);
    assert_eq!(made["private"], true);

    let ask = |args: &[&str], body: &str| {
        let mut command = Command::new(at("bin/gh"));
        command.args(args);
        feed(command, body).status.success()
    };
    let repo = "repos/me/nikothine-settings";
    let file = format!("{repo}/contents/nikothine.json");
    let body = r#"{"message":"m","content":"eA=="}"#;
    assert!(ask(&["api", &format!("{file}?ref=abc123")], ""));
    assert!(ask(&["api", "-X", "PUT", &file, "--input", "-"], body));
    let before = fs::read_to_string(at("calls")).unwrap();
    assert!(!before.contains("nikothine-settings"), "{before}");

    let create = ["api", "-X", "POST", "user/repos", "--input", "-"];
    assert!(!ask(
        &create,
        r#"{"name":"nikothine-settings","private":true}"#
    ));
    fs::remove_file(at("marker")).unwrap();
    assert!(!ask(
        &create,
        r#"{"name":"nikothine-settings","private":false}"#
    ));
    assert!(!ask(&create, r#"{"name":"other","private":true}"#));
    for args in [
        vec!["api", "repos/me/other"],
        vec!["api", "repos/you/nikothine-settings"],
        vec!["api", "repos/me/nikothine-settings-2"],
        vec!["api", "repos/me/nikothine-settings/../../me/other"],
        vec!["api", "repos/me/nikothine-settings/contents/other.json"],
        vec!["api", "-X", "DELETE", repo],
        vec!["api", "graphql"],
        vec!["auth", "token"],
        vec!["repo", "delete", "me/nikothine-settings"],
    ] {
        assert!(!ask(&args, ""), "{args:?}");
    }
    assert_eq!(fs::read_to_string(at("calls")).unwrap(), before);
}

#[test]
fn the_ssh_script_knows_the_gates_of_the_app() {
    let Some(python) = python() else {
        return;
    };
    let out = Command::new(python)
        .args(["-B", "-c", "import ssh; ssh.gates_match()"])
        .current_dir(live())
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}
