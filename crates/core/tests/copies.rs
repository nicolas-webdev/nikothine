//! Identical copies of one skill, and the recorded source of installed skills.
use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use nikothine_core::cloud::library::*;
use nikothine_core::cloud::transfer::{self, FileKey};
use nikothine_core::repair::{self, Action, Way};
use nikothine_core::{AgentId, Env, scan};
use serde_json::Value;

fn home() -> (tempfile::TempDir, Env) {
    let root = tempfile::tempdir().unwrap();
    let env = Env::new(root.path().canonicalize().unwrap(), vec![]);
    for dir in [".claude", ".codex", ".fx"] {
        fs::create_dir(env.home.join(dir)).unwrap();
    }
    (root, env)
}

fn doc(text: &str, repo: Option<&str>) -> Document {
    Document {
        item: Item::Skill {
            name: "notes".into(),
        },
        files: BTreeMap::from([(
            "SKILL.md".into(),
            format!("---\nname: notes\ndescription: Take notes\n---\n{text}"),
        )]),
        programs: BTreeSet::new(),
        upstream: repo.map(|repo| Upstream {
            repo: repo.into(),
            path: "notes".into(),
            commit: "a".repeat(40),
        }),
    }
}

fn install(env: &Env, document: Document, agents: &[AgentId]) -> repair::Receipt {
    let install = Install {
        document,
        agents: agents.to_vec(),
    };
    let plan = install.preview(env).unwrap();
    install.apply(env, &plan.stamp).unwrap()
}

fn info(env: &Env) -> Value {
    serde_json::to_value(transfer::inventory(env, &scan(env)).unwrap()).unwrap()["files"][0].clone()
}

fn source(env: &Env, dir: &str) -> Option<String> {
    let id = env.home.join(dir).join("notes");
    let found = scan(env);
    let copy = found.copies.into_iter().find(|c| c.id == id).unwrap();
    assert_eq!(copy.origin.repo, None);
    copy.origin.installed_from
}

#[test]
fn identical_copies_travel_as_one_and_stay_identical() {
    let (_a, one) = home();
    let (_b, two) = home();
    let both = [AgentId::Codex, AgentId::Fx];
    install(&one, doc("New.", None), &both);
    install(&two, doc("Old.", None), &both);
    let key = FileKey::Skill {
        name: "notes".into(),
    };
    let from = info(&one);
    let digest = from["digest"].as_str().unwrap();
    assert!(from["main"].is_string() && from["protected"].is_null());
    let captured = command(
        &one,
        LibraryCommand::Capture {
            file: key.clone(),
            digest: digest.into(),
        },
    )
    .unwrap();
    assert_eq!(captured["item"]["name"], "notes");
    let text = transfer::share(&one, &key, digest).unwrap();
    let plan = transfer::preview(&two, &key, digest, &text).unwrap();
    assert_eq!(plan.edits.len(), 2);
    let receipt = transfer::receive(&two, &key, digest, &text, &plan.stamp).unwrap();
    assert_eq!(info(&two)["digest"], digest);
    repair::undo(&two, &receipt.id).unwrap();
    assert_ne!(info(&two)["digest"], digest);

    // A difference in a supporting file alone is still a difference.
    fs::write(one.home.join(".fx/skills/notes/more.md"), "More").unwrap();
    let apart = info(&one);
    assert!(apart["digest"].is_null() && apart["main"].is_null());
    assert!(transfer::share(&one, &key, digest).is_err());
}

#[test]
fn an_installed_skill_remembers_its_repository_until_undone() {
    let (_root, env) = home();
    let receipt = install(&env, doc("Write.", Some("a/skills")), &[AgentId::Codex]);
    assert_eq!(source(&env, ".codex/skills").as_deref(), Some("a/skills"));
    // The record does not make the copy managed.
    assert!(info(&env)["digest"].is_string());
    let place = Placement {
        item: doc("", None).item,
        agent: AgentId::Codex,
    };
    assert!(matches!(check(&env, &[place])[0], Presence::Present { .. }));

    let add = Action::Add {
        skill: "notes".into(),
        agent: AgentId::Fx,
        from: env.home.join(".codex/skills/notes"),
        way: Way::Copy,
    };
    let plan = repair::preview(&env, &scan(&env), &add).unwrap();
    let copied = repair::change_skill(&env, &add, Some(&plan.stamp)).unwrap();
    assert_eq!(source(&env, ".fx/skills").as_deref(), Some("a/skills"));
    repair::undo(&env, &copied.id).unwrap();

    let shared = install(&env, doc("Write.", None), &[AgentId::ClaudeCode]);
    assert_eq!(source(&env, ".claude/skills").as_deref(), Some("a/skills"));
    repair::undo(&env, &shared.id).unwrap();

    fs::write(
        env.home.join(".codex/skills/notes/SKILL.md"),
        "---\nname: notes\ndescription: Edited\n---\nMine.",
    )
    .unwrap();
    assert_eq!(source(&env, ".codex/skills").as_deref(), Some("a/skills"));
    fs::write(
        env.home.join(".codex/skills/notes/SKILL.md"),
        &doc("Write.", None).files["SKILL.md"],
    )
    .unwrap();
    repair::undo(&env, &receipt.id).unwrap();
    fs::create_dir_all(env.home.join(".codex/skills/notes")).unwrap();
    fs::write(
        env.home.join(".codex/skills/notes/SKILL.md"),
        &doc("Write.", None).files["SKILL.md"],
    )
    .unwrap();
    assert_eq!(source(&env, ".codex/skills"), None);
}

#[test]
fn library_deliveries_and_earlier_installs_name_their_repository() {
    let (_root, env) = home();
    let delivery = Delivery {
        document: doc("Write.", Some("b/kit")),
        agent: AgentId::Codex,
        baseline: None,
    };
    let plan = delivery.preview(&env).unwrap();
    delivery.apply(&env, &plan.stamp).unwrap();
    assert_eq!(source(&env, ".codex/skills").as_deref(), Some("b/kit"));

    install(&env, doc("Write.", None), &[AgentId::Fx]);
    fs::remove_file(
        env.home
            .join(format!("{}/skill-sources.json", nikothine_core::DATA_DIR)),
    )
    .unwrap();
    assert_eq!(source(&env, ".fx/skills"), None);
    command(
        &env,
        LibraryCommand::Save {
            document: delivery.document,
            previous: None,
        },
    )
    .unwrap();
    assert_eq!(source(&env, ".fx/skills").as_deref(), Some("b/kit"));
}

#[test]
fn an_exhausted_github_quota_is_named() {
    use std::os::unix::fs::PermissionsExt;
    let (_root, base) = home();
    let bin = base.home.join("bin");
    fs::create_dir(&bin).unwrap();
    let put = |name: &str, script: &str| {
        fs::write(bin.join(name), format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
    };
    let env = Env::new(base.home, vec![bin.clone()]);
    let ask = || {
        let request = LibraryCommand::RepoSkills {
            repo: "a/skills".into(),
        };
        command(&env, request).unwrap_err().to_string()
    };
    put("gh", "echo 'gh auth login' >&2; exit 4");
    put(
        "curl",
        r#"printf '{"message":"API rate limit exceeded"}\n403'"#,
    );
    assert!(ask().contains("limit on requests"), "{}", ask());
    put("curl", r#"printf '{"message":"Not Found"}\n404'"#);
    assert!(ask().contains("not signed in"), "{}", ask());
    put(
        "gh",
        "echo 'gh: API rate limit exceeded (HTTP 403)' >&2; exit 1",
    );
    assert!(ask().contains("limit on requests"), "{}", ask());
}
