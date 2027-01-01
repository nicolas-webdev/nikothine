//! Structural checks for the repository. Each assertion names the fix.

use std::fs;
use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(rel: &str) -> String {
    fs::read_to_string(root().join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

fn walk(dir: &Path, visit: &mut impl FnMut(&Path, &str)) {
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            walk(&path, visit);
        } else if path.extension().is_some_and(|e| e == "rs") {
            visit(&path, &fs::read_to_string(&path).unwrap());
        }
    }
}

#[test]
fn cli_shortens_paths_with_env() {
    let cli = read("crates/cli/src/main.rs");
    assert!(
        !cli.contains("fn short("),
        "remove the CLI copy of path shortening and call Env::short"
    );
}

#[test]
fn sha256_hex_lives_in_one_helper() {
    let mut offenders = Vec::new();
    walk(&root().join("crates/core/src"), &mut |path, text| {
        if path.ends_with("hash.rs") {
            return;
        }
        if text.contains("\"{:x}\"") || text.contains("{b:02x}") {
            offenders.push(path.display().to_string());
        }
    });
    assert!(
        offenders.is_empty(),
        "print SHA-256 hex only from crates/core/src/hash.rs: {offenders:?}"
    );
}

#[test]
fn ask_tests_do_not_search_the_host_bin() {
    let ask = read("crates/core/tests/ask.rs");
    assert!(
        !ask.contains("\"/bin\".into()"),
        "ask tests must not put the host /bin on Env bin_dirs"
    );
}

#[test]
fn cloud_fake_gh_decodes_on_linux_and_macos() {
    let cloud = read("crates/core/tests/cloud.rs");
    assert!(
        cloud.contains("base64 -d"),
        "the fake gh must decode with base64 -d, and fall back to base64 -D on macOS"
    );
    assert!(
        cloud.contains("tac "),
        "the fake gh must reverse commits with tac, and fall back to tail -r on macOS"
    );
}

#[test]
fn every_desktop_command_is_allowed() {
    let main = read("apps/desktop/src-tauri/src/main.rs");
    let build = read("apps/desktop/src-tauri/build.rs");
    let allowed = read("apps/desktop/src-tauri/capabilities/main.json");
    let list = main.split("generate_handler![").nth(1).unwrap();
    for line in list.split(']').next().unwrap().split(',') {
        let name = line.trim().rsplit("::").next().unwrap();
        if name.is_empty() {
            continue;
        }
        assert!(
            build.contains(&format!("\"{name}\"")),
            "add {name} to build.rs"
        );
        let permission = format!("\"allow-{}\"", name.replace('_', "-"));
        assert!(
            allowed.contains(&permission),
            "add {permission} to capabilities/main.json"
        );
    }
}
