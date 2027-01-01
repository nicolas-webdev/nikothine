use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::UNIX_EPOCH;

use anyhow::Context;
use memchr::memmem::Finder;
use regex::Regex;
use rusqlite::{Connection, OpenFlags};
use serde_json::Value as Json;

use super::store::Mark;
use super::{Kind, Store, Use};
use crate::env::Env;
use crate::model::AgentId;

struct Log {
    path: PathBuf,
    agent: AgentId,
    mark: Mark,
}

/// Reads every log from where the last run stopped. Returns the files that could not be read.
pub fn update(env: &Env, store: &mut Store) -> anyhow::Result<Vec<PathBuf>> {
    let marks = store.marks()?;
    let mut work = Vec::new();
    for (agent, folder) in [
        (AgentId::ClaudeCode, ".claude/projects"),
        (AgentId::Codex, ".codex/sessions"),
        (AgentId::Codex, ".codex/archived_sessions"),
        (AgentId::Grok, ".grok/agent-host/projects"),
        (AgentId::Fx, ".fx/sessions/v2"),
    ] {
        for path in log_files(&env.home.join(folder)) {
            let Ok(meta) = path.metadata() else {
                continue;
            };
            let changed = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok());
            let changed = changed.map_or(0, |d| d.as_secs() as i64);
            let old = marks.get(&path).cloned().unwrap_or_default();
            if old.size == meta.len() && old.changed == changed {
                continue;
            }
            // A file that shrank was replaced. Uses that are known already are not counted twice.
            let start = if meta.len() < old.offset {
                Mark::default()
            } else {
                old
            };
            let mark = Mark {
                size: meta.len(),
                changed,
                ..start
            };
            work.push(Log { path, agent, mark });
        }
    }
    // The largest first, so that no thread is left with a big file at the end.
    work.sort_by_key(|log| std::cmp::Reverse(log.mark.size - log.mark.offset));

    let next = AtomicUsize::new(0);
    let done = Mutex::new((Vec::new(), Vec::new(), Vec::new()));
    let threads = std::thread::available_parallelism().map_or(4, usize::from);
    std::thread::scope(|scope| {
        for _ in 0..threads.min(work.len()) {
            scope.spawn(|| {
                while let Some(log) = work.get(next.fetch_add(1, Ordering::Relaxed)) {
                    let result = read_log(log);
                    let mut done = done.lock().unwrap_or_else(|e| e.into_inner());
                    match result {
                        Ok((uses, mark)) => {
                            done.0.extend(uses);
                            done.1.push((log.path.clone(), mark));
                        }
                        Err(_) => done.2.push(log.path.clone()),
                    }
                }
            });
        }
    });
    let (mut uses, marks, mut unread) = done.into_inner().unwrap_or_else(|e| e.into_inner());
    let database = env.home.join(".local/share/opencode/opencode.db");
    if database.is_file() {
        match read_opencode(&database) {
            Ok(found) => uses.extend(found),
            Err(_) => unread.push(database),
        }
    }
    // The first time a call was logged is the one that counts.
    uses.sort_by(|a, b| (a.at, &a.session).cmp(&(b.at, &b.session)));
    store.save(&uses, &marks)?;
    unread.sort();
    Ok(unread)
}

fn log_files(folder: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => out.extend(log_files(&path)),
            Ok(kind) if kind.is_file() => {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.ends_with(".jsonl") || name.ends_with(".jsonl.zst") {
                    out.push(path);
                }
            }
            _ => {}
        }
    }
    out
}

fn read_log(log: &Log) -> anyhow::Result<(Vec<Use>, Mark)> {
    let mut file = File::open(&log.path)?;
    if log.path.extension().is_some_and(|e| e == "zst") {
        // A compressed log is finished and is read once, from the start.
        let mut mark = log.mark.clone();
        let reader = BufReader::with_capacity(1 << 20, zstd::Decoder::new(file)?);
        let (uses, _) = read_lines(reader, log, &mut mark)?;
        mark.offset = 0;
        return Ok((uses, mark));
    }
    file.seek(SeekFrom::Start(log.mark.offset))?;
    let mut mark = log.mark.clone();
    let (uses, read) = read_lines(BufReader::with_capacity(1 << 20, file), log, &mut mark)?;
    mark.offset += read;
    Ok((uses, mark))
}

/// Returns the uses and the number of bytes in complete lines. An agent may still be writing the
/// last line, so the next run reads that one again.
fn read_lines(
    mut reader: impl BufRead,
    log: &Log,
    mark: &mut Mark,
) -> anyhow::Result<(Vec<Use>, u64)> {
    let parser = Parser::new(log.agent);
    let mut uses = Vec::new();
    let mut read = 0;
    let mut line = Vec::new();
    loop {
        line.clear();
        let length = reader.read_until(b'\n', &mut line)?;
        if length == 0 || line.last() != Some(&b'\n') {
            return Ok((uses, read));
        }
        read += length as u64;
        if parser.is_interesting(&line)
            && let Ok(json) = serde_json::from_slice::<Json>(&line)
        {
            parser.uses(&json, log, mark, &mut uses);
        }
    }
}

/// Most lines have nothing to do with skills. Searching the raw bytes first is what makes reading
/// gigabytes of logs quick.
struct Parser {
    agent: AgentId,
    needles: Vec<Finder<'static>>,
}

impl Parser {
    fn new(agent: AgentId) -> Self {
        let needles: &[&str] = match agent {
            AgentId::ClaudeCode => &["\"name\":\"Skill\"", "<command-name>/"],
            AgentId::Codex => &["/SKILL.md", "\"session_meta\""],
            AgentId::Fx => &["/SKILL.md", "\"session_created\""],
            _ => &["/SKILL.md"],
        };
        Parser {
            agent,
            needles: needles.iter().map(|n| Finder::new(*n)).collect(),
        }
    }

    fn is_interesting(&self, line: &[u8]) -> bool {
        self.needles.iter().any(|n| n.find(line).is_some())
    }

    fn uses(&self, json: &Json, log: &Log, mark: &mut Mark, out: &mut Vec<Use>) {
        match self.agent {
            AgentId::ClaudeCode => claude(json, out),
            AgentId::Codex => codex(json, mark, out),
            AgentId::Grok => grok(json, log, out),
            AgentId::Fx => fx(json, mark, out),
            AgentId::OpenCode | AgentId::Antigravity => {}
        }
    }
}

fn claude(json: &Json, out: &mut Vec<Use>) {
    let content = &json["message"]["content"];
    let make = |key: &str, kind, skill: &str| Use {
        key: key.to_string(),
        agent: AgentId::ClaudeCode,
        kind,
        skill: skill.to_string(),
        session: text(&json["sessionId"]).unwrap_or_default(),
        project: text(&json["cwd"]),
        at: seconds(&json["timestamp"]),
    };
    if json["type"] == "assistant" {
        for part in content.as_array().into_iter().flatten() {
            if part["type"] == "tool_use"
                && part["name"] == "Skill"
                && let (Some(id), Some(skill)) =
                    (part["id"].as_str(), part["input"]["skill"].as_str())
            {
                out.push(make(id, Kind::Called, skill.trim_start_matches('/')));
            }
        }
    }
    // A message that only quotes the tag does not start with it.
    if json["type"] == "user"
        && let Some(typed) = content.as_str().map(str::trim_start)
        && (typed.starts_with("<command-name>") || typed.starts_with("<command-message>"))
        && let Some(name) = typed
            .split_once("<command-name>/")
            .and_then(|(_, rest)| rest.split_once('<'))
        && let Some(id) = json["uuid"].as_str()
    {
        out.push(make(id, Kind::Typed, name.0.trim()));
    }
}

fn codex(json: &Json, mark: &mut Mark, out: &mut Vec<Use>) {
    let payload = &json["payload"];
    if json["type"] == "session_meta" {
        // A forked session starts with its own line, then repeats those of its parent.
        if mark.session.is_none() {
            mark.session = text(&payload["id"]);
            mark.project = text(&payload["cwd"]);
        }
        return;
    }
    let input = match payload["type"].as_str() {
        Some("custom_tool_call") => payload["input"].as_str().map(String::from),
        Some("function_call") => payload["arguments"].as_str().map(String::from),
        Some("local_shell_call") => Some(payload["action"].to_string()),
        _ => None,
    };
    if let (Some(input), Some(id)) = (input, payload["call_id"].as_str())
        && payload["name"] != "apply_patch"
    {
        let at = seconds(&json["timestamp"]);
        reads(AgentId::Codex, id, &input, at, mark, out);
    }
}

fn grok(json: &Json, log: &Log, out: &mut Vec<Use>) {
    // These logs hold no time, session or project folder. The file gives the first two.
    let session = log
        .path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned());
    let mark = Mark {
        session,
        ..Mark::default()
    };
    for part in json["message"]["content"].as_array().into_iter().flatten() {
        let input = match part["name"].as_str() {
            Some("Read") => &part["input"]["path"],
            Some("Shell") => &part["input"]["command"],
            _ => continue,
        };
        if let (Some(input), Some(id)) = (input.as_str(), part["id"].as_str()) {
            reads(AgentId::Grok, id, input, log.mark.changed, &mark, out);
        }
    }
}

fn fx(json: &Json, mark: &mut Mark, out: &mut Vec<Use>) {
    if json["kind"] == "session_created" {
        mark.session = text(&json["id"]);
        mark.project = text(&json["workspace"]);
        return;
    }
    let data = &json["data"];
    if json["type"] == "tool_call"
        && let (Some(input), Some(id)) = (data["arguments_json"].as_str(), data["call_id"].as_str())
        && !["edit", "write", "apply_patch"].contains(&data["tool_name"].as_str().unwrap_or(""))
    {
        let at = json["ts"].as_i64().unwrap_or(0) / 1000;
        reads(AgentId::Fx, id, input, at, mark, out);
    }
}

static SKILL_FILE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"([A-Za-z0-9._-]+)/SKILL\.md").expect("valid"));

/// More skills than this in one call is a search or a bulk edit.
const MOST_IN_ONE_CALL: usize = 5;

fn reads(agent: AgentId, id: &str, input: &str, at: i64, mark: &Mark, out: &mut Vec<Use>) {
    if input.contains("*** Begin Patch") {
        return;
    }
    let mut skills: Vec<&str> = SKILL_FILE
        .captures_iter(input)
        .filter_map(|c| Some(c.get(1)?.as_str()))
        .collect();
    skills.sort_unstable();
    skills.dedup();
    if skills.len() > MOST_IN_ONE_CALL {
        return;
    }
    out.extend(skills.into_iter().map(|skill| Use {
        key: id.to_string(),
        agent,
        kind: Kind::Read,
        skill: skill.to_string(),
        session: mark.session.clone().unwrap_or_default(),
        project: mark.project.clone(),
        at,
    }));
}

fn read_opencode(path: &Path) -> anyhow::Result<Vec<Use>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    let mut query = db
        .prepare(
            "SELECT p.message_id || ':' || p.ordinal, p.session_id, p.time_created, s.directory,
                    coalesce(json_extract(p.data, '$.state.input.id'),
                             json_extract(p.data, '$.state.input.name'))
             FROM session_part p LEFT JOIN session_v2 s ON s.id = p.session_id
             WHERE p.type = 'tool' AND json_extract(p.data, '$.name') = 'skill'",
        )
        .context("OpenCode's database has an unknown layout")?;
    let rows = query.query_map([], |r| {
        let skill: Option<String> = r.get(4)?;
        let (key, session, project) = (r.get(0)?, r.get(1)?, r.get(3)?);
        let at = r.get::<_, i64>(2)? / 1000;
        Ok(skill.map(|skill| Use {
            key,
            agent: AgentId::OpenCode,
            kind: Kind::Called,
            skill,
            session,
            project,
            at,
        }))
    })?;
    let rows: Vec<Option<Use>> = rows.collect::<Result<_, _>>()?;
    Ok(rows.into_iter().flatten().collect())
}

fn text(json: &Json) -> Option<String> {
    json.as_str().map(String::from)
}

/// Turns `2026-12-26T11:14:14.451Z` into seconds since 1970. All logs use UTC.
fn seconds(json: &Json) -> i64 {
    let parse = |s: &str| -> Option<i64> {
        let number = |from: usize, to: usize| s.get(from..to)?.parse::<i64>().ok();
        let (y, m, d) = (number(0, 4)?, number(5, 7)?, number(8, 10)?);
        let (hour, minute, second) = (number(11, 13)?, number(14, 16)?, number(17, 19)?);
        // Days since 1970 in the Gregorian calendar, with the year starting in March.
        let y = if m <= 2 { y - 1 } else { y };
        let day_of_year = (153 * ((m + 9) % 12) + 2) / 5 + d - 1;
        let days = 365 * y + y / 4 - y / 100 + y / 400 + day_of_year - 719_468;
        Some(days * 86_400 + hour * 3600 + minute * 60 + second)
    };
    json.as_str().and_then(parse).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn time_stamps() {
        let at = |s: &str| seconds(&Json::from(s));
        assert_eq!(at("1970-01-01T00:00:00Z"), 0);
        assert_eq!(at("2024-02-29T12:00:00.5Z"), 1_709_208_000);
        assert_eq!(at("2026-12-27T00:00:00Z"), 1_798_329_600);
        assert_eq!(at("soon"), 0);
    }
}
