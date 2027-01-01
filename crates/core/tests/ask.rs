//! Asking an agent for a repair, with a script in the place of the agent.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use nikothine_core::ask::{Proposal, Question, Spot, Stop, ask};
use nikothine_core::instructions::instructions;
use nikothine_core::repair::{Step, accept, history, undo};
use nikothine_core::{AgentId, Env, scan};
use tempfile::TempDir;

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        for name in ["mine", "other"] {
            home.write(
                &format!(".codex/skills/{name}/SKILL.md"),
                &format!("---\nname: {name}\ndescription: Does {name}.\n---\nUse the old tool.\n"),
            );
        }
        home.write(
            ".agents/skills/managed/SKILL.md",
            "---\nname: managed\ndescription: Does it.\n---\nUse the old tool.\n",
        );
        home.write(
            &format!("{}/managed.json", nikothine_core::DATA_DIR),
            r#"{"marker":".managed-by-kit"}"#,
        );
        home.write(".agents/skills/managed/.managed-by-kit", "x");
        home.write(".codex/AGENTS.md", "Use the old tool.\n");
        home.write(".codex/config.toml", "# mine\nmodel = \"x\"\n");
        home.write(".codex/auth.json", "SECRET-MARKER");
        home.write("bin/brew", "");
        home.tool("cat");
        home.tool("sleep");
        home
    }

    /// The agent runs with `PATH` set to `bin_dirs` only, so the fixture supplies the tools its scripts call.
    fn tool(&self, name: &str) {
        let host = ["/bin", "/usr/bin"]
            .into_iter()
            .map(|dir| PathBuf::from(dir).join(name))
            .find(|path| path.is_file())
            .unwrap_or_else(|| panic!("{name} is not installed"));
        self.write(
            &format!("bin/{name}"),
            &format!("#!/bin/sh\nexec '{}' \"$@\"\n", host.display()),
        );
        fs::set_permissions(
            self.path(&format!("bin/{name}")),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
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

    /// Stands in for Codex. It keeps what it was given in `seen`.
    fn agent(&self, script: &str) {
        self.write("bin/codex", &format!("#!/bin/sh\n{script}\n"));
        fs::set_permissions(self.path("bin/codex"), fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn answers(&self, json: &str) {
        self.write("answer", json);
        let [seen, answer] = [self.path("seen"), self.path("answer")];
        self.agent(&format!(
            "[ \"$1\" = --version ] && exit\ncat > '{}'\necho Here it is:\ncat '{}'",
            seen.display(),
            answer.display()
        ));
    }

    fn env(&self) -> Env {
        Env::new(self.path(""), vec![self.path("bin")])
    }

    fn ask_with(&self, spots: &[&str], stop: &Stop) -> anyhow::Result<Proposal> {
        let env = self.env();
        let scan = scan(&env);
        let spot = |path: &&str| Spot {
            path: self.path(path),
            line: None,
        };
        let question = Question {
            agent: AgentId::Codex,
            problem: "The old tool is gone.".into(),
            spots: spots.iter().map(spot).collect(),
            skills: vec!["mine".into(), "other".into(), "managed".into()],
            agents: vec![AgentId::Codex],
        };
        ask(
            &env,
            &scan,
            &instructions(&env, &scan, None),
            &question,
            stop,
        )
    }

    fn ask(&self, json: &str) -> Proposal {
        self.answers(json);
        let spots = [
            ".codex/skills/mine/SKILL.md",
            ".agents/skills/managed/SKILL.md",
        ];
        self.ask_with(&spots, &Stop::default()).unwrap()
    }
}

#[test]
fn a_proposal_changes_nothing_until_you_accept_it_and_can_be_undone() {
    let home = Home::new();
    let before = [
        ".codex/skills/mine/SKILL.md",
        ".codex/AGENTS.md",
        ".codex/config.toml",
    ];
    let texts = before.map(|p| home.read(p));
    let proposal = home.ask(
        r#"{"summary": "Name the new tool.",
            "replace": [
              {"path": "~/.codex/skills/mine/SKILL.md", "find": "old tool", "replace": "new tool"},
              {"path": "~/.codex/skills/mine/SKILL.md", "find": "Does mine", "replace": "Does it"},
              {"path": "~/.codex/AGENTS.md", "find": "old", "replace": "new"}],
            "turn_off": [{"skill": "other", "agent": "codex"}, {"skill": "managed", "agent": "codex"}],
            "commands": [{"command": "brew upgrade tool", "why": "Gets it."}]}"#,
    );
    assert_eq!(proposal.plan.refused, Vec::<String>::new());
    assert_eq!(
        (proposal.plan.steps.len(), proposal.plan.edits.len()),
        (5, 3)
    );
    assert_eq!(proposal.commands[0].command, "brew upgrade tool");
    assert_eq!(before.map(|p| home.read(p)), texts);

    let plan = proposal.plan;
    let receipt = accept(&home.env(), "problem", "Title", &plan.steps, &plan.stamp).unwrap();
    assert!(
        home.read(before[0])
            .contains("Does it.\n---\nUse the new tool.")
    );
    assert_eq!(home.read(before[1]), "Use the new tool.\n");
    let config = home.read(before[2]);
    assert!(
        config.contains("\"other\"") && config.contains("\"managed\""),
        "{config}"
    );
    undo(&home.env(), &receipt.id).unwrap();
    assert_eq!(before.map(|p| home.read(p)), texts);
}

#[test]
fn what_it_must_not_change_is_refused_with_the_reason() {
    let home = Home::new();
    let proposal = home.ask(
        r#"{"summary": "s",
            "replace": [
              {"path": "~/.agents/skills/managed/SKILL.md", "find": "old", "replace": "new"},
              {"path": "~/.codex/config.toml", "find": "x", "replace": "y"},
              {"path": "~/.codex/auth.json", "find": "S", "replace": "y"},
              {"path": "~/.codex/skills/mine/../../auth.json", "find": "S", "replace": "y"},
              {"path": "~/.codex/skills/mine/SKILL.md", "find": "absent", "replace": "y"},
              {"path": "~/.codex/skills/mine/SKILL.md", "find": "e", "replace": "y"}],
            "turn_off": [{"skill": "nobody", "agent": "codex"}],
            "commands": [{"command": "ls\nrm x", "why": ""}]}"#,
    );
    let refused = proposal.plan.refused.join("\n");
    assert_eq!(proposal.plan.refused.len(), 8, "{refused}");
    assert!(proposal.plan.edits.is_empty() && proposal.commands.is_empty());
    for why in [
        "the installer would put the old text back",
        "config.toml: it is not a skill or an instruction file",
        "the text to replace is not in the file",
        "the text to replace is there",
        &format!("no agent on {} has it", nikothine_core::THIS_MACHINE),
        "characters that you could not see",
    ] {
        assert!(refused.contains(why), "{why} is not in {refused}");
    }
    assert!(!refused.contains("SECRET-MARKER"));
}

#[test]
fn the_agent_gets_the_files_of_the_problem_and_no_others() {
    let home = Home::new();
    home.ask(r#"{"summary": "s"}"#);
    let seen = home.read("seen");
    assert!(seen.starts_with("The old tool is gone."));
    assert!(seen.contains("=== ~/.codex/skills/mine/SKILL.md (editable)\n---\nname: mine"));
    assert!(seen.contains("managed/SKILL.md (not editable, because the installer"));
    assert!(seen.contains("- other in \"codex\""));
    assert!(
        seen.contains(&format!(
            "Installers on {}: brew\n",
            nikothine_core::THIS_MACHINE
        )),
        "{seen}"
    );
    assert!(!seen.contains("SECRET-MARKER") && !seen.contains("name: other"));
    let secret = home.ask_with(&[".codex/auth.json"], &Stop::default());
    assert!(format!("{:#}", secret.unwrap_err()).contains("not part of the scan"));
}

#[test]
fn a_change_that_breaks_a_skill_is_put_back() {
    let home = Home::new();
    let path = home.path(".codex/skills/mine/SKILL.md");
    let text = home.read(".codex/skills/mine/SKILL.md");
    for (find, replace) in [
        ("description: Does", "description: a: b"),
        ("name: mine", "name: yours"),
    ] {
        let steps = [Step::Replace {
            path: path.clone(),
            find: find.into(),
            replace: replace.into(),
        }];
        let env = home.env();
        let scan = scan(&env);
        let files = instructions(&env, &scan, None);
        let stamp = nikothine_core::repair::plan(&env, &scan, &files, &steps).stamp;
        let error = accept(&env, "p", "t", &steps, &stamp).unwrap_err();
        assert!(
            format!("{error:#}").contains("nothing was changed"),
            "{error:#}"
        );
        assert_eq!(home.read(".codex/skills/mine/SKILL.md"), text);
    }
    assert!(history(&home.env()).unwrap().iter().all(|r| r.undone));
}

#[test]
fn an_old_proposal_is_refused() {
    let home = Home::new();
    let plan = home
        .ask(r#"{"summary": "s", "replace": [{"path": "~/.codex/AGENTS.md", "find": "old", "replace": "new"}]}"#)
        .plan;
    home.write(".codex/AGENTS.md", "Never use the old tool.\n");
    let error = accept(&home.env(), "p", "t", &plan.steps, &plan.stamp).unwrap_err();
    assert!(error.to_string().contains("changed since the preview"));
}

#[test]
fn a_failure_says_what_the_agent_said() {
    let home = Home::new();
    let fails = |script: &str| {
        home.agent(script);
        format!("{:#}", home.ask_with(&[], &Stop::default()).unwrap_err())
    };
    let error = fails("echo progress >&2; echo 'Error: Your weekly limit is reached.' >&2; exit 1");
    assert_eq!(error, "Codex stopped: Your weekly limit is reached");
    assert_eq!(
        fails("echo Sorry."),
        "Codex gave an answer that nikothine cannot use"
    );
}

#[test]
fn a_stop_ends_the_agent_and_what_it_started() {
    let home = Home::new();
    let pid = home.path("pid");
    home.agent(&format!(
        "[ \"$1\" = --version ] && exit\nsleep 60 &\necho $! > '{}'\nwait",
        pid.display()
    ));
    let stop = Arc::new(Stop::default());
    let other = stop.clone();
    let file = pid.clone();
    let start = Instant::now();
    let thread = std::thread::spawn(move || {
        while fs::read_to_string(&file)
            .unwrap_or_default()
            .trim()
            .is_empty()
        {
            std::thread::sleep(Duration::from_millis(20));
        }
        other.now();
    });
    let error = home.ask_with(&[], &stop).unwrap_err();
    thread.join().unwrap();
    assert_eq!(error.to_string(), "you stopped Codex");
    assert!(start.elapsed() < Duration::from_secs(20));
    let child = fs::read_to_string(&pid).unwrap();
    let alive = std::process::Command::new("/bin/kill")
        .args(["-0", child.trim()])
        .output();
    assert!(
        !alive.unwrap().status.success(),
        "the process it started still runs"
    );
}
