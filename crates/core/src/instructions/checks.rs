use std::path::{Path, PathBuf};

use super::text::{self, ImportStyle};
use super::{InstructionFile, Project, Reach, sources};
use crate::env::Env;
use crate::model::{AgentId, Effect, Finding};

fn finding(rule: &'static str, message: String) -> Finding {
    Finding {
        rule,
        effect: Effect::Limits,
        line: None,
        message,
    }
}

pub(crate) struct Original {
    path: PathBuf,
    text: String,
}

/// The texts that copies are made from.
pub(crate) fn originals(env: &Env) -> Vec<Original> {
    let mut out = Vec::new();
    let entries = std::fs::read_dir(env.home.join(".agents"));
    for path in entries.into_iter().flatten().flatten().map(|e| e.path()) {
        if path.extension().is_some_and(|e| e == "md")
            && let Ok(full) = std::fs::read_to_string(&path)
        {
            let text = text::split(&full).1.trim().to_string();
            out.push(Original { path, text });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    out
}

pub(crate) fn run(
    env: &Env,
    agent: AgentId,
    originals: &[Original],
    files: &mut [InstructionFile],
    all: &mut Vec<Finding>,
) {
    ignored_imports(env, agent, files);
    twice(env, files);
    only_mentioned(env, agent, files);
    copies(env, originals, files);
    limits(env, agent, files, all);
}

/// The texts that are in every session of this agent.
fn always_read(files: &[InstructionFile]) -> Vec<String> {
    let files = files.iter().filter(|f| f.is_always_read());
    files.map(|f| f.text.trim().to_string()).collect()
}

/// Whether the agent gets this file's text in some other way.
fn is_among(read: &[String], path: &Path) -> bool {
    std::fs::read_to_string(path).is_ok_and(|full| {
        let text = text::split(&full).1.trim();
        read.iter().any(|t| t == text)
    })
}

/// Import lines that reach the agent as plain text, when it gets none of the files in another way.
fn ignored_imports(env: &Env, agent: AgentId, files: &mut [InstructionFile]) {
    if sources::import_style(agent) == Some(ImportStyle::At) {
        return;
    }
    let read = always_read(files);
    for file in files.iter_mut().filter(|f| f.is_always_read()) {
        let ignored = text::imports(env, &file.path, &file.text, ImportStyle::At);
        // An agent that has one of the texts has rules of its own. The other imports are then
        // additions for Claude Code.
        if !ignored.is_empty() && !ignored.iter().any(|path| is_among(&read, path)) {
            let names: Vec<String> = ignored.iter().map(|p| env.short(p)).collect();
            let message = format!(
                "{} does not follow import lines, so it never sees {}",
                agent.name(),
                names.join(" and ")
            );
            file.findings.push(finding("import-ignored", message));
        }
    }
}

fn twice(env: &Env, files: &mut [InstructionFile]) {
    for i in 1..files.len() {
        let text = files[i].text.trim();
        // Very short files can be equal by chance.
        if !files[i].is_always_read() || text.len() < 100 {
            continue;
        }
        let same = |f: &&InstructionFile| f.is_always_read() && f.text.trim() == text;
        if let Some(first) = files[..i].iter().find(same) {
            let message = format!(
                "The same text is already in {}. That costs about {} tokens in every session",
                env.short(&first.path),
                files[i].tokens
            );
            files[i].findings.push(finding("loads-twice", message));
        }
    }
}

/// The agent has to open the other file by itself, and it may not.
fn only_mentioned(env: &Env, agent: AgentId, files: &mut [InstructionFile]) {
    let read = always_read(files);
    let of_agent = |f: &&mut InstructionFile| f.is_always_read() && f.reach == Reach::EveryProject;
    for file in files.iter_mut().filter(of_agent) {
        for other in text::startup_mentions(env, &file.text) {
            if !is_among(&read, &other) {
                let message = format!(
                    "These instructions mention {}, which {} does not load automatically",
                    env.short(&other),
                    agent.name()
                );
                file.findings.push(finding("only-mentioned", message));
            }
        }
    }
}

fn copies(env: &Env, originals: &[Original], files: &mut [InstructionFile]) {
    for file in files.iter_mut().filter(|f| f.reach == Reach::EveryProject) {
        let text = file.text.trim();
        let is_original = |o: &Original| o.path.canonicalize().ok() == Some(file.target.clone());
        // A file can hold all of the original and rules of its own around it.
        let is_current = |o: &Original| is_original(o) || text.contains(o.text.trim());
        if originals.iter().any(is_current) {
            continue;
        }
        let best = originals
            .iter()
            .map(|o| (text::overlap(&o.text, text), o))
            .max_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((share, original)) = best
            && share >= 0.6
        {
            let message = format!(
                "It looks like a copy of {}, but the two differ",
                env.short(&original.path)
            );
            file.copy_of = Some(original.path.clone());
            file.findings.push(finding("differs-from-source", message));
        }
    }
}

fn limits(env: &Env, agent: AgentId, files: &mut [InstructionFile], all: &mut Vec<Finding>) {
    let name = agent.name();
    let per_file = match agent {
        AgentId::ClaudeCode => Some(4 << 20),
        AgentId::Antigravity => Some(24_000),
        AgentId::Fx => Some(64 << 10),
        _ => None,
    };
    if let Some(limit) = per_file {
        for file in files.iter_mut().filter(|f| f.is_always_read()) {
            // Antigravity counts a file together with what it includes.
            if file.bytes > limit {
                let message = format!(
                    "The file has {} bytes. {name} cuts it at {limit}, so the end is missing",
                    file.bytes
                );
                file.findings.push(finding("too-long", message));
            }
        }
    }
    let read = |reach: Option<Reach>| -> usize {
        let files = files.iter().filter(|f| f.is_always_read());
        let files = files.filter(|f| reach.is_none_or(|r| f.reach == r));
        files.map(|f| f.bytes).sum()
    };
    let (total, limit, unit) = match agent {
        AgentId::Codex => {
            let config = env.toml(&env.home.join(".codex/config.toml"));
            let limit = config
                .get("project_doc_max_bytes")
                .and_then(|v| v.as_integer());
            let limit = limit
                .and_then(|v| usize::try_from(v).ok())
                .unwrap_or(32 << 10);
            (
                read(Some(Reach::ThisProject)),
                limit,
                "bytes of project files",
            )
        }
        AgentId::Antigravity => (read(None) / 4, 20_000, "tokens"),
        AgentId::Fx => (read(None), 128 << 10, "bytes"),
        _ => return,
    };
    if total > limit {
        let message = format!(
            "Together the files have {total} {unit}. {name} takes {limit}, so part of them is missing"
        );
        all.push(finding("too-long-together", message));
    }
}

/// Two files for the same project that tell agents different things.
pub(crate) fn project(project: &Project) -> Vec<Finding> {
    let mut out = Vec::new();
    for dir in &project.in_repository {
        let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
        let (Some(claude), Some(agents)) = (read("CLAUDE.md"), read("AGENTS.md")) else {
            continue;
        };
        let refers = claude.contains("@AGENTS.md") || claude.contains("@./AGENTS.md");
        if claude.trim() != agents.trim() && !refers {
            let folder = dir.file_name().unwrap_or_default().to_string_lossy();
            let message = format!(
                "`CLAUDE.md` and `AGENTS.md` in {folder} say different things, and each agent reads only some of them"
            );
            out.push(finding("project-disagrees", message));
        }
    }
    out
}
