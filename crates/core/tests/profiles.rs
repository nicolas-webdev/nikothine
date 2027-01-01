//! Profiles and the file that shares them, in made-up home folders.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use nikothine_core::instructions::instructions;
use nikothine_core::profiles::setup::{
    Exported, Import, ImportState, Imported, export, import, preview_import,
};
use nikothine_core::profiles::{Profile, Turn, Turned, list, make, remove, save, turn};
use nikothine_core::repair::{Receipt, history, undo};
use nikothine_core::{AgentId, Env, scan};
use serde_json::json;
use tempfile::TempDir;

use AgentId::*;

const SETTINGS: [(&str, &str); 4] = [
    (
        ".codex/config.toml",
        "# mine\nmodel = \"x\"\n\n[[skills.config]]\nname = \"b\"\nenabled = false\n",
    ),
    (
        ".grok/config.toml",
        "[skills] # mine\ndisabled = [\"b\"] # why\n",
    ),
    (
        ".config/opencode/opencode.json",
        "{\n  // mine\n  \"permissions\": [{ \"action\": \"skill\", \"resource\": \"b\", \"effect\": \"deny\" }]\n}\n",
    ),
    (
        ".claude/settings.json",
        "{ \"model\": \"x\",\n  \"skillOverrides\": { \"b\": \"off\" } }\n",
    ),
];
const FOUR: [AgentId; 4] = [ClaudeCode, Codex, Grok, OpenCode];
const FILE: &str = if cfg!(target_os = "macos") {
    "Library/Application Support/nikothine/profiles.json"
} else {
    ".local/share/nikothine/profiles.json"
};

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        for dir in [
            ".claude/skills",
            ".codex/skills",
            ".grok/skills",
            ".config/opencode/skills",
        ] {
            fs::create_dir_all(home.path(dir)).unwrap();
        }
        home
    }

    /// `a`, `b` and `c` in four agents, with `b` turned off in each.
    fn with_skills() -> Self {
        let home = Home::new();
        for name in ["a", "b", "c"] {
            home.skill(name);
        }
        for (path, text) in SETTINGS {
            home.write(path, text);
        }
        home
    }

    fn path(&self, path: &str) -> PathBuf {
        self.0.path().canonicalize().unwrap().join(path)
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.path(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.path(path)).unwrap()
    }

    fn skill(&self, name: &str) {
        self.write(&format!(".agents/skills/{name}/SKILL.md"), &text_of(name));
        let to = format!("../../.agents/skills/{name}");
        symlink(to, self.path(&format!(".claude/skills/{name}"))).unwrap();
    }

    fn env(&self) -> Env {
        Env::new(self.path(""), Vec::new())
    }

    fn loaded(&self, agent: AgentId) -> Vec<String> {
        let skills = scan(&self.env()).skills;
        let loads = |s: &&nikothine_core::Skill| {
            let mut cells = s.cells.iter().filter(|c| c.agent == agent);
            cells.any(|c| c.entries.iter().any(|e| e.is_loaded()))
        };
        skills
            .iter()
            .filter(loads)
            .map(|s| s.name.clone())
            .collect()
    }

    fn turn(&self, profile: &Profile, agents: &[AgentId], how: Turn) -> Turned {
        let env = self.env();
        let scan = scan(&env);
        let files = instructions(&env, &scan, None);
        turn(&env, &scan, &files, profile, agents, how)
    }

    fn make(&self, profile: &Profile, agents: &[AgentId], how: Turn) -> Receipt {
        let stamp = self.turn(profile, agents, how).plan.stamp;
        make(&self.env(), profile, agents, how, &stamp).unwrap()
    }

    fn save(&self, name: &str, skills: &[&str]) -> Profile {
        save(&self.env(), profile(name, skills)).unwrap()
    }

    fn export(&self, with_files: bool) -> Exported {
        let env = self.env();
        let ids: Vec<String> = list(&env).unwrap().into_iter().map(|p| p.id).collect();
        export(&env, &scan(&env), &ids, with_files).unwrap()
    }

    fn preview(&self, text: &str) -> Result<Import, String> {
        let env = self.env();
        preview_import(&env, &scan(&env), text, true).map_err(|e| format!("{e:#}"))
    }

    fn import(&self, text: &str) -> Result<Imported, String> {
        let stamp = self.preview(text)?.stamp;
        import(&self.env(), text, true, &stamp).map_err(|e| format!("{e:#}"))
    }
}

fn text_of(name: &str) -> String {
    format!("---\nname: {name}\ndescription: Does {name}.\n---\nText\n")
}

fn profile(name: &str, skills: &[&str]) -> Profile {
    Profile {
        id: String::new(),
        name: name.into(),
        about: "For tests".into(),
        skills: skills.iter().map(|s| s.to_string()).collect(),
    }
}

fn state<'a>(import: &'a Import, name: &str) -> &'a ImportState {
    let mut skills = import.skills.iter();
    &skills.find(|s| s.name == name).unwrap().state
}

fn why(import: &Import, name: &str) -> String {
    match state(import, name) {
        ImportState::Refused { why } => why.clone(),
        other => panic!("{name} is {other:?}"),
    }
}

/// A file that holds one skill.
fn setup(name: &str, files: serde_json::Value) -> String {
    json!({ "nikothine": 1, "profiles": [], "skills": { name: { "from": null, "files": files } } })
        .to_string()
}

#[test]
fn grok_can_restore_a_skill_with_an_ignored_copy() {
    let home = Home::new();
    for dir in [".trash", "synced"] {
        home.write(
            &format!(".claude/skills/{dir}/notes/SKILL.md"),
            &text_of("notes"),
        );
    }
    let config = ".grok/config.toml";
    let original = "[skills]\nignore = [\"~/.claude/skills/.trash\"]\n";
    home.write(config, original);
    let notes = home.save("Notes", &["notes"]);
    assert_eq!(home.loaded(Grok), ["notes"]);

    let off = home.make(&notes, &[Grok], Turn::Off);
    let disabled = home.read(config);
    assert!(home.loaded(Grok).is_empty());
    let preview = home.turn(&notes, &[Grok], Turn::On);
    assert_eq!(preview.turned_on, 1);
    assert!(preview.skipped.is_empty());
    let on = home.make(&notes, &[Grok], Turn::On);
    assert_eq!(home.loaded(Grok), ["notes"]);
    assert!(
        home.read(config)
            .contains("ignore = [\"~/.claude/skills/.trash\"]")
    );

    undo(&home.env(), &on.id).unwrap();
    assert_eq!(home.read(config), disabled);
    undo(&home.env(), &off.id).unwrap();
    assert_eq!(home.read(config), original);
}

#[test]
fn a_profile_reaches_every_agent_and_undo_restores_every_byte() {
    let home = Home::with_skills();
    let ab = home.save("Writing", &["b", "a"]);
    for (how, loads, on, off) in [
        (Turn::On, vec!["a", "b", "c"], 1, 0),
        (Turn::Off, vec!["c"], 0, 1),
        (Turn::Only, vec!["a", "b"], 1, 1),
    ] {
        let shown = home.turn(&ab, &FOUR, how);
        assert_eq!((shown.turned_on, shown.turned_off), (on, off), "{how:?}");
        assert_eq!((shown.skipped.len(), shown.plan.refused.len()), (0, 0));
        assert_eq!(shown.plan.edits.len(), 4);
        let receipt = home.make(&ab, &FOUR, how);
        assert_eq!(
            (receipt.fix.as_str(), receipt.skill.as_deref()),
            ("profile", Some("Writing"))
        );
        for agent in FOUR {
            assert_eq!(home.loaded(agent), loads, "{how:?} in {agent:?}");
        }
        assert!(home.turn(&ab, &FOUR, how).plan.steps.is_empty());
        undo(&home.env(), &receipt.id).unwrap();
        for (path, text) in SETTINGS {
            assert_eq!(home.read(path), text, "{path}");
        }
    }
    let title = home.turn(&ab, &[Grok, Codex], Turn::On).title;
    assert_eq!(title, "Turn on Writing in Codex and Grok Build");
}

#[test]
fn a_skill_without_a_switch_is_skipped_with_its_reason() {
    let home = Home::with_skills();
    fs::create_dir_all(home.path(".fx/skills")).unwrap();
    // Off in Codex because it has no description, and not because of a switch.
    home.write(".agents/skills/bare/SKILL.md", "Text\n");
    let set = profile("Set", &["a", "bare", "nowhere"]);
    let shown = home.turn(&set, &[Codex, Fx, Antigravity], Turn::Off);
    let skipped: BTreeMap<_, _> = shown
        .skipped
        .into_iter()
        .map(|s| (s.why, s.skills))
        .collect();
    assert_eq!(skipped["fx has no switch for a skill"], ["a", "bare"]);
    assert_eq!(
        skipped[&format!("It is not on {}", nikothine_core::THIS_MACHINE)],
        ["nowhere"]
    );
    assert_eq!(
        skipped[&format!("Antigravity is not on {}", nikothine_core::THIS_MACHINE)],
        ["a", "bare"]
    );
    assert_eq!((skipped.len(), shown.plan.steps.len()), (3, 1));
    // fx loads it, so that is no reason to skip it.
    let shown = home.turn(&set, &[Codex, Fx], Turn::On);
    assert!(shown.skipped.iter().all(|s| !s.why.contains("fx")));
    assert!(
        shown
            .skipped
            .iter()
            .any(|s| s.why == "Another reason keeps it off" && s.skills == ["bare"])
    );
}

#[test]
fn a_skill_that_stays_off_for_another_reason_does_not_stop_the_rest() {
    let home = Home::with_skills();
    // Turned off by name, and it would not load without that either.
    home.write(".codex/skills/bare/SKILL.md", "Text\n");
    home.write(
        ".codex/config.toml",
        "[[skills.config]]\nname = \"bare\"\nenabled = false\n\n[[skills.config]]\nname = \"b\"\nenabled = false\n",
    );
    home.make(&profile("Set", &["b", "bare"]), &[Codex], Turn::On);
    assert_eq!(home.loaded(Codex), ["a", "b", "c"]);
}

#[test]
fn a_file_of_an_installer_is_refused_and_the_other_agents_still_change() {
    let home = Home::with_skills();
    home.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"paths": ["agent-kit"]}"#,
    );
    let kit = "agent-kit/config.toml";
    home.write(kit, "model = \"x\"\n");
    fs::remove_file(home.path(".grok/config.toml")).unwrap();
    symlink(home.path(kit), home.path(".grok/config.toml")).unwrap();
    let set = profile("Set", &["a", "c"]);
    let shown = home.turn(&set, &[Codex, Grok], Turn::Off);
    assert_eq!((shown.plan.steps.len(), shown.plan.refused.len()), (2, 2));
    assert!(shown.plan.refused[0].contains("belongs to the installer"));
    home.make(&set, &[Codex, Grok], Turn::Off);
    assert!(home.loaded(Codex).is_empty());
    assert_eq!(home.read(kit), "model = \"x\"\n");
}

#[test]
fn a_change_after_the_preview_is_refused() {
    let home = Home::with_skills();
    let set = home.save("Set", &["a"]);
    let stamp = home.turn(&set, &[Codex], Turn::Off).plan.stamp;
    home.write(".codex/config.toml", "model = \"y\"\n");
    let error = make(&home.env(), &set, &[Codex], Turn::Off, &stamp).unwrap_err();
    assert!(error.to_string().contains("changed since the preview"));
    assert_eq!(home.read(".codex/config.toml"), "model = \"y\"\n");

    let text = setup("new", json!({ "SKILL.md": text_of("new") }));
    let error = import(&home.env(), &text, true, &stamp).unwrap_err();
    assert!(error.to_string().contains("changed since the preview"));
    assert!(!home.path(".agents/skills/new").exists());
}

#[test]
fn a_thousand_switches_take_seconds_and_not_minutes() {
    let home = Home::new();
    let names: Vec<String> = (0..500).map(|n| format!("skill-{n:03}")).collect();
    for name in &names {
        home.skill(name);
    }
    let names: Vec<&str> = names.iter().map(String::as_str).collect();
    let set = profile("Many", &names);
    let env = home.env();
    let scan = scan(&env);
    let files = instructions(&env, &scan, None);
    let start = Instant::now();
    let shown = turn(&env, &scan, &files, &set, &[Codex, OpenCode], Turn::Off);
    let took = start.elapsed();
    assert_eq!((shown.plan.steps.len(), shown.turned_off), (1000, 500));
    println!("1,000 switches: {took:?}");
    assert!(took < Duration::from_secs(30), "{took:?}");
}

#[test]
fn a_name_and_an_id_belong_to_one_profile() {
    let home = Home::new();
    let first = home.save(" My Set! ", &["b", "a", "b"]);
    assert_eq!(
        (first.id.as_str(), first.name.as_str()),
        ("my-set", "My Set!")
    );
    assert_eq!(first.skills, ["a", "b"]);
    assert_eq!(home.save("My set", &[]).id, "my-set-2");
    assert_eq!(home.save("文章", &[]).id, "profile");
    assert!(save(&home.env(), profile("MY SET", &[])).is_err());
    assert!(save(&home.env(), profile(" ", &[])).is_err());
    let renamed = Profile {
        name: "Alone".into(),
        ..first
    };
    save(&home.env(), renamed).unwrap();
    let names = |home: &Home| -> Vec<String> {
        let all = list(&home.env()).unwrap();
        all.into_iter().map(|p| p.name).collect()
    };
    assert_eq!(names(&home), ["Alone", "My set", "文章"]);
    remove(&home.env(), "my-set").unwrap();
    assert!(remove(&home.env(), "my-set").is_err());
    assert_eq!(names(&home), ["My set", "文章"]);
    let mode = home.path(FILE).metadata().unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn checked_profile_changes_keep_concurrent_edits_and_restore_the_original_id() {
    use nikothine_core::profiles::{remove_checked, save_checked};
    let home = Home::new();
    let env = home.env();
    let first = home.save("One", &["a"]);
    let renamed = Profile {
        name: "Two".into(),
        ..first.clone()
    };
    save_checked(&env, renamed.clone(), Some(&first), None).unwrap();
    assert!(save_checked(&env, first.clone(), Some(&first), None).is_err());
    assert!(remove_checked(&env, &first.id, Some(&first)).is_err());
    assert_eq!(list(&env).unwrap(), std::slice::from_ref(&renamed));
    remove_checked(&env, &first.id, Some(&renamed)).unwrap();
    let restore = || save_checked(&env, profile("Two", &["a"]), None, Some(first.id.clone()));
    assert_eq!(restore().unwrap(), renamed);
    assert!(restore().is_err());
    remove(&env, &first.id).unwrap();
    let fresh = home.save("One", &["b"]);
    assert!(restore().is_err());
    assert_eq!(list(&env).unwrap(), [fresh]);
}

#[test]
fn a_file_that_cannot_be_read_stays_as_it_is() {
    let home = Home::new();
    let shared = json!({ "nikothine": 1, "profiles": [{ "name": "P", "about": "", "skills": ["new"] }],
        "skills": { "new": { "from": null, "files": { "SKILL.md": text_of("new") } } } });
    for broken in [
        "{ SECRET-MARKER",
        r#"{"version": 1, "profiles": "SECRET-MARKER"}"#,
        r#"{"version": 2, "profiles": []}"#,
        "",
    ] {
        home.write(FILE, broken);
        let errors = [
            list(&home.env()).unwrap_err(),
            save(&home.env(), profile("P", &[])).unwrap_err(),
            remove(&home.env(), "p").unwrap_err(),
        ];
        for error in errors {
            assert!(!format!("{error:?}").contains("SECRET-MARKER"));
        }
        assert!(home.import(&shared.to_string()).is_err());
        assert_eq!(home.read(FILE), broken);
        assert!(!home.path(".agents/skills/new").exists());
    }
}

#[test]
fn an_import_gives_the_same_profile_and_skills_and_undo_takes_the_skills_away() {
    let home = Home::with_skills();
    home.write(".agents/skills/a/scripts/run.sh", "echo hi\n");
    let run = home.path(".agents/skills/a/scripts/run.sh");
    fs::set_permissions(run, fs::Permissions::from_mode(0o755)).unwrap();
    home.write(".agents/skills/a/.DS_Store", "x");
    let saved = home.save("Writing", &["a", "b"]);
    let shared = home.export(true);
    assert_eq!(shared.included, ["a", "b"]);
    assert_eq!(shared.left_out, Vec::<String>::new());

    let other = Home::new();
    let preview = other.preview(&shared.text).unwrap();
    assert_eq!(preview.edits.len(), 2);
    assert!(preview.profiles[0].missing.is_empty() && !preview.profiles[0].exists);
    assert!(!other.path(".agents").exists());
    let made = other.import(&shared.text).unwrap();
    assert_eq!(made.profiles, std::slice::from_ref(&saved));
    assert_eq!(list(&other.env()).unwrap(), [saved]);
    for path in ["a/SKILL.md", "a/scripts/run.sh", "b/SKILL.md"] {
        let path = format!(".agents/skills/{path}");
        assert_eq!(other.read(&path), home.read(&path));
        let mode = other.path(&path).metadata().unwrap().permissions().mode();
        assert_eq!(mode & 0o111, 0, "{path} can be started");
    }
    assert_eq!(other.loaded(Codex), ["a", "b"]);

    // The same file again has nothing new, and replaces the profile.
    let again = other.preview(&shared.text).unwrap();
    assert!(again.edits.is_empty() && again.profiles[0].exists);
    assert_eq!(*state(&again, "a"), ImportState::Same);
    assert!(other.import(&shared.text).unwrap().receipt.is_none());
    assert_eq!(list(&other.env()).unwrap().len(), 1);

    undo(&other.env(), &made.receipt.unwrap().id).unwrap();
    assert!(!other.path(".agents").exists());
}

#[test]
fn without_files_the_import_says_where_to_get_each_skill() {
    let home = Home::with_skills();
    let me = home.path("");
    let me = me.file_name().unwrap().to_str().unwrap().to_string();
    for (plugin, url) in [
        ("tools", "https://key@github.com/x/tools".to_string()),
        ("own", format!("https://github.com/{me}/own")),
    ] {
        let dir = format!(".claude/plugins/cache/m/{plugin}/1.0.0");
        home.write(
            &format!("{dir}/skills/{plugin}-skill/SKILL.md"),
            &text_of("p"),
        );
        let about = json!({ "name": plugin, "repository": url }).to_string();
        home.write(&format!("{dir}/.claude-plugin/plugin.json"), &about);
    }
    let install = |name: &str| {
        let path = home.path(&format!(".claude/plugins/cache/m/{name}/1.0.0"));
        json!([{ "scope": "user", "installPath": path }])
    };
    let installed =
        json!({ "plugins": { "tools@m": install("tools"), "own@m": install("own") } }).to_string();
    home.write(".claude/plugins/installed_plugins.json", &installed);
    let on = json!({ "enabledPlugins": { "tools@m": true, "own@m": true } }).to_string();
    home.write(".claude/settings.json", &on);
    home.write(".agents/.skill-lock.json", r#"{"skills": {"b": {"source": "x/b", "sourceType": "github"}, "c": {"source": "/Users/x", "sourceType": "local"}}}"#);
    home.skill("kit");
    home.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"marker":".managed-by-kit"}"#,
    );
    home.write(".agents/skills/kit/.managed-by-kit", "x");
    home.write(".codex/skills/.system/inside/SKILL.md", &text_of("inside"));
    let skills = [
        "a",
        "b",
        "c",
        "inside",
        "kit",
        "own-skill",
        "tools-skill",
        "gone",
    ];
    home.save("All", &skills);

    let shared = home.export(false);
    assert!(shared.included.is_empty() && shared.left_out.is_empty());
    assert!(!shared.text.contains(&me), "{}", shared.text);
    let preview = Home::new().preview(&shared.text).unwrap();
    let missing: BTreeMap<_, _> = preview.profiles[0]
        .missing
        .iter()
        .map(|m| (m.skill.as_str(), m.from.as_deref()))
        .collect();
    let expected = [
        ("a", None),
        ("b", Some("npx skills, from x/b")),
        ("c", Some("npx skills")),
        ("inside", Some("comes with Codex")),
        ("kit", Some("the installer")),
        ("own-skill", Some("the plugin own")),
        ("tools-skill", Some("the plugin tools, x/tools")),
        ("gone", None),
    ];
    assert_eq!(missing, BTreeMap::from(expected));

    // Only your own skill is yours to give away.
    let shared = home.export(true);
    assert_eq!(shared.included, ["a"]);
    assert_eq!(shared.left_out.len(), 7);
    for reason in [
        "b: it comes from `npx skills`".to_string(),
        format!("gone: it is not on {}", nikothine_core::THIS_MACHINE),
    ] {
        assert!(shared.left_out.contains(&reason), "{reason}");
    }
}

#[test]
fn what_must_not_leave_this_mac_is_left_out_without_its_value() {
    let home = Home::new();
    let secret = format!("ghp_{}", "a1B2c3D4e5F6g7H8i9J0k1L2");
    let folder = home.path("");
    let folder = folder.to_str().unwrap().trim_end_matches('/').to_string();
    let bad: [(&str, &str, String, &str); 7] = [
        (
            "key",
            "a/b.md",
            format!("one\n{secret}\n"),
            "it may hold a secret in a/b.md, line 2",
        ),
        (
            "word",
            "x.env",
            "DB_PASSWORD='hunter2hunter2'\n".into(),
            "it may hold a secret in x.env, line 1",
        ),
        (
            "home",
            "x.md",
            format!("\n\nsee {folder}/x\n"),
            "x.md names your home folder, line 3",
        ),
        ("hidden", ".env", "A=1\n".into(), "it holds hidden files"),
        ("large", "x.md", "x".repeat(600 << 10), "it is over 512 KB"),
        ("binary", "x.png", "\0".into(), "x.png is not a text file"),
        ("linked", "x.md", "x".into(), "to.md is a link"),
    ];
    for (name, path, text, _) in &bad {
        home.skill(name);
        home.write(&format!(".agents/skills/{name}/{path}"), text);
    }
    fs::write(home.path(".agents/skills/binary/x.png"), [0xff, 0xfe, 0]).unwrap();
    symlink("../key/a/b.md", home.path(".agents/skills/linked/to.md")).unwrap();
    home.skill("fine");
    let mut names: Vec<&str> = bad.iter().map(|b| b.0).collect();
    names.push("fine");
    home.save("All", &names);
    let shared = home.export(true);
    assert_eq!(shared.included, ["fine"], "{:?}", shared.left_out);
    for (name, _, _, why) in &bad {
        let line = format!("{name}: {why}");
        assert!(
            shared.left_out.contains(&line),
            "{line} is not in {:?}",
            shared.left_out
        );
    }
    let all = format!("{}{:?}", shared.text, shared.left_out);
    for value in [secret.as_str(), "hunter2", folder.as_str()] {
        assert!(!all.contains(value));
    }
}

#[test]
fn a_hostile_file_writes_nothing() {
    let home = Home::with_skills();
    let ok = text_of("new");
    let bad_paths = [
        "../escaped.md",
        "a/../../escaped.md",
        "/tmp/escaped.md",
        "a//b.md",
        "./b.md",
        "",
        "a/",
        ".git/config",
        "a/.envrc",
        "x\u{202e}.md",
        "SKILL.md/x",
        "skill.md",
    ];
    for path in bad_paths {
        let preview = home
            .preview(&setup("new", json!({ "SKILL.md": ok, path: "MARKER" })))
            .unwrap();
        let why = why(&preview, "new");
        assert!(
            preview.edits.is_empty() && !why.contains("MARKER"),
            "{path}"
        );
    }
    let escapes = setup("new", json!({ "SKILL.md": ok, "../escaped.md": "x" }));
    assert!(home.import(&escapes).unwrap().receipt.is_none());
    assert!(!home.path(".agents/skills/escaped.md").exists());

    for name in ["", "..", ".hidden", "a/b", "/abs", "a b", "a\nb"] {
        let preview = home
            .preview(&setup(name, json!({ "SKILL.md": ok })))
            .unwrap();
        assert!(
            matches!(preview.skills[0].state, ImportState::Refused { .. }),
            "{name:?}"
        );
        assert!(preview.edits.is_empty());
    }
    let preview = home.preview(&setup("new", json!({ "x.md": "x" }))).unwrap();
    assert_eq!(why(&preview, "new"), "it has no SKILL.md");
    let poses = setup("new", json!({ "SKILL.md": text_of("a") }));
    assert!(why(&home.preview(&poses).unwrap(), "new").contains("another skill"));

    let many: BTreeMap<String, &str> = (0..2001).map(|n| (format!("{n}.md"), "")).collect();
    let name = |name: &str| json!({ "name": name, "about": "", "skills": [] });
    for (text, why) in [
        ("x".repeat((20 << 20) + 1), "over 20 MB"),
        (setup("new", json!(many)), "over 2000 files"),
        (json!({ "nikothine": 3 }).to_string(), "another version"),
        (json!({ "profiles": [] }).to_string(), "not a setup"),
        ("{ \"nikothine\": 1, SECRET-MARKER".into(), "not a setup"),
        (
            json!({ "nikothine": 1, "skills": "SECRET-MARKER" }).to_string(),
            "not a setup",
        ),
        (
            json!({ "nikothine": 1, "profiles": [name("P"), name("p")] }).to_string(),
            "same name",
        ),
        (
            json!({ "nikothine": 1, "profiles": [name("\u{1b}[2J")] }).to_string(),
            "one line",
        ),
    ] {
        let error = home.preview(&text).unwrap_err();
        assert!(
            error.contains(why) && !error.contains("SECRET-MARKER"),
            "{error}"
        );
    }
    assert!(history(&home.env()).unwrap().is_empty());
    assert!(!home.path(FILE).exists());
}

#[test]
fn a_skill_that_is_here_stays() {
    let home = Home::with_skills();
    let text = setup("a", json!({ "SKILL.md": "other" }));
    let preview = home.preview(&text).unwrap();
    assert_eq!(*state(&preview, "a"), ImportState::Different);
    assert!(home.import(&text).unwrap().receipt.is_none());
    assert_eq!(home.read(".agents/skills/a/SKILL.md"), text_of("a"));
    // Without a SKILL.md it is no skill, and the folder is still yours.
    home.write(".agents/skills/notes/x.md", "mine");
    let text = setup("notes", json!({ "SKILL.md": "other" }));
    assert_eq!(
        *state(&home.preview(&text).unwrap(), "notes"),
        ImportState::Different
    );
}

#[test]
fn skills_go_away_again_when_the_profiles_cannot_be_saved() {
    let home = Home::new();
    let text =
        json!({ "nikothine": 1, "profiles": [{ "name": "P", "about": "", "skills": ["new"] }],
        "skills": { "new": { "from": null, "files": { "SKILL.md": text_of("new") } } } })
        .to_string();
    // A folder in the place of the temporary file stops the write.
    home.write(
        &format!("{}/.profiles.json.part/x", nikothine_core::DATA_DIR),
        "",
    );
    let error = home.import(&text).unwrap_err();
    assert!(error.contains("nothing was imported"), "{error}");
    assert!(!home.path(".agents").exists() && !home.path(FILE).exists());
    assert!(history(&home.env()).unwrap().iter().all(|r| r.undone));
}
