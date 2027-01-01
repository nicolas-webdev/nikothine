//! For each rule, one skill that must trigger it and one that must not.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use nikothine_core::{AgentId, Colour, Env, scan};

/// Puts one skill in the shared folder, next to other files, and returns the rules it triggers.
fn rules(agent: AgentId, skill: &str, files: &[(&str, &str)]) -> BTreeSet<&'static str> {
    findings(agent, skill, files)
        .into_iter()
        .map(|f| f.0)
        .collect()
}

fn findings(
    agent: AgentId,
    skill: &str,
    files: &[(&str, &str)],
) -> Vec<(&'static str, Option<u32>, Colour)> {
    let home = tempfile::tempdir().unwrap();
    let write = |path: &str, text: &str| {
        let path = home.path().join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    for folder in [
        ".claude",
        ".codex",
        ".grok",
        ".config/opencode",
        ".gemini/config",
        ".fx",
    ] {
        fs::create_dir_all(home.path().join(folder)).unwrap();
    }
    write(".agents/skills/s/SKILL.md", skill);
    if agent == AgentId::ClaudeCode {
        write(".claude/skills/s/SKILL.md", skill);
    }
    for (path, text) in files {
        write(path, text);
    }
    let env = Env::new(home.path(), vec![home.path().join("bin")]);
    let scan = scan(&env);
    let is_ours = |path: &Path| path.ends_with("skills/s");
    let entry = scan
        .entries(agent)
        .find(|e| e.is_loaded() && is_ours(&e.path))
        .unwrap();
    let colour = entry.colour();
    entry
        .findings
        .iter()
        .map(|f| (f.rule, f.line, colour))
        .collect()
}

fn skill(fields: &str, body: &str) -> String {
    format!("---\nname: s\ndescription: Does it.\n{fields}---\n{body}\n")
}

const ALL: [AgentId; 6] = AgentId::ALL;

#[test]
fn a_plain_skill_is_green_everywhere() {
    let text = skill(
        "license: MIT\nargument-hint: '[x]'\n",
        "Costs $5. Run `git status`. Prose about `!` and `x`, and 50% !`, `.",
    );
    for agent in ALL {
        assert_eq!(rules(agent, &text, &[]), BTreeSet::new(), "{agent:?}");
    }
}

#[test]
fn no_description() {
    let text = "---\nname: s\n---\nText";
    assert!(rules(AgentId::OpenCode, text, &[]).contains("no-description"));
    assert!(!rules(AgentId::Grok, text, &[]).contains("no-description"));
}

#[test]
fn long_frontmatter() {
    let fits = format!("x: {}\n", "a".repeat(3900));
    let too_long = format!("x: {}\n", "a".repeat(4100));
    assert!(rules(AgentId::Grok, &skill(&too_long, ""), &[]).contains("long-frontmatter"));
    assert!(!rules(AgentId::Grok, &skill(&fits, ""), &[]).contains("long-frontmatter"));
    assert!(rules(AgentId::OpenCode, &skill(&too_long, ""), &[]).is_empty());
}

#[test]
fn long_text() {
    let long = skill("", &"line\n".repeat(801));
    assert!(rules(AgentId::Antigravity, &long, &[]).contains("long-text"));
    assert!(rules(AgentId::Grok, &long, &[]).is_empty());
    let short = skill("", &"line\n".repeat(700));
    assert!(rules(AgentId::Antigravity, &short, &[]).is_empty());
}

#[test]
fn ignored_field_names_its_line() {
    let text = skill("context: fork\n", "");
    let expected = vec![("ignored-field", Some(4), Colour::Amber)];
    assert_eq!(findings(AgentId::Codex, &text, &[]), expected);
    assert!(rules(AgentId::ClaudeCode, &text, &[]).is_empty());
    let manual = skill("disable-model-invocation: true\n", "");
    assert!(rules(AgentId::Codex, &manual, &[]).contains("ignored-field"));
    assert!(rules(AgentId::Grok, &manual, &[]).is_empty());
    let automatic = skill("disable-model-invocation: false\n", "");
    assert!(rules(AgentId::Codex, &automatic, &[]).is_empty());
}

#[test]
fn shell_line() {
    let text = skill("", "Status: !`git status`");
    let expected = vec![("shell-line", Some(5), Colour::Amber)];
    assert_eq!(findings(AgentId::Grok, &text, &[]), expected);
    assert!(rules(AgentId::ClaudeCode, &text, &[]).is_empty());
}

#[test]
fn arguments() {
    let text = skill("", "Fix $ARGUMENTS now");
    assert!(rules(AgentId::Codex, &text, &[]).contains("arguments"));
    assert!(rules(AgentId::Grok, &text, &[]).is_empty());
}

#[test]
fn claude_variable() {
    let text = skill("", "Run ${CLAUDE_SKILL_DIR}/x.sh");
    assert!(rules(AgentId::OpenCode, &text, &[]).contains("claude-variable"));
    assert!(rules(AgentId::Grok, &text, &[]).is_empty());
    let with_fallback = skill("", "Run ${CLAUDE_SKILL_DIR:-.}/x.sh");
    assert!(rules(AgentId::OpenCode, &with_fallback, &[]).is_empty());
}

#[test]
fn missing_server_is_red_only_when_the_skill_is_about_it() {
    let mention = skill("", "Use mcp__my-notes__search if you can");
    let expected = vec![("missing-server", Some(5), Colour::Amber)];
    assert_eq!(findings(AgentId::Codex, &mention, &[]), expected);
    let about = "---\nname: s\ndescription: For the mcp__my-notes__* tools\n---\n";
    let expected = vec![("missing-server", Some(3), Colour::Red)];
    assert_eq!(findings(AgentId::Codex, about, &[]), expected);
    let config = (".codex/config.toml", "[mcp_servers.my_notes]\nurl = 'x'");
    assert!(rules(AgentId::Codex, about, &[config]).is_empty());
    // No file lists the servers that Claude Code gets from the account, so it is never judged.
    assert!(rules(AgentId::ClaudeCode, about, &[]).is_empty());
}

#[test]
fn claude_desktop_tool_is_not_an_opencode_requirement() {
    let desktop = "Use the session's task tracker. In the Claude desktop app, \
                   `mcp__ccd_turn__update_plan` asks for short items.";
    assert!(rules(AgentId::OpenCode, &skill("", desktop), &[]).is_empty());

    let body = format!("{desktop}\nIn OpenCode, use `mcp__ccd_turn__update_plan`.");
    let required = skill("", &body);
    let warning = [("missing-server", Some(6), Colour::Amber)];
    assert_eq!(findings(AgentId::OpenCode, &required, &[]), warning);

    let path = ".config/opencode/opencode.json";
    let enabled = r#"{"mcp":{"servers":{"ccd_turn":{"command":["tracker"]}}}}"#;
    assert!(rules(AgentId::OpenCode, &required, &[(path, enabled)]).is_empty());
    let disabled = r#"{"mcp":{"servers":{"ccd_turn":{"command":["tracker"],"disabled":true}}}}"#;
    assert_eq!(
        findings(AgentId::OpenCode, &required, &[(path, disabled)]),
        warning
    );
}

#[test]
fn missing_skill() {
    let text = skill("", "Then use the `other` skill.");
    let other = "---\nname: other\ndescription: d\n---\n";
    let elsewhere = (".claude/skills/other/SKILL.md", other);
    let shared = (".agents/skills/other/SKILL.md", other);
    assert!(rules(AgentId::Codex, &text, &[elsewhere]).contains("missing-skill"));
    assert!(rules(AgentId::Codex, &text, &[shared]).is_empty());
    // A name that no agent knows is probably just a word.
    assert!(rules(AgentId::Codex, &text, &[]).is_empty());
}

#[test]
fn missing_command() {
    let text = skill("allowed-tools: Bash(some-tool:*)\n", "");
    let expected = vec![("missing-command", Some(4), Colour::Amber)];
    assert_eq!(findings(AgentId::Codex, &text, &[]), expected);
    assert!(rules(AgentId::Codex, &text, &[("bin/some-tool", "")]).is_empty());
}

#[test]
fn foreign_folder() {
    let text = skill("", "Look in ~/.claude/projects");
    assert!(rules(AgentId::Codex, &text, &[]).contains("foreign-folder"));
    assert!(rules(AgentId::ClaudeCode, &text, &[]).is_empty());
    let several = skill("", "Look in ~/.claude/projects or ~/.codex/sessions");
    assert!(rules(AgentId::Grok, &several, &[]).is_empty());
}

#[test]
fn made_for_another() {
    let text = skill("compatibility: Claude Code only\n", "");
    assert!(rules(AgentId::Codex, &text, &[]).contains("made-for-another"));
    assert!(rules(AgentId::ClaudeCode, &text, &[]).is_empty());
    let needs = skill("compatibility: Requires git and jq\n", "");
    assert!(rules(AgentId::Codex, &needs, &[]).is_empty());
}
