use std::fs;
use std::path::PathBuf;
use std::process::Command;

struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("nikothine-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Home(dir.canonicalize().unwrap())
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn skill(&self, dir: &str, name: &str) {
        let text = format!("---\nname: {name}\ndescription: Does it.\n---\nText.\n");
        self.write(&format!("{dir}/{name}/SKILL.md"), &text);
    }

    fn run(&self, args: &[&str]) -> (bool, String, String) {
        let out = Command::new(env!("CARGO_BIN_EXE_nikothine"))
            .args(args)
            .env("HOME", &self.0)
            .env("PATH", "/usr/bin:/bin")
            .output()
            .unwrap();
        let text = |b| String::from_utf8(b).unwrap();
        (out.status.success(), text(out.stdout), text(out.stderr))
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn fix_json_respects_the_named_repair() {
    let home = Home::new("fix");
    home.skill(".claude/skills/.trash/1", "gone");
    home.write(".grok/config.toml", "");
    let link = home.0.join(".gemini/config/skills/old");
    fs::create_dir_all(link.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink("../../../.agents/skills/old", &link).unwrap();
    let list = |args: &[&str]| -> Vec<serde_json::Value> {
        serde_json::from_str(&home.run(args).1).unwrap()
    };
    assert!(list(&["fix", "--json"]).len() > 1);
    let one = list(&["fix", "trash", "--json"]);
    assert_eq!(one.len(), 1);
    assert_eq!(one[0]["id"], "trash");
    let (ok, _, err) = home.run(&["fix", "nothing", "--json"]);
    assert!(!ok && err.contains("no repair named nothing"), "{err}");
}

#[test]
fn only_refuses_to_turn_off_everything_in_an_agent() {
    let home = Home::new("only");
    home.write(".codex/config.toml", "");
    home.skill(".codex/skills", "other");
    home.skill(".claude/skills", "mine");
    assert!(home.run(&["profile", "save", "work", "mine"]).0);
    for args in [
        &["profile", "only", "work", "codex"][..],
        &["profile", "only", "work", "codex", "--apply"],
    ] {
        let (ok, _, err) = home.run(args);
        assert!(!ok && err.contains("Codex would have none"), "{err}");
    }
    assert_eq!(
        fs::read_to_string(home.0.join(".codex/config.toml")).unwrap(),
        ""
    );
    home.skill(".codex/skills", "mine");
    let (ok, _, err) = home.run(&["profile", "only", "work", "codex", "--apply"]);
    assert!(ok, "{err}");
}

#[test]
fn inspected_agents_are_not_called_unsupported() {
    let home = Home::new("copilot");
    home.write(".copilot/mcp-config.json", "{}");
    home.write(".cursor/mcp.json", "{}");
    home.write(".kiro/x", "");
    let out = home.run(&["scan"]).1;
    assert!(out.contains("inspection only"), "{out}");
    assert!(!out.contains("Cursor"), "{out}");
    assert_eq!(out.matches("not supported yet").count(), 1);
}
