//! Made-up logs for each agent. Every one of them holds a secret that must not reach the database.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

use nikothine_core::usage::{Count, Kind, Label, Store, Usage, usage};
use nikothine_core::{AgentId, Env, scan};
use tempfile::TempDir;

const SECRET: &str = "SECRET-MARKER-5a1f";

fn home() -> TempDir {
    let home = tempfile::tempdir().unwrap();
    for name in ["a", "b"] {
        let text = format!("---\nname: {name}\ndescription: d\n---\n");
        write(
            home.path(),
            &format!(".agents/skills/{name}/SKILL.md"),
            &text,
        );
    }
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
    home
}

fn write(home: &Path, path: &str, text: &str) {
    let path = home.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn append(home: &Path, path: &str, text: &str) {
    let mut file = OpenOptions::new()
        .append(true)
        .open(home.join(path))
        .unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn read(home: &Path) -> Usage {
    let env = Env::new(home, Vec::new());
    usage(&env, &scan(&env)).unwrap()
}

fn count(home: &Path, agent: AgentId, skill: &str) -> Count {
    let usage = read(home);
    let found = usage.agents.iter().find(|a| a.agent == agent).unwrap();
    found.skills.get(skill).cloned().unwrap_or_default()
}

fn claude_call(id: &str, skill: &str) -> String {
    format!(
        r#"{{"type":"assistant","sessionId":"s1","cwd":"/work","timestamp":"2026-12-26T10:00:00.000Z","message":{{"content":[{{"type":"text","text":"{SECRET}"}},{{"type":"tool_use","id":"{id}","name":"Skill","input":{{"skill":"{skill}","args":"{SECRET}"}}}}]}}}}"#
    ) + "\n"
}

fn claude_typed(id: &str, text: &str) -> String {
    format!(
        r#"{{"type":"user","uuid":"{id}","sessionId":"s1","cwd":"/work","timestamp":"2026-12-26T11:00:00.000Z","message":{{"content":"{text}"}}}}"#
    ) + "\n"
}

#[test]
fn claude_code_counts_calls_and_typed_commands() {
    let home = home();
    let first = claude_call("t1", "a") + &claude_call("t2", "p:a");
    let typed = claude_typed("u1", &format!("<command-name>/a</command-name>{SECRET}"))
        + &claude_typed("u2", "<command-name>/model</command-name>")
        + &claude_typed("u3", "Look at <command-name>/a</command-name>");
    write(
        home.path(),
        ".claude/projects/p/1.jsonl",
        &(first.clone() + &typed),
    );
    // A resumed session starts with the earlier lines.
    write(
        home.path(),
        ".claude/projects/p/2.jsonl",
        &(first + &claude_call("t3", "a")),
    );
    let expected = Count {
        uses: 3,
        typed: 1,
        last_used: 1_798_282_800,
    };
    assert_eq!(count(home.path(), AgentId::ClaudeCode, "a"), expected);
    assert_eq!(
        count(home.path(), AgentId::ClaudeCode, "model"),
        Count::default()
    );
}

#[test]
fn later_runs_read_only_new_lines() {
    let home = home();
    let log = ".claude/projects/p/1.jsonl";
    write(home.path(), log, &claude_call("t1", "a"));
    let uses = || count(home.path(), AgentId::ClaudeCode, "a").uses;
    assert_eq!(uses(), 1);
    // The agent is still writing this line.
    let line = claude_call("t2", "a");
    let (start, end) = line.split_at(60);
    append(home.path(), log, start);
    assert_eq!(uses(), 1);
    append(home.path(), log, end);
    assert_eq!(uses(), 2);
    // The log is gone, and the counts stay.
    fs::remove_file(home.path().join(log)).unwrap();
    assert_eq!(uses(), 2);
}

fn codex_log(session: &str, calls: &[(&str, &str)]) -> String {
    let meta = format!(
        r#"{{"timestamp":"2026-12-26T10:00:00Z","type":"session_meta","payload":{{"id":"{session}","cwd":"/work"}}}}"#
    );
    let calls = calls.iter().map(|(id, input)| {
        format!(
            r#"{{"timestamp":"2026-12-26T10:00:01Z","type":"response_item","payload":{{"type":"custom_tool_call","call_id":"{id}","name":"exec","input":"{input} {SECRET}"}}}}"#
        )
    });
    let lines: Vec<String> = std::iter::once(meta).chain(calls).collect();
    lines.join("\n") + "\n"
}

#[test]
fn codex_counts_sessions_that_read_the_file() {
    let home = home();
    let calls = [
        ("c1", "sed -n 1,50p ~/.agents/skills/a/SKILL.md"),
        ("c2", "sed -n 50,99p ~/.agents/skills/a/SKILL.md"),
        ("c3", "*** Begin Patch ~/.agents/skills/b/SKILL.md"),
        (
            "c4",
            "wc 1/SKILL.md 2/SKILL.md 3/SKILL.md 4/SKILL.md 5/SKILL.md b/SKILL.md",
        ),
    ];
    write(
        home.path(),
        ".codex/sessions/x/1.jsonl",
        &codex_log("s1", &calls),
    );
    // A fork repeats the calls of its parent.
    write(
        home.path(),
        ".codex/sessions/x/2.jsonl",
        &codex_log("s2", &calls),
    );
    let packed = codex_log("s3", &[("c9", "cat ~/.agents/skills/a/SKILL.md")]);
    let packed = zstd::encode_all(packed.as_bytes(), 0).unwrap();
    let archive = home.path().join(".codex/archived_sessions/3.jsonl.zst");
    fs::create_dir_all(archive.parent().unwrap()).unwrap();
    fs::write(archive, packed).unwrap();
    assert_eq!(count(home.path(), AgentId::Codex, "a").uses, 2);
    assert_eq!(count(home.path(), AgentId::Codex, "b").uses, 0);
}

#[test]
fn grok_and_fx() {
    let home = home();
    let grok = format!(
        r#"{{"role":"assistant","message":{{"content":[{{"type":"tool_use","id":"g1","name":"Read","input":{{"path":"/x/a/SKILL.md"}}}},{{"type":"tool_use","id":"g2","name":"Write","input":{{"path":"/x/b/SKILL.md","text":"{SECRET}"}}}}]}}}}"#
    ) + "\n";
    write(
        home.path(),
        ".grok/agent-host/projects/p/agent-transcripts/s/s.jsonl",
        &grok,
    );
    let fx = format!(
        "{}\n{}\n",
        r#"{"kind":"session_created","id":"f","workspace":"/work"}"#,
        format_args!(
            r#"{{"ts":1798264769389,"kind":"item","type":"tool_call","data":{{"call_id":"f1","tool_name":"shell","arguments_json":"{{\"command\":\"cat a/SKILL.md {SECRET}\"}}"}}}}"#
        )
    );
    write(home.path(), ".fx/sessions/v2/f/log.jsonl", &fx);
    assert_eq!(count(home.path(), AgentId::Grok, "a").uses, 1);
    assert_eq!(count(home.path(), AgentId::Grok, "b").uses, 0);
    assert_eq!(count(home.path(), AgentId::Fx, "a").uses, 1);
    assert_eq!(
        count(home.path(), AgentId::Fx, "a").last_used,
        1_798_264_769
    );
}

#[test]
fn opencode_reads_its_database() {
    let home = home();
    let path = home.path().join(".local/share/opencode/opencode.db");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let db = rusqlite::Connection::open(path).unwrap();
    let part = format!(
        r#"{{"name":"skill","state":{{"input":{{"id":"a"}},"content":[{{"text":"{SECRET}"}}]}}}}"#
    );
    db.execute_batch(
        "CREATE TABLE session_v2 (id TEXT, directory TEXT);
         CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT,
                                    time_created INTEGER, data TEXT);
         INSERT INTO session_v2 VALUES ('s', '/work');",
    )
    .unwrap();
    db.execute(
        "INSERT INTO session_part VALUES ('m','s',0,'tool',1798264769389,?1)",
        [&part],
    )
    .unwrap();
    assert_eq!(count(home.path(), AgentId::OpenCode, "a").uses, 1);
    assert_eq!(count(home.path(), AgentId::OpenCode, "a").uses, 1);
}

#[test]
fn an_agent_without_readable_logs_is_unknown() {
    let home = home();
    let usage = read(home.path());
    let label = |id| usage.agents.iter().find(|a| a.agent == id).unwrap().label;
    assert_eq!(label(AgentId::Antigravity), Label::Unknown);
    assert_eq!(label(AgentId::Codex), Label::Inferred);
    assert_eq!(label(AgentId::ClaudeCode), Label::Exact);
}

#[test]
fn the_database_holds_no_text_from_a_log() {
    let home = home();
    let text = claude_call("t1", "a")
        + &claude_typed("u1", &format!("<command-name>/a</command-name>{SECRET}"));
    write(home.path(), ".claude/projects/p/1.jsonl", &text);
    write(
        home.path(),
        ".codex/sessions/1.jsonl",
        &codex_log("s", &[("c", "cat a/SKILL.md")]),
    );
    read(home.path());
    let uses = Store::open(home.path()).unwrap().uses().unwrap();
    let kinds: Vec<Kind> = uses.iter().map(|u| u.kind).collect();
    assert_eq!(kinds, [Kind::Called, Kind::Read, Kind::Typed]);
    assert_eq!(uses[0].project.as_deref(), Some("/work"));
    let folder = Store::path(home.path()).parent().unwrap().to_path_buf();
    let mut files = 0;
    for file in fs::read_dir(folder).unwrap().flatten() {
        let bytes = fs::read(file.path()).unwrap();
        assert!(memchr::memmem::find(&bytes, SECRET.as_bytes()).is_none());
        files += 1;
    }
    assert!(files > 0);
}
