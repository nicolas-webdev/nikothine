use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::*;
use crate::process::{self, Finished};

const TIMEOUT: Duration = Duration::from_secs(300);

/// Ends a run from another thread.
#[derive(Debug, Default)]
pub struct Stop(AtomicBool);

impl Stop {
    pub fn now(&self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Checked with Claude Code, Codex 0.180 and Grok 2.0.25: each was asked to write two files
/// and wrote none. The other agents have no known way to answer once without a saved
/// conversation or the right to act.
fn arguments(agent: AgentId, prompt: &Path) -> Option<Vec<String>> {
    let fixed: &[&str] = match agent {
        AgentId::ClaudeCode => &[
            "-p",
            "--safe-mode",
            "--tools",
            "",
            "--strict-mcp-config",
            "--no-session-persistence",
        ],
        AgentId::Codex => &[
            "exec",
            "--sandbox",
            "read-only",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            "--skip-git-repo-check",
            "--no-subagents",
            "--web-search",
            "disabled",
            "--disable",
            "plugins",
            "--disable",
            "apps",
            "--disable",
            "hooks",
            "-c",
            "approval_policy=never",
            "-",
        ],
        // It has no way to run without any tool, so it keeps the one for its own list of tasks.
        AgentId::Grok => &[
            "--tools",
            "todo_write",
            "--deny",
            "MCPTool(*)",
            "--sandbox",
            "read-only",
            "--permission-mode",
            "dontAsk",
            "--no-memory",
            "--no-subagents",
            "--disable-web-search",
            "--max-turns",
            "3",
            "--prompt-file",
        ],
        AgentId::OpenCode | AgentId::Antigravity | AgentId::Fx => return None,
    };
    let mut all: Vec<String> = fixed.iter().map(|a| a.to_string()).collect();
    if agent == AgentId::Grok {
        all.push(prompt.display().to_string());
    }
    Some(all)
}

/// What goes before the prompt to start a session that you can see and answer in. By the help of
/// each command.
pub fn session(agent: AgentId) -> &'static [&'static str] {
    match agent {
        AgentId::Antigravity => &["-i"],
        AgentId::OpenCode => &["--prompt"],
        AgentId::ClaudeCode | AgentId::Codex | AgentId::Grok | AgentId::Fx => &[],
    }
}

pub fn can_answer(agent: AgentId) -> bool {
    arguments(agent, Path::new("")).is_some()
}

/// An empty folder that only you can read. It goes away with the run.
struct Desk(PathBuf);

impl Desk {
    fn new() -> anyhow::Result<Self> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let next = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("nikothine-{}-{now}-{next}", std::process::id());
        let path = std::env::temp_dir().join(name);
        std::fs::DirBuilder::new().mode(0o700).create(&path)?;
        Ok(Desk(path))
    }
}

impl Drop for Desk {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

pub fn run(env: &Env, agent: AgentId, prompt: &str, stop: &Stop) -> anyhow::Result<String> {
    let name = agent.name();
    let desk = Desk::new()?;
    let file = desk.0.join("prompt.txt");
    let args = arguments(agent, &file)
        .with_context(|| format!("{name} cannot answer without the right to act"))?;
    let binary = env
        .find_binary(agent.command())
        .with_context(|| format!("the command of {name} is not installed"))?;
    let mut open = std::fs::OpenOptions::new();
    let mut saved = open.write(true).create_new(true).mode(0o600).open(&file)?;
    saved.write_all(prompt.as_bytes())?;
    // An app started from the Finder has a short `PATH`, and an agent can need `node` from it.
    let path = std::env::join_paths(&env.bin_dirs)?;
    let child = Command::new(binary)
        .args(args)
        .current_dir(&desk.0)
        .env("PATH", path)
        .stdin(std::fs::File::open(&file)?)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Its own group, so that a stop also reaches what the agent started.
        .process_group(0)
        .spawn()
        .with_context(|| format!("starting {name}"))?;
    let Finished { ok, out, err } = process::finish(child, name, TIMEOUT, &stop.0)?;
    if !ok {
        if env.over_ssh {
            bail!("{name} stopped before returning a proposal");
        }
        bail!("{name} stopped: {}", last_line(&err, &out));
    }
    Ok(out)
}

/// Agents say last why they stopped, for example that your plan has nothing left.
fn last_line(err: &str, out: &str) -> String {
    let last = |text: &str| {
        let line = text.lines().rfind(|l| !l.trim().is_empty())?;
        let line = line
            .trim()
            .trim_start_matches("Error: ")
            .trim_end_matches('.');
        Some(line.chars().take(300).collect::<String>())
    };
    let nothing = || "it did not say why".to_string();
    last(err).or_else(|| last(out)).unwrap_or_else(nothing)
}
