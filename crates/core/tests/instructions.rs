//! One made-up home folder for each finding.

use std::fs;
use std::path::Path;

use nikothine_core::instructions::{AgentInstructions, Instructions, instructions};
use nikothine_core::{AgentId, Env, Load, scan};
use tempfile::TempDir;

struct Home(TempDir);

impl Home {
    fn new() -> Self {
        let home = Home(tempfile::tempdir().unwrap());
        for folder in [
            ".claude",
            ".codex",
            ".grok",
            ".config/opencode",
            ".gemini/config",
            ".fx",
        ] {
            fs::create_dir_all(home.0.path().join(folder)).unwrap();
        }
        fs::create_dir_all(home.0.path().join("work/app/.git")).unwrap();
        home.write(".agents/AGENTS.md", &rules("shared"))
    }

    fn write(self, path: &str, text: &str) -> Self {
        let path = self.0.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
        self
    }

    fn link(self, path: &str, target: &str) -> Self {
        let link = self.0.path().join(path);
        std::os::unix::fs::symlink(self.0.path().join(target), link).unwrap();
        self
    }

    fn read(&self, folder: Option<&str>) -> Instructions {
        let env = Env::new(self.0.path(), Vec::new());
        let folder = folder.map(|f| self.0.path().join(f));
        instructions(&env, &scan(&env), folder.as_deref())
    }

    fn agent(&self, agent: AgentId, folder: Option<&str>) -> AgentInstructions {
        let all = self.read(folder).agents;
        all.into_iter().find(|a| a.agent == agent).unwrap()
    }

    /// Paths of the files an agent reads, in order.
    fn files(&self, agent: AgentId, folder: Option<&str>) -> Vec<String> {
        let home = self.0.path().canonicalize().unwrap();
        let short = |p: &Path| {
            let rest = p.strip_prefix(&home).or(p.strip_prefix(self.0.path()));
            rest.unwrap().display().to_string()
        };
        let files = self.agent(agent, folder).files;
        let loaded = files.iter().filter(|f| f.load == Load::Loaded);
        loaded.map(|f| short(&f.path)).collect()
    }

    fn findings(&self, agent: AgentId, folder: Option<&str>) -> Vec<&'static str> {
        let found = self.agent(agent, folder);
        let of_files = found.files.iter().flat_map(|f| &f.findings);
        of_files.chain(&found.findings).map(|f| f.rule).collect()
    }
}

/// Long enough that two equal texts are no accident.
fn rules(topic: &str) -> String {
    let lines = (1..=12).map(|n| format!("- Rule {n} about {topic}.\n"));
    lines.collect()
}

const APP: Option<&str> = Some("work/app");

#[test]
fn grok_loads_the_shared_rules_twice() {
    let copy = format!(
        "---\ndescription: d\nalwaysApply: true\n---\n\n{}",
        rules("shared")
    );
    let home = Home::new()
        .link(".grok/AGENTS.md", ".agents/AGENTS.md")
        .write(".cursor/rules/notes.mdc", &copy);
    assert_eq!(home.findings(AgentId::Grok, None), ["loads-twice"]);
    let off = home.write(".grok/config.toml", "[compat.cursor]\nrules = false");
    assert_eq!(off.files(AgentId::Grok, None), [".grok/AGENTS.md"]);
    assert!(off.findings(AgentId::Grok, None).is_empty());
}

#[test]
fn opencode_does_not_follow_the_imports_of_claude_code() {
    let home = Home::new().write(".claude/CLAUDE.md", "@~/.agents/AGENTS.md\n");
    assert_eq!(home.findings(AgentId::OpenCode, None), ["import-ignored"]);
    assert_eq!(
        home.files(AgentId::ClaudeCode, None),
        [".claude/CLAUDE.md", ".agents/AGENTS.md"]
    );
    assert!(home.findings(AgentId::ClaudeCode, None).is_empty());
    // With a file of its own, OpenCode leaves Claude Code's alone.
    let fixed = home.link(".config/opencode/AGENTS.md", ".agents/AGENTS.md");
    assert_eq!(
        fixed.files(AgentId::OpenCode, None),
        [".config/opencode/AGENTS.md"]
    );
    assert!(fixed.findings(AgentId::OpenCode, None).is_empty());
}

#[test]
fn an_ignored_import_is_fine_when_the_agent_has_the_text_anyway() {
    let home = Home::new()
        .link(".grok/AGENTS.md", ".agents/AGENTS.md")
        .write(".claude/CLAUDE.md", "@~/.agents/AGENTS.md\n");
    assert!(home.findings(AgentId::Grok, None).is_empty());
}

#[test]
fn fx_is_only_told_about_the_shared_rules_and_has_an_old_copy() {
    let source = ".agents/source.md";
    let old = rules("leading").replace("Rule 3 ", "Old rule 3 ");
    let home = Home::new().write(source, &rules("leading")).write(
        ".fx/AGENTS.md",
        &format!("{old}\nRead `~/.agents/AGENTS.md` first.\n"),
    );
    let expected = ["only-mentioned", "differs-from-source"];
    assert_eq!(home.findings(AgentId::Fx, None), expected);
    let fixed = home.write(".fx/AGENTS.md", &rules("leading"));
    assert!(fixed.findings(AgentId::Fx, None).is_empty());
    // An installer can put rules for one agent around the shared ones.
    let more = format!(
        "<!-- generated -->\n\n{}\n# Only for fx\n",
        rules("leading")
    );
    let more = fixed.write(".fx/AGENTS.md", &more);
    assert!(more.findings(AgentId::Fx, None).is_empty());
}

#[test]
fn shared_rules_can_refer_to_full_policy_for_specific_actions() {
    let full = ".agents/policy/AGENTS.md";
    let short = ".agents/short.md";
    let shared = format!(
        "# Short rules\n\nRun the tests before each commit. Before releases, deployments \
         or database changes, read the full policy in ~/{full}. Keep notes in the repository.\n"
    );
    let home = Home::new()
        .write(full, &rules("full policy"))
        .write(short, &shared)
        .link(".codex/AGENTS.md", short)
        .write(
            ".fx/AGENTS.md",
            &format!("<!-- generated -->\n\n{shared}\nKeep the plan up to date.\n"),
        );
    assert!(home.findings(AgentId::Codex, None).is_empty());
    assert!(home.findings(AgentId::Fx, None).is_empty());

    let pointer = home.write(".fx/AGENTS.md", &format!("Read `~/{full}` first.\n"));
    assert_eq!(pointer.findings(AgentId::Fx, None), ["only-mentioned"]);
    let required = pointer.write(
        ".fx/AGENTS.md",
        &format!("{shared}\nBefore doing any work, read `~/{full}`.\n"),
    );
    assert_eq!(required.findings(AgentId::Fx, None), ["only-mentioned"]);
}

#[test]
fn a_file_longer_than_the_agent_takes() {
    let home = Home::new().write("work/app/AGENTS.md", &"x".repeat(31_391));
    assert_eq!(home.findings(AgentId::Antigravity, APP), ["too-long"]);
    for agent in [AgentId::ClaudeCode, AgentId::Codex, AgentId::Fx] {
        assert!(home.findings(agent, APP).is_empty(), "{agent:?}");
    }
    let longer = home.write("work/app/AGENTS.md", &"x".repeat(33_000));
    assert_eq!(longer.findings(AgentId::Codex, APP), ["too-long-together"]);
}

#[test]
fn a_project_whose_two_files_disagree() {
    let rule = |home: &Home| -> Vec<&'static str> {
        home.read(APP).project.iter().map(|f| f.rule).collect()
    };
    let home = Home::new()
        .write("work/app/CLAUDE.md", "Use tabs.")
        .write("work/app/AGENTS.md", "Use spaces.");
    assert_eq!(rule(&home), ["project-disagrees"]);
    let imports = home.write("work/app/CLAUDE.md", "@AGENTS.md\n");
    assert!(rule(&imports).is_empty());
}

#[test]
fn which_project_files_each_agent_reads() {
    let home = Home::new()
        .write("work/AGENTS.md", "above the repository")
        .write("work/app/AGENTS.md", "root")
        .write("work/app/sub/CLAUDE.md", "sub")
        .write("work/app/sub/AGENTS.override.md", "override");
    let sub = Some("work/app/sub");
    let files = |agent| home.files(agent, sub);
    assert_eq!(files(AgentId::ClaudeCode), ["work/app/sub/CLAUDE.md"]);
    assert_eq!(
        files(AgentId::Codex),
        ["work/app/AGENTS.md", "work/app/sub/AGENTS.override.md"]
    );
    assert_eq!(
        files(AgentId::Grok),
        ["work/app/AGENTS.md", "work/app/sub/CLAUDE.md"]
    );
    assert_eq!(
        files(AgentId::OpenCode),
        [
            "work/app/sub/CLAUDE.md",
            "work/app/AGENTS.md",
            "work/AGENTS.md"
        ]
    );
    assert_eq!(files(AgentId::Antigravity), ["work/app/AGENTS.md"]);
    assert_eq!(files(AgentId::Fx), ["work/AGENTS.md", "work/app/AGENTS.md"]);
    // Without any CLAUDE.md, Claude Code reads AGENTS.md.
    let app = home.files(AgentId::ClaudeCode, APP);
    assert_eq!(app, ["work/AGENTS.md", "work/app/AGENTS.md"]);
}

#[test]
fn rules_folders() {
    let home = Home::new()
        .write(".claude/rules/deep/a.md", "always")
        .write(".claude/rules/b.md", "---\npaths: '*.ts'\n---\nsometimes")
        .write(
            ".gemini/config/rules/on.md",
            "---\ntrigger: always_on\n---\nx",
        )
        .write(".gemini/config/rules/off.md", "no trigger");
    let claude = home.agent(AgentId::ClaudeCode, None).files;
    let on_demand: Vec<bool> = claude.iter().map(|f| f.on_demand).collect();
    assert_eq!(on_demand, [true, false]);
    assert_eq!(
        home.files(AgentId::Antigravity, None),
        [".gemini/config/rules/on.md"]
    );
}

#[test]
fn the_output_never_holds_the_text() {
    let home = Home::new()
        .write(".codex/AGENTS.md", "SECRET-MARKER")
        .write(".claude/CLAUDE.md", "SECRET-MARKER @~/.agents/AGENTS.md");
    let json = serde_json::to_string(&home.read(None)).unwrap();
    assert!(json.contains(".codex/AGENTS.md"));
    assert!(!json.contains("SECRET-MARKER") && !json.contains("Rule 1"));
}
