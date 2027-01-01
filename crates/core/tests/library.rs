use nikothine_core::{AgentId, Env, cloud::library::*, repair};
use serde_json::json;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
};

fn home() -> (tempfile::TempDir, Env) {
    let root = tempfile::tempdir().unwrap();
    let env = Env::new(root.path().canonicalize().unwrap(), vec![]);
    fs::create_dir(env.home.join(".codex")).unwrap();
    fs::create_dir(env.home.join(".fx")).unwrap();
    (root, env)
}

fn skill() -> Document {
    Document {
        item: Item::Skill {
            name: "notes".into(),
        },
        files: BTreeMap::from([(
            "SKILL.md".into(),
            "---\nname: notes\ndescription: Take notes\n---\nWrite a note.".into(),
        )]),
        programs: BTreeSet::new(),
        upstream: None,
    }
}

#[test]
fn github_import_pins_the_snapshot_and_new_content_needs_a_second_save() {
    use std::os::unix::fs::PermissionsExt;
    let (_root, base) = home();
    let bin = base.home.join("bin");
    fs::create_dir(&bin).unwrap();
    let gh = bin.join("gh");
    fs::write(&gh,r#"#!/bin/sh
set -eu
repo=repos/example/skills
rev=$(cat "$HOME/revision")
case "$*" in
  "api $repo/git/trees/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?recursive=1") printf '%s' '{"truncated":false,"tree":[{"path":"notes/SKILL.md","type":"blob","size":100,"mode":"100644","sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}' ;;
  "api -H Accept: application/vnd.github.raw+json $repo/git/blobs/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") printf '%s\n' '---' 'name: notes' 'description: Take notes' '---' 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' ;;
  "api $repo/commits/HEAD") printf '{"sha":"%s"}' "$rev" ;;
  "api $repo/git/trees/$rev?recursive=1") printf '{"truncated":false,"tree":[{"path":"notes/SKILL.md","type":"blob","size":100,"mode":"100644","sha":"%s"}]}' "$rev" ;;
  "api -H Accept: application/vnd.github.raw+json $repo/git/blobs/$rev") printf '%s\n' '---' 'name: notes' 'description: Take notes' '---' "$rev" ;;
  *) exit 1 ;;
esac
"#).unwrap();
    fs::set_permissions(&gh, fs::Permissions::from_mode(0o755)).unwrap();
    let env = Env::new(base.home, vec![bin]);
    let fetch = |rev: &str| {
        fs::write(env.home.join("revision"), rev).unwrap();
        let value = command(
            &env,
            LibraryCommand::Fetch {
                repo: "example/skills".into(),
                path: "notes".into(),
            },
        )
        .unwrap();
        assert_eq!(value["upstream"]["commit"], rev);
        serde_json::from_value::<Document>(value).unwrap()
    };
    let first = fetch(&"a".repeat(40));
    let item = first.item.clone();
    let entries = command(
        &env,
        LibraryCommand::Save {
            document: first,
            previous: None,
        },
    )
    .unwrap();
    let next = fetch(&"b".repeat(40));
    let pinned = |commit: &str| {
        command(
            &env,
            LibraryCommand::FetchPinned {
                repo: "example/skills".into(),
                path: "notes".into(),
                commit: commit.into(),
            },
        )
    };
    let revision = "a".repeat(40);
    let result = pinned(&revision).unwrap();
    assert_eq!(result["upstream"]["commit"], revision);
    assert!(
        result["files"]["SKILL.md"]
            .as_str()
            .unwrap()
            .ends_with(&format!("{revision}\n"))
    );
    assert_eq!(
        pinned("").unwrap_err().to_string(),
        "A full pinned commit is required"
    );
    let diff = command(
        &env,
        LibraryCommand::Diff {
            document: next.clone(),
        },
    )
    .unwrap();
    assert!(!diff["SKILL.md"]["lines"].as_array().unwrap().is_empty());
    assert_eq!(
        command(&env, LibraryCommand::Read { item }).unwrap()["upstream"]["commit"],
        "a".repeat(40)
    );
    let previous = Some(entries[0]["digest"].as_str().unwrap().to_owned());
    let updated = command(
        &env,
        LibraryCommand::Save {
            document: next,
            previous,
        },
    )
    .unwrap();
    assert_eq!(updated[0]["upstream"]["commit"], "b".repeat(40));
}

#[test]
fn placement_is_explicit_and_a_local_change_blocks_an_update() {
    let (_root, env) = home();
    let mut delivery = Delivery {
        document: skill(),
        agent: AgentId::Codex,
        baseline: None,
    };
    let place = Placement {
        item: delivery.document.item.clone(),
        agent: delivery.agent,
    };
    let path = env.home.join(".codex/skills/notes/SKILL.md");
    let plan = delivery.preview(&env).unwrap();
    assert!(!path.exists());
    assert!(delivery.apply(&env, "wrong").is_err());
    let receipt = delivery.apply(&env, &plan.stamp).unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        delivery.document.files["SKILL.md"]
    );
    assert!(!env.home.join(".fx/skills/notes").exists());
    assert!(delivery.preview(&env).is_err());
    let Presence::Present { digest } = check(&env, &[place]).pop().unwrap() else {
        panic!()
    };
    delivery.baseline = Some(digest);
    delivery
        .document
        .files
        .get_mut("SKILL.md")
        .unwrap()
        .push_str(" Updated.");
    let plan = delivery.preview(&env).unwrap();
    fs::write(&path, "Local changes").unwrap();
    assert!(delivery.apply(&env, &plan.stamp).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), "Local changes");
    assert!(repair::undo(&env, &receipt.id).is_err());
}

#[test]
fn instructions_undo_and_refuse_managed_or_unreviewed_paths() {
    let (_root, env) = home();
    let delivery = Delivery {
        document: Document {
            item: Item::Instructions,
            files: BTreeMap::from([("AGENTS.md".into(), "Check tests".into())]),
            programs: BTreeSet::new(),
            upstream: None,
        },
        agent: AgentId::Fx,
        baseline: None,
    };
    let receipt = delivery
        .apply(&env, &delivery.preview(&env).unwrap().stamp)
        .unwrap();
    let path = env.home.join(".fx/AGENTS.md");
    assert_eq!(fs::read_to_string(&path).unwrap(), "Check tests");
    repair::undo(&env, &receipt.id).unwrap();
    assert!(!path.exists());
    std::os::unix::fs::symlink(env.home.join("untouched"), &path).unwrap();
    assert!(delivery.preview(&env).is_err());
    fs::write(env.home.join(".codex/AGENTS.override.md"), "Personal rules").unwrap();
    let codex = Delivery {
        agent: AgentId::Codex,
        ..delivery
    };
    assert!(codex.preview(&env).is_err());
}

#[test]
fn a_library_revision_never_silently_overwrites_another() {
    let (_root, env) = home();
    let save = |document, previous| command(&env, LibraryCommand::Save { document, previous });
    let mut doc = skill();
    let entries = save(doc.clone(), None).unwrap();
    let digest = entries[0]["digest"].as_str().unwrap();
    assert_eq!(
        command(
            &env,
            LibraryCommand::Read {
                item: doc.item.clone()
            }
        )
        .unwrap(),
        json!(doc)
    );
    assert_eq!(save(doc.clone(), Some(digest.to_owned())).unwrap(), entries);
    assert!(save(doc.clone(), None).is_err());
    doc.files.insert("../escape".into(), "x".into());
    assert!(save(doc.clone(), Some(digest.to_owned())).is_err());
    assert!(!env.home.join("escape").exists());
    let mut doc = skill();
    doc.files.insert("other.md".into(), "token=PRIVATE".into());
    assert!(save(doc, Some(digest.to_owned())).is_err());
    assert_eq!(command(&env, LibraryCommand::List).unwrap(), entries);
}
