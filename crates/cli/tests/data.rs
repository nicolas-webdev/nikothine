use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;

fn run(home: &Path, args: &[&str]) -> (bool, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_nikothine"))
        .arg("data")
        .args(args)
        .current_dir(home)
        .env("HOME", home)
        .env("PATH", "/usr/bin:/bin")
        .output()
        .unwrap();
    let text = [out.stdout, out.stderr].concat();
    (out.status.success(), String::from_utf8(text).unwrap())
}

#[test]
fn export_and_import_app_data() {
    let home = std::env::temp_dir().join(format!("nikothine-data-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    fs::create_dir_all(&home).unwrap();
    let stored = home.join(if cfg!(target_os = "macos") {
        "Library/Application Support/nikothine/app-data.json"
    } else {
        ".local/share/nikothine/app-data.json"
    });
    fs::write(
        home.join("in.json"),
        r#"{"format":"nikothine-app-data","version":1,"migrated":true,"entries":{"monitor-enabled":"yes"}}"#,
    )
    .unwrap();

    assert!(!run(&home, &["export"]).0);
    let (ok, text) = run(&home, &["import", "in.json"]);
    assert!(ok && text.contains("Add: monitor-enabled") && text.contains("--apply"));
    assert!(!stored.exists());
    assert!(run(&home, &["import", "in.json", "--apply"]).0);
    assert!(run(&home, &["show"]).1.contains("1 entry"));

    assert!(run(&home, &["export", "-o", "out.json"]).0);
    let mode = fs::metadata(home.join("out.json"))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
    assert!(!run(&home, &["export", "-o", "out.json"]).0);
    let (_, text) = run(&home, &["export"]);
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["entries"]["monitor-enabled"], "yes");

    fs::write(&stored, "cut off").unwrap();
    let (ok, text) = run(&home, &["import", "in.json", "--replace", "--apply"]);
    assert!(!ok && text.contains("damaged"));
    assert_eq!(fs::read_to_string(&stored).unwrap(), "cut off");
    fs::remove_dir_all(&home).unwrap();
}
