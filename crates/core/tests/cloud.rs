//! Two Macs and one repository. A small script stands in for `gh` and keeps the repository in a
//! folder.

use std::collections::BTreeMap;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

use nikothine_core::cloud::{
    self, Ignored, Keep, Move, Place, SyncPlan, Synced, connect, connection, disconnect, preview,
    sync,
};
use nikothine_core::profiles::{self, Profile};
use nikothine_core::{AgentId, Effect, Env, repair, scan};
use tempfile::TempDir;

const GH: &str = r#"#!/bin/sh
# api [-X METHOD] [-H HEADER] PATH [--input -]
hub="$(dirname "$0")/../hub"; shift; method=GET; body=
while [ $# -gt 0 ]; do case "$1" in
  -X) method=$2; shift 2;; -H) shift 2;; --input) body=$(cat); shift 2;; *) path=$1; shift;;
esac; done
echo "$method $path" >> "$hub/log"
fail() { echo "gh: $1 (HTTP $2)" >&2; exit 1; }
[ -f "$hub/signed-out" ] && { echo "To get started with GitHub CLI, please run:  gh auth login" >&2; exit 4; }
repo() { echo "{\"full_name\":\"me/nikothine-settings\",\"private\":$(cat "$hub/private")}"; }
file="$hub/file"
case "$path" in
  */contents/server-sets.json) file="$hub/server-sets"; path="${path%/*}/nikothine.json";;
esac
sha() { shasum "$file" | cut -d' ' -f1; }
decode() { base64 -d 2>/dev/null || base64 -D; }
newest() { tac "$1" 2>/dev/null || tail -r "$1"; }
case "$method $path" in
  "GET user") echo '{"login":"me"}';;
  "GET repos/team/agent_rules.v2")
    [ -f "$hub/repo" ] && cat "$hub/repo" || echo '{"full_name":"team/agent_rules.v2","private":true,"default_branch":"trunk"}';;
  "GET repos/team/agent_rules.v2/git/trees/123abcd?recursive=1")
    version=abc
    [ -f "$hub/moved" ] && version=def
    echo '{"truncated":false,"tree":[
      {"path":"team notes/AGENTS.md","mode":"100644","size":22,"sha":"'$version'"},
      {"path":".cursor/rules/helper.mdc","mode":"100644","size":8,"sha":"abc"},
      {"path":"writing/SKILL.md","mode":"100644","size":100,"sha":"abc"},
      {"path":"link.md","mode":"120000","size":12,"sha":"abc"},
      {"path":"large.md","mode":"100644","size":600000,"sha":"abc"},
      {"path":"config.toml","mode":"100644","size":10,"sha":"abc"}
    ]}';;
  "GET repos/team/agent_rules.v2/git/blobs/abc") echo "Use the shared rules.";;
  "GET repos/team/agent_rules.v2/commits?path=team%20notes/AGENTS.md&per_page=50")
    echo '[{"sha":"123abcd","commit":{"message":"Update shared rules","committer":{"date":"2026-12-27T06:00:00Z"}}}]';;
  "GET repos/team/agent_rules.v2/pulls?state=open&head=team:nikothine/"*"&base=trunk")
    [ -f "$hub/pull" ] && echo '[{"number":42}]' || echo '[]';;
  "GET repos/team/agent_rules.v2/git/ref/heads/trunk") echo '{"object":{"sha":"123abcd"}}';;
  "POST repos/team/agent_rules.v2/git/refs") echo "$body" > "$hub/ref"; echo '{}';;
  "PUT repos/team/agent_rules.v2/contents/team%20notes/AGENTS.md") echo "$body" > "$hub/edit"; echo '{}';;
  "POST repos/team/agent_rules.v2/pulls") echo "$body" > "$hub/pull"; echo '{"number":42}';;
  "POST user/repos") echo "$body" > "$hub/made"; echo true > "$hub/private"; repo;;
  "GET repos/me/nikothine-settings") [ -f "$hub/private" ] || fail "Not Found" 404; repo;;
  "GET repos/me/nikothine-settings/contents/nikothine.json") [ -f "$file" ] || fail "Not Found" 404; cp "$file" "$hub/blob-$(sha)"; echo "{\"sha\":\"$(sha)\"}";;
  "GET repos/me/nikothine-settings/git/blobs/"*) if [ -f "$hub/blob-${path##*/}" ]; then cat "$hub/blob-${path##*/}"; else cat "$file"; fi;;
  "PUT repos/me/nikothine-settings/contents/nikothine.json")
    [ -f "$hub/race" ] && fail "is at 1 but expected 2" 409
    old=$(printf %s "$body" | sed -n 's/.*"sha":"\([0-9a-f]*\)".*/\1/p')
    [ -f "$file" ] && [ "$old" != "$(sha)" ] && fail "does not match" 409
    printf %s "$body" | sed -n 's/.*"content":"\([^"]*\)".*/\1/p' | decode > "$file"
    id=$(date +%s%N | cat - "$hub/log" | shasum | cut -d' ' -f1); cp "$file" "$hub/at-$id"
    said=$(printf %s "$body" | sed -n 's/.*"message":"\([^"]*\)".*/\1/p')
    echo "{\"sha\":\"$id\",\"commit\":{\"message\":\"$said\",\"committer\":{\"date\":\"2026-12-27T05:46:46Z\"}}}" >> "$hub/commits"; echo '{}';;
  "GET repos/me/nikothine-settings/commits?path=nikothine.json&per_page=50")
    [ -s "$hub/commits" ] || fail "Git Repository is empty." 409
    echo "[$(newest "$hub/commits" | paste -sd, -)]";;
  "GET repos/me/nikothine-settings/contents/nikothine.json?ref="*)
    old="$hub/at-${path##*=}"; [ -f "$old" ] || fail "Not Found" 404; id=$(shasum "$old" | cut -d' ' -f1); cp "$old" "$hub/blob-$id"; echo "{\"sha\":\"$id\"}";;
  *) fail "Not Found" 404;;
esac
"#;

struct World(TempDir);

struct Mac<'a>(&'a World, &'static str);

impl World {
    fn new() -> Self {
        let world = World(tempfile::tempdir().unwrap());
        for dir in ["hub", "bin", "one/.codex/skills", "two/.codex/skills"] {
            fs::create_dir_all(world.path(dir)).unwrap();
        }
        let gh = world.path("bin/gh");
        fs::write(&gh, GH).unwrap();
        fs::set_permissions(&gh, fs::Permissions::from_mode(0o755)).unwrap();
        world
    }

    fn path(&self, path: &str) -> PathBuf {
        self.0.path().canonicalize().unwrap().join(path)
    }

    fn macs(&self) -> (Mac<'_>, Mac<'_>) {
        (Mac(self, "one"), Mac(self, "two"))
    }

    fn file(&self) -> String {
        fs::read_to_string(self.path("hub/file")).unwrap()
    }
}

impl Mac<'_> {
    fn env(&self) -> Env {
        Env::new(self.0.path(self.1), vec![self.0.path("bin")])
    }

    fn path(&self, path: &str) -> PathBuf {
        self.0.path(self.1).join(path)
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.path(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn skill(&self, name: &str, text: &str) {
        let text = format!("---\nname: {name}\ndescription: d\n---\n{text}\n");
        self.write(&format!(".agents/skills/{name}/SKILL.md"), &text);
    }

    fn reads(&self, name: &str) -> Option<String> {
        fs::read_to_string(self.path(&format!(".agents/skills/{name}/SKILL.md"))).ok()
    }

    fn profile(&self, id: &str, name: &str, skills: &[&str]) {
        let profile = Profile {
            id: id.into(),
            name: name.into(),
            about: String::new(),
            skills: skills.iter().map(|s| s.to_string()).collect(),
        };
        profiles::save(&self.env(), profile).unwrap();
    }

    fn profiles(&self) -> BTreeMap<String, Vec<String>> {
        let all = profiles::list(&self.env()).unwrap();
        all.into_iter().map(|p| (p.name, p.skills)).collect()
    }

    fn plan(&self, keep: &Keep) -> SyncPlan {
        let env = self.env();
        preview(&env, &scan(&env), keep).unwrap()
    }

    fn sync(&self) -> Synced {
        self.sync_with(&Keep::new())
    }

    fn sync_with(&self, keep: &Keep) -> Synced {
        sync(&self.env(), keep, &self.plan(keep).stamp).unwrap()
    }

    fn is_done(&self) -> bool {
        let plan = self.plan(&Keep::new());
        plan.up.is_empty() && plan.down.is_empty() && plan.conflicts.is_empty()
    }
}

fn skills(plan: &[cloud::SyncStep]) -> Vec<(&str, Move)> {
    plan.iter().map(|s| (s.name.as_str(), s.step)).collect()
}

#[test]
fn profiles_reach_the_other_mac_and_each_change_and_removal_follows() {
    let world = World::new();
    let (one, two) = world.macs();
    assert_eq!(connection(&one.env()).unwrap().repo, None);
    let on = connect(&one.env(), false).unwrap();
    assert_eq!(on.repo.as_deref(), Some("me/nikothine-settings"));
    assert!(cloud::versions(&one.env()).unwrap().is_empty());
    let made = fs::read_to_string(world.path("hub/made")).unwrap();
    assert!(made.contains("\"private\":true"), "{made}");

    one.profile("", "Design", &["a", "b"]);
    assert!(
        !one.plan(&Keep::new()).quiet,
        "you see what the first sync sends"
    );
    assert!(one.sync().connection.last.is_some());
    assert!(one.is_done());

    two.profile("", "Writing", &["c"]);
    connect(&two.env(), false).unwrap();
    two.sync();
    one.sync();
    assert_eq!(one.profiles(), two.profiles());
    assert_eq!(one.profiles().len(), 2);

    one.profile("design", "Design work", &["a"]);
    let plan = one.plan(&Keep::new());
    assert!(plan.quiet);
    let [part] = &plan.up[0].parts[..] else {
        panic!("{plan:?}")
    };
    assert_eq!((part.name.as_str(), part.step), ("b", Move::Remove));
    one.sync();
    two.sync();
    assert_eq!(two.profiles()["Design work"], ["a"]);

    profiles::remove(&two.env(), "design").unwrap();
    assert!(!two.plan(&Keep::new()).quiet, "a removal needs a click");
    two.sync();
    one.sync();
    assert_eq!(one.profiles().len(), 1);
    // Off and on again, with nothing to move.
    disconnect(&one.env()).unwrap();
    connect(&one.env(), false).unwrap();
    assert!(one.plan(&Keep::new()).quiet);
    one.sync();
    // The same again is a new one, and not one that was removed.
    one.profile("", "Design", &["a"]);
    one.sync();
    two.sync();
    assert_eq!(two.profiles().len(), 2);
}

#[test]
fn a_profile_that_changed_on_both_macs_waits_for_your_choice() {
    let world = World::new();
    let (one, two) = world.macs();
    for mac in [&one, &two] {
        connect(&mac.env(), false).unwrap();
    }
    one.profile("", "Design", &["a"]);
    one.sync();
    two.sync();
    one.profile("design", "Design", &["a", "one"]);
    two.profile("design", "Design", &["a", "two"]);
    two.profile("", "Other", &["x"]);
    one.sync();

    let plan = two.plan(&Keep::new());
    assert_eq!(plan.conflicts.len(), 1);
    let parts = &plan.conflicts[0].parts;
    assert_eq!(parts.len(), 2);
    assert_eq!(parts[0].name, "one");
    assert_eq!(parts[0].step, Move::Remove);
    assert_eq!(parts[1].name, "two");
    assert_eq!(parts[1].step, Move::Add);
    let keep = Keep::from([(plan.conflicts[0].key.clone(), Place::Github)]);
    let chosen = two.plan(&keep);
    assert!(!chosen.quiet, "conflict choices must wait for confirmation");
    assert_eq!(&chosen.conflicts[0].parts, parts);
    assert_eq!(chosen.down[0].parts[0].step, Move::Add);
    assert!(!plan.quiet);
    // The rest does not wait for it.
    two.sync();
    assert_eq!(two.profiles()["Design"], ["a", "two"]);
    one.sync();
    assert_eq!(one.profiles()["Other"], ["x"]);
    assert_eq!(one.profiles()["Design"], ["a", "one"]);

    let key = plan.conflicts[0].key.clone();
    two.sync_with(&Keep::from([(key, Place::Github)]));
    assert_eq!(two.profiles(), one.profiles());
    assert!(two.is_done());
}

#[test]
fn your_skills_follow_with_a_preview_and_undo() {
    let world = World::new();
    let (one, two) = world.macs();
    one.skill("notes", "first");
    one.write(".agents/skills/notes/run.sh", "#!/bin/sh\n");
    let run = one.path(".agents/skills/notes/run.sh");
    fs::set_permissions(&run, fs::Permissions::from_mode(0o755)).unwrap();
    one.skill("private", "password: \"correct-horse-battery\"");
    for mac in [&one, &two] {
        connect(&mac.env(), true).unwrap();
    }
    let plan = one.plan(&Keep::new());
    assert_eq!(skills(&plan.up), [("notes", Move::Add)]);
    assert!(plan.left_out[0].starts_with("private: it may hold a secret"));
    one.sync();
    assert!(!world.file().contains("battery"));

    let plan = two.plan(&Keep::new());
    assert_eq!(plan.edits.len(), 1);
    assert!(!plan.quiet, "a skill comes only after a click");
    let shown: String = plan.edits[0]
        .lines
        .iter()
        .flat_map(|h| &h.lines)
        .map(|l| l.text.clone() + "\n")
        .collect();
    assert!(
        shown.contains("first") && shown.contains("run.sh, a program"),
        "{shown}"
    );
    two.sync();
    let run = two.path(".agents/skills/notes/run.sh").metadata().unwrap();
    assert_eq!(run.permissions().mode() & 0o777, 0o755);
    assert!(two.is_done());

    one.skill("notes", "second");
    one.write(".agents/skills/notes/more.md", "x");
    let parts = |all: &[cloud::SyncStep]| -> Vec<(String, Move)> {
        let parts = all.iter().flat_map(|s| &s.parts);
        parts.map(|p| (p.name.clone(), p.step)).collect()
    };
    let changed = [
        ("SKILL.md".to_string(), Move::Change),
        ("more.md".to_string(), Move::Add),
    ];
    assert_eq!(parts(&one.plan(&Keep::new()).up), changed);
    one.sync();
    assert_eq!(parts(&two.plan(&Keep::new()).down), changed);
    let done = two.sync();
    assert!(two.reads("notes").unwrap().contains("second"));
    repair::undo(&two.env(), &done.receipt.unwrap().id).unwrap();
    assert!(two.reads("notes").unwrap().contains("first"));
    let plan = two.plan(&Keep::new());
    assert!(
        plan.up[0].undone && !plan.quiet,
        "an undo never goes over the work of another Mac without a click"
    );
    two.sync();
    two.skill("notes", "third");
    let plan = two.plan(&Keep::new());
    assert!(!plan.up[0].undone && plan.quiet);
    two.skill("notes", "first");
    assert!(two.is_done());
    one.sync();
    assert!(one.reads("notes").unwrap().contains("first"));

    one.skill("other", "x");
    assert!(
        !one.plan(&Keep::new()).quiet,
        "a new skill leaves only after a click"
    );
    one.sync();
    two.sync();
    fs::remove_dir_all(one.path(".agents/skills/notes")).unwrap();
    assert!(!one.plan(&Keep::new()).quiet);
    one.sync();
    two.sync();
    assert_eq!(two.reads("notes"), None);
    assert!(
        two.path(&format!("{}/notes/SKILL.md", nikothine_core::TRASH_DIR))
            .is_file()
    );
}

#[test]
fn a_skill_that_changed_on_both_macs_waits_and_one_with_a_secret_is_not_deleted() {
    let world = World::new();
    let (one, two) = world.macs();
    for mac in [&one, &two] {
        connect(&mac.env(), true).unwrap();
    }
    one.skill("notes", "first");
    one.sync();
    two.sync();
    one.skill("notes", "from one");
    two.skill("notes", "from two");
    one.sync();
    let plan = two.plan(&Keep::new());
    assert!(plan.edits.is_empty() && plan.conflicts.len() == 1);
    assert_eq!(plan.conflicts[0].parts[0].name, "SKILL.md");
    assert_eq!(plan.conflicts[0].parts[0].step, Move::Change);
    let details = serde_json::to_string(&plan.conflicts).unwrap();
    assert!(!details.contains("from one") && !details.contains("from two"));
    two.sync_with(&Keep::from([("skill/notes".into(), Place::Mac)]));
    one.sync();
    assert!(one.reads("notes").unwrap().contains("from two"));

    one.skill("notes", "token = 'abcdefgh12345678'");
    let plan = one.plan(&Keep::new());
    assert!(plan.up.is_empty() && plan.left_out.len() == 1);
    one.sync();
    assert!(world.file().contains("from two"));
}

impl Mac<'_> {
    fn copy_in(&self, folder: &str, name: &str, text: &str) {
        let text = format!("---\nname: {name}\ndescription: d\n---\n{text}\n");
        self.write(&format!("{folder}/{name}/SKILL.md"), &text);
    }

    fn base(&self) -> serde_json::Value {
        let path = self.path(&format!("{}/cloud.json", nikothine_core::DATA_DIR));
        let known: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
        known["base"].clone()
    }

    /// The skill waits on both sides, whatever side you chose.
    fn leaves_out(&self, name: &str) {
        let key = format!("skill/{name}");
        let (base, remote) = (self.base(), self.0.file());
        for keep in [
            Keep::new(),
            Keep::from([(key.clone(), Place::Mac)]),
            Keep::from([(key.clone(), Place::Github)]),
        ] {
            let plan = self.plan(&keep);
            assert_eq!(
                plan.left_out,
                [format!(
                    "{name}: copies differ on {}",
                    nikothine_core::THIS_MACHINE
                )]
            );
            assert!(plan.up.is_empty() && plan.down.is_empty(), "{plan:?}");
            assert!(plan.conflicts.is_empty() && plan.edits.is_empty());
            assert!(!plan.remember);
            assert!(self.sync_with(&keep).receipt.is_none());
        }
        assert_eq!(self.base(), base);
        assert_eq!(self.0.file(), remote);
    }
}

#[test]
fn copies_that_differ_stay_out_of_sync_in_both_directions() {
    let world = World::new();
    let (one, two) = world.macs();
    for mac in [&one, &two] {
        connect(&mac.env(), true).unwrap();
    }
    one.skill("other", "x");
    one.sync();
    two.sync();

    // Before the first sync of this skill, and when only GitHub has it.
    one.skill("notes", "first");
    one.copy_in(".claude/skills", "notes", "second");
    one.leaves_out("notes");
    fs::remove_dir_all(one.path(".claude/skills/notes")).unwrap();
    one.sync();
    two.skill("notes", "mine");
    two.copy_in(".claude/skills", "notes", "also mine");
    two.leaves_out("notes");
    fs::remove_dir_all(two.path(".claude/skills/notes")).unwrap();
    fs::remove_dir_all(two.path(".agents/skills/notes")).unwrap();
    two.sync();
    assert!(one.base()["skill/notes"].is_string());

    // An edit of either copy here.
    one.copy_in(".claude/skills", "notes", "edited");
    one.leaves_out("notes");
    one.copy_in(".claude/skills", "notes", "first");
    one.skill("notes", "edited");
    one.leaves_out("notes");
    // Only another file of the folder differs.
    one.skill("notes", "first");
    one.write(".claude/skills/notes/more.md", "x");
    one.leaves_out("notes");
    fs::remove_file(one.path(".claude/skills/notes/more.md")).unwrap();

    // A change from GitHub waits, and comes once the copies agree again.
    one.copy_in(".claude/skills", "notes", "edited");
    two.skill("notes", "from two");
    two.sync();
    one.leaves_out("notes");
    assert!(one.reads("notes").unwrap().contains("first"));
    one.copy_in(".claude/skills", "notes", "first");
    assert_eq!(
        skills(&one.plan(&Keep::new()).down),
        [("notes", Move::Change)]
    );
    one.sync();

    // So does a change here.
    one.skill("notes", "from one");
    one.leaves_out("notes");
    one.copy_in(".claude/skills", "notes", "from one");
    assert_eq!(
        skills(&one.plan(&Keep::new()).up),
        [("notes", Move::Change)]
    );
    one.sync();
    two.sync();

    // And a deletion on GitHub.
    one.copy_in(".claude/skills", "notes", "edited");
    fs::remove_dir_all(two.path(".agents/skills/notes")).unwrap();
    two.sync();
    one.leaves_out("notes");
    assert!(one.reads("notes").unwrap().contains("from one"));
    one.copy_in(".claude/skills", "notes", "from one");
    assert_eq!(
        skills(&one.plan(&Keep::new()).down),
        [("notes", Move::Remove)]
    );
}

#[test]
fn copies_with_the_same_contents_sync_together() {
    let world = World::new();
    let (one, two) = world.macs();
    for mac in [&one, &two] {
        connect(&mac.env(), true).unwrap();
    }
    let twin = ".claude/skills/notes/SKILL.md";
    let read = || fs::read_to_string(one.path(twin)).ok();
    one.skill("notes", "first");
    one.copy_in(".claude/skills", "notes", "first");
    one.write(".claude/skills/notes/.DS_Store", "finder");
    // A link to the same folder and a deleted copy are no other versions.
    fs::create_dir_all(one.path(".grok/skills")).unwrap();
    std::os::unix::fs::symlink(
        one.path(".agents/skills/notes"),
        one.path(".grok/skills/notes"),
    )
    .unwrap();
    one.copy_in(".claude/skills/.trash/1", "notes", "old");
    let plan = one.plan(&Keep::new());
    assert!(plan.left_out.is_empty(), "{plan:?}");
    assert_eq!(skills(&plan.up), [("notes", Move::Add)]);
    one.sync();
    two.sync();
    assert!(one.is_done());

    two.skill("notes", "second");
    two.sync();
    let done = one.sync();
    assert!(one.reads("notes").unwrap().contains("second"));
    assert!(read().unwrap().contains("second"));
    assert!(one.is_done() && one.plan(&Keep::new()).left_out.is_empty());
    repair::undo(&one.env(), &done.receipt.unwrap().id).unwrap();
    assert!(read().unwrap().contains("first"));
    one.sync();
    two.sync();

    fs::remove_dir_all(two.path(".agents/skills/notes")).unwrap();
    two.sync();
    one.sync();
    assert_eq!((one.reads("notes"), read()), (None, None));
    assert!(one.is_done());
}

#[test]
fn ignored_problems_follow_without_a_question() {
    let world = World::new();
    let (one, two) = world.macs();
    let problem = |key: &str, cell: &str| Ignored {
        key: key.into(),
        effect: Effect::Limits,
        agents: vec![AgentId::Codex],
        cells: vec![cell.into()],
    };
    for mac in [&one, &two] {
        connect(&mac.env(), false).unwrap();
        mac.sync();
    }
    cloud::save_ignored(&one.env(), &[problem("a", "x/codex")]).unwrap();
    cloud::save_ignored(
        &two.env(),
        &[problem("a", "y/codex"), problem("b", "x/codex")],
    )
    .unwrap();
    one.sync();
    let plan = two.plan(&Keep::new());
    assert!(plan.quiet && plan.conflicts.is_empty());
    two.sync();
    one.sync();
    assert_eq!(cloud::ignored(&one.env()).unwrap().len(), 2);
    assert!(one.is_done() && two.is_done());
}

#[test]
fn a_file_that_leads_out_of_the_folder_or_is_damaged_changes_nothing() {
    let world = World::new();
    let (one, _) = world.macs();
    connect(&one.env(), true).unwrap();
    let file = |skills: &str| format!(r#"{{"nikothine": 1, "skills": {{{skills}}}}}"#);
    let main = r#""SKILL.md": "---\nname: x\n---\n""#;
    for bad in [
        format!(r#""evil": {{"files": {{{main}, "../../x": "y"}}}}"#),
        format!(r#""../evil": {{"files": {{{main}}}}}"#),
        format!(r#""evil": {{"files": {{{main}, ".git/config": "y"}}}}"#),
        r#""evil": {"files": {"a": "y"}}"#.to_string(),
    ] {
        fs::write(world.path("hub/file"), file(&bad)).unwrap();
        let plan = one.plan(&Keep::new());
        assert!(plan.edits.is_empty() && plan.down.is_empty(), "{bad}");
        assert_eq!(plan.left_out.len(), 1, "{bad}");
        // It is not this Mac's to delete.
        assert!(plan.up.is_empty());
    }
    for bad in ["{", "[]", r#"{"nikothine": 3}"#] {
        fs::write(world.path("hub/file"), bad).unwrap();
        let env = one.env();
        assert!(preview(&env, &scan(&env), &Keep::new()).is_err(), "{bad}");
        assert_eq!(world.file(), bad);
    }
}

#[test]
fn nothing_goes_to_a_public_repository_or_over_the_sync_of_another_mac() {
    let world = World::new();
    let (one, _) = world.macs();
    connect(&one.env(), false).unwrap();
    one.profile("", "Design", &["a"]);
    let env = one.env();
    let keep = Keep::new();
    let stamp = one.plan(&keep).stamp;

    fs::write(world.path("hub/race"), "").unwrap();
    let error = sync(&env, &keep, &stamp).unwrap_err();
    assert!(
        error.to_string().contains(if cfg!(target_os = "macos") {
            "another Mac"
        } else {
            "another machine"
        }),
        "{error}"
    );
    fs::remove_file(world.path("hub/race")).unwrap();

    fs::write(world.path("hub/private"), "false").unwrap();
    let error = sync(&env, &keep, &stamp).unwrap_err();
    assert!(error.to_string().contains("public"), "{error}");
    assert!(connect(&env, false).is_err());
    assert!(!world.path("hub/file").exists());
    fs::write(world.path("hub/private"), "true").unwrap();

    fs::write(world.path("hub/signed-out"), "").unwrap();
    let error = sync(&env, &keep, &stamp).unwrap_err();
    assert!(error.to_string().contains("gh auth login"), "{error}");
    fs::remove_file(world.path("hub/signed-out")).unwrap();

    one.profile("design", "Design", &["b"]);
    let error = sync(&env, &keep, &stamp).unwrap_err();
    assert!(error.to_string().contains("since the preview"), "{error}");
    disconnect(&env).unwrap();
    assert!(preview(&env, &scan(&env), &keep).is_err());
}

#[test]
fn an_older_version_comes_back_through_a_sync_that_you_see_first() {
    let world = World::new();
    let (one, _) = world.macs();
    let env = one.env();
    connect(&env, true).unwrap();
    one.skill("mine", "first");
    one.profile("", "Design", &["a"]);
    one.sync();
    one.skill("mine", "second");
    one.profile("", "Later", &["b"]);
    one.sync();

    let all = cloud::versions(&env).unwrap();
    let about: Vec<&str> = all.iter().map(|v| v.about.as_str()).collect();
    assert_eq!(
        about,
        [
            "Add profile Later, change skill mine",
            "Add profile Design, add skill mine"
        ]
    );

    cloud::restore(&env, &all[1].id).unwrap();
    // Only GitHub changed so far.
    assert!(one.reads("mine").unwrap().contains("second"));
    let plan = one.plan(&Keep::new());
    assert!(!plan.quiet && plan.up.is_empty() && plan.conflicts.is_empty());
    assert_eq!(plan.down.len(), 2);
    one.sync();
    assert!(one.reads("mine").unwrap().contains("first"));
    assert_eq!(one.profiles().into_keys().collect::<Vec<_>>(), ["Design"]);

    // The version you left is still there, so this can be taken back too.
    let all = cloud::versions(&env).unwrap();
    assert_eq!(all.len(), 3);
    assert!(all[0].about.starts_with("Go back to version "));
    cloud::restore(&env, &all[1].id).unwrap();
    one.sync();
    assert!(one.reads("mine").unwrap().contains("second"));

    for bad in ["", "main", "../x", "abc123"] {
        assert!(cloud::restore(&env, bad).is_err(), "{bad}");
    }
}

#[test]
fn protected_download_blocks_related_upload_before_writing() {
    let world = World::new();
    let (one, two) = world.macs();
    let file = ".codex/AGENTS.md";
    one.write(file, "shared rules");
    cloud::configure(&one.env(), false, true, false).unwrap();
    one.sync();
    cloud::configure(&two.env(), false, true, false).unwrap();
    two.profile("", "Local", &[]);
    let plan = two.plan(&Keep::new());
    assert!(!plan.edits.is_empty() && !plan.up.is_empty());
    let before = world.file();
    let protected = std::collections::BTreeSet::from([file.to_string()]);
    repair::protection::save(&two.env(), &Default::default(), &protected).unwrap();
    let err = sync(&two.env(), &Keep::new(), &plan.stamp).unwrap_err();
    assert!(err.to_string().contains("is protected"));
    assert_eq!(world.file(), before);
    assert!(!two.path(file).exists());
}

#[test]
fn personal_rules_require_consent_and_follow_edits_conflicts_deletions_and_undo() {
    let world = World::new();
    let (one, two) = world.macs();
    let file = ".codex/AGENTS.md";
    one.write(file, "first");
    connect(&one.env(), false).unwrap();
    assert!(one.is_done());
    fs::write(world.path("hub/file"), r#"{"nikothine":1,"profiles":[]}"#).unwrap();
    cloud::configure(&one.env(), false, true, false).unwrap();
    let plan = one.plan(&Keep::new());
    assert_eq!(plan.instructions[file], "first");
    assert!(!plan.quiet);
    one.write(file, "second");
    assert!(sync(&one.env(), &Keep::new(), &plan.stamp).is_err());
    one.sync();
    let saved: serde_json::Value = serde_json::from_str(&world.file()).unwrap();
    assert_eq!(saved["nikothine"], 2);
    assert_eq!(saved["instructions"][file], "second");
    nikothine_core::profiles::setup::for_transfer(&world.file())
        .map(|s| assert!(!s.contains("second")))
        .unwrap();
    connect(&two.env(), false).unwrap();
    two.profile("", "Local", &[]);
    two.sync();
    assert!(!two.path(file).exists());
    assert!(world.file().contains("second"));
    cloud::configure(&two.env(), false, true, false).unwrap();
    let plan = two.plan(&Keep::new());
    assert!(!plan.quiet && plan.edits.len() == 1);
    two.sync();
    assert_eq!(fs::read_to_string(two.path(file)).unwrap(), "second");
    one.write(file, "one changed");
    two.write(file, "two changed");
    one.sync();
    let plan = two.plan(&Keep::new());
    assert_eq!(plan.conflicts[0].key, "instruction/.codex/AGENTS.md");
    two.sync_with(&Keep::from([(
        plan.conflicts[0].key.clone(),
        Place::Github,
    )]));
    assert_eq!(fs::read_to_string(two.path(file)).unwrap(), "one changed");
    fs::remove_file(one.path(file)).unwrap();
    one.sync();
    let gone = two.sync().receipt.unwrap();
    assert!(!two.path(file).exists());
    repair::undo(&two.env(), &gone.id).unwrap();
    assert_eq!(fs::read_to_string(two.path(file)).unwrap(), "one changed");
    two.sync();
    one.sync();
    fs::remove_file(one.path(file)).unwrap();
    fs::remove_file(two.path(file)).unwrap();
    two.sync();
    assert!(one.plan(&Keep::new()).remember);
    one.sync();
    one.write(file, "one changed");
    assert_eq!(one.plan(&Keep::new()).up[0].step, Move::Add);
}

#[test]
fn generated_files_secrets_and_links_never_move_in_either_direction() {
    let world = World::new();
    let (one, two) = world.macs();
    let kit = "agent-kit/rules/AGENTS.md";
    one.write(
        &format!("{}/managed.json", nikothine_core::DATA_DIR),
        r#"{"paths": ["agent-kit", ".fx/AGENTS.md", ".claude/CLAUDE.md", ".codex/AGENTS.md"], "skills": ["mine"]}"#,
    );
    one.write(kit, "owned");
    one.skill("mine", "installed");
    one.write(".fx/AGENTS.md", "generated");
    one.write(".claude/CLAUDE.md", "imports");
    one.write(".claude/rules/mine.md", "personal");
    one.write(".claude/rules/private.md", "password: tiny");
    one.write(".codex/AGENTS.md", "Authorization: Bearer hidden");
    cloud::configure(&one.env(), true, true, false).unwrap();
    let plan = one.plan(&Keep::new());
    assert_eq!(skills(&plan.up), [(".claude/rules/mine.md", Move::Add)]);
    assert!(!serde_json::to_string(&plan).unwrap().contains("tiny"));
    one.sync();
    for value in ["generated", "imports", "owned", "tiny", "hidden"] {
        assert!(!world.file().contains(value));
    }
    two.write("outside/mine.md", "unchanged");
    fs::create_dir_all(two.path(".claude")).unwrap();
    std::os::unix::fs::symlink(two.path("outside"), two.path(".claude/rules")).unwrap();
    cloud::configure(&two.env(), false, true, false).unwrap();
    assert!(two.plan(&Keep::new()).edits.is_empty());
    two.sync();
    assert_eq!(
        fs::read_to_string(two.path("outside/mine.md")).unwrap(),
        "unchanged"
    );
    for bad in [
        ".claude/rules/../../bad.md",
        ".codex/config.toml",
        "/tmp/file",
        ".claude/rules/.git/a.md",
    ] {
        let data = serde_json::json!({"nikothine":2,"instructions":{bad:"untrusted"}});
        fs::write(world.path("hub/file"), data.to_string()).unwrap();
        assert!(preview(&one.env(), &scan(&one.env()), &Keep::new()).is_err());
    }
}

#[test]
fn mcp_is_a_separate_list_per_mac_with_no_settings_or_connection_data() {
    let world = World::new();
    let (one, two) = world.macs();
    let settings = ".codex/config.toml";
    one.write(
        settings,
        r#"[mcp_servers.calendar]
url = "https://user:secret@host/token?key=private"
http_headers = {Authorization = "hidden"}
[mcp_servers.notes]
command = "/bin/secret"
args = ["private"]
env = {KEY = "hidden"}
enabled = false"#,
    );
    let id = cloud::configure(&one.env(), false, false, true)
        .unwrap()
        .inventory
        .unwrap();
    assert!(!one.plan(&Keep::new()).quiet);
    one.sync();
    let first = cloud::versions(&one.env()).unwrap()[0].id.clone();
    let saved: serde_json::Value = serde_json::from_str(&world.file()).unwrap();
    assert_eq!(
        saved["mcp"][&id],
        serde_json::json!([
            {"agent":"codex","name":"calendar","on":true},
            {"agent":"codex","name":"notes","on":false}
        ])
    );
    for value in [
        "secret",
        "host",
        "private",
        "hidden",
        "KEY",
        "Authorization",
        "config.toml",
    ] {
        assert!(!world.file().contains(value));
    }
    let other = cloud::configure(&two.env(), false, false, true)
        .unwrap()
        .inventory
        .unwrap();
    assert_ne!(id, other);
    two.sync();
    assert!(!two.path(settings).exists());
    assert_eq!(two.plan(&Keep::new()).mcp[&id].len(), 2);
    two.write(settings, "[mcp_servers.local]\ncommand='hidden'");
    two.sync();
    one.write(settings, "[mcp_servers.notes]\ncommand='private'");
    one.sync();
    assert!(world.file().contains("local") && !world.file().contains("calendar"));
    cloud::restore(&one.env(), &first).unwrap();
    assert_eq!(one.plan(&Keep::new()).mcp[&id].len(), 2);
    assert!(!one.plan(&Keep::new()).quiet);
    assert!(
        !fs::read_to_string(one.path(settings))
            .unwrap()
            .contains("calendar")
    );
}

#[test]
fn edits_start_from_the_shared_source_and_only_make_a_reviewed_pull_request() {
    use base64::Engine;
    use cloud::shared;
    let world = World::new();
    let (one, _) = world.macs();
    let repo = "team/agent_rules.v2";
    let path = "team notes/AGENTS.md";
    let env = one.env();
    assert!(connection(&env).unwrap().repo.is_none());
    for bad in ["team/..", "a/b/c", "org/name?ref=a", "/repo", "me/%2e"] {
        assert!(shared::paths(&env, bad).is_err());
    }
    for bad in ["../note.md", "/note.md", "a?b.md", "a#b.md", "install.sh"] {
        assert!(shared::source(&env, repo, bad).is_err());
    }
    assert!(!world.path("hub/log").exists());
    assert_eq!(
        shared::paths(&env, repo).unwrap(),
        [".cursor/rules/helper.mdc", path, "writing/SKILL.md"]
    );
    assert!(shared::source(&env, repo, "link.md").is_err());
    let source = shared::source(&env, repo, path).unwrap();
    assert_eq!(source.history[0].about, "Update shared rules");
    let mut draft = source.draft;
    assert_eq!(draft.text, "Use the shared rules.\n");
    assert_eq!(draft.base, "trunk");
    let installed = ".codex/AGENTS.md";
    one.write(installed, "installed copy");
    draft.text = "Revised rules.\n".into();
    let review = shared::preview(&env, &draft).unwrap();
    assert_eq!(review.lines[0].lines.len(), 2);
    draft.text = "password=hidden".into();
    assert!(shared::preview(&env, &draft).is_err());
    assert!(shared::propose(&env, &draft, &review.stamp).is_err());
    draft.text = "Revised rules.\n".into();
    for (name, private, base) in [
        (repo, false, "trunk"),
        ("new/place", true, "trunk"),
        (repo, true, "main"),
    ] {
        let metadata =
            serde_json::json!({"full_name":name,"private":private,"default_branch":base});
        fs::write(world.path("hub/repo"), metadata.to_string()).unwrap();
        assert!(shared::propose(&env, &draft, &review.stamp).is_err());
    }
    fs::remove_file(world.path("hub/repo")).unwrap();
    fs::write(world.path("hub/moved"), "").unwrap();
    assert!(shared::propose(&env, &draft, &review.stamp).is_err());
    fs::remove_file(world.path("hub/moved")).unwrap();
    assert!(!world.path("hub/ref").exists());
    for _ in 0..2 {
        assert_eq!(
            shared::propose(&env, &draft, &review.stamp).unwrap(),
            "https://github.com/team/agent_rules.v2/pull/42"
        );
    }
    let read = |name| -> serde_json::Value {
        serde_json::from_slice(&fs::read(world.path(name)).unwrap()).unwrap()
    };
    let edit = read("hub/edit");
    let branch = edit["branch"].as_str().unwrap();
    assert!(branch.starts_with("nikothine/"));
    assert_eq!(edit["sha"], "abc");
    assert_eq!(read("hub/ref")["ref"], format!("refs/heads/{branch}"));
    assert_eq!(read("hub/ref")["sha"], "123abcd");
    assert_eq!(read("hub/pull")["head"], branch);
    assert_eq!(read("hub/pull")["base"], "trunk");
    assert_eq!(
        base64::engine::general_purpose::STANDARD
            .decode(edit["content"].as_str().unwrap())
            .unwrap(),
        draft.text.as_bytes()
    );
    let log = fs::read_to_string(world.path("hub/log")).unwrap();
    assert_eq!(
        log.matches("POST repos/team/agent_rules.v2/pulls").count(),
        1
    );
    assert!(!log.contains("Revised rules") && !log.contains("nikothine-settings"));
    assert_eq!(
        fs::read_to_string(one.path(installed)).unwrap(),
        "installed copy"
    );
}

#[test]
fn portable_server_sets_use_separate_private_file_and_recheck_the_reviewed_version() {
    use cloud::server_sets::{Upload, exchange};
    use serde_json::json;
    let world = World::new();
    let (a, b) = world.macs();
    let repo = "me/nikothine-settings";
    let fetch =
        |mac: &Mac<'_>| serde_json::to_value(exchange(&mac.env(), repo, None).unwrap()).unwrap();
    let upload = |name: &str, version: &str| -> Upload {
        serde_json::from_value(json!({"version":version, "set":{"name":name,"choices":[{"agent":"codex","name":"docs","identity":"a".repeat(64),"on":true}]}})).unwrap()
    };
    assert!(exchange(&a.env(), repo, None).is_err());
    connect(&a.env(), false).unwrap();
    connect(&b.env(), false).unwrap();
    assert_eq!(fetch(&a), json!({"version":"","sets":[]}));
    assert!(
        exchange(&a.env(), repo, Some(upload("Work", "")))
            .unwrap()
            .is_none()
    );
    let remote = fetch(&b);
    assert_eq!(remote["sets"][0]["name"], "Work");
    assert!(exchange(&b.env(), repo, Some(upload("Other", ""))).is_err());
    let version = remote["version"].as_str().unwrap();
    assert!(
        exchange(
            &a.env(),
            repo,
            Some(upload("https://private.invalid", version))
        )
        .is_err()
    );
    exchange(&b.env(), repo, Some(upload("Other", version))).unwrap();
    let both = fetch(&a);
    assert_eq!(both["sets"].as_array().unwrap().len(), 2);
    assert!(!world.path("hub/file").exists());
    fs::write(world.path("hub/private"), "false").unwrap();
    assert!(exchange(&a.env(), repo, None).is_err());
    assert!(
        exchange(
            &a.env(),
            repo,
            Some(upload("Work", both["version"].as_str().unwrap()))
        )
        .is_err()
    );
}
