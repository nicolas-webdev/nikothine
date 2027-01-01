//! Which agent started the bridge. Grok also starts the servers of Claude Code, and must not
//! reach the gateway as Claude Code.

use std::path::Path;

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use crate::AgentId;

/// The agent that is the direct parent of this process. A shell or any other program in
/// between means that someone runs the bridge by hand, and then `--agent` counts.
pub fn parent() -> Option<AgentId> {
    let pid = Pid::from_u32(std::os::unix::process::parent_id());
    let mut system = System::new().ok()?;
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .with_cmd(UpdateKind::Always),
    );
    let process = system.process(pid)?;
    let exe = process.exe().unwrap_or(Path::new(""));
    let args: Vec<String> = process
        .cmd()
        .iter()
        .take(3)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    recognize(exe, &process.name().to_string_lossy(), &args)
}

fn file(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn by_name(name: &str) -> Option<AgentId> {
    let name = name.trim_start_matches('.').trim_end_matches("-wrapped");
    let name = name.strip_suffix(".exe").unwrap_or(name);
    match name {
        "claude" => Some(AgentId::ClaudeCode),
        "codex" => Some(AgentId::Codex),
        "grok" => Some(AgentId::Grok),
        "opencode" => Some(AgentId::OpenCode),
        "agy" | "antigravity" => Some(AgentId::Antigravity),
        "fx" | "fx-real" => Some(AgentId::Fx),
        _ if name.starts_with("grok-") && versioned(&name[5..]) => Some(AgentId::Grok),
        _ if name.starts_with("codex-") && name.contains("-apple-darwin") => Some(AgentId::Codex),
        _ if name.starts_with("codex-") && name.contains("-linux-") => Some(AgentId::Codex),
        _ => None,
    }
}

fn versioned(text: &str) -> bool {
    text.starts_with(|c: char| c.is_ascii_digit())
}

fn recognize(exe: &Path, name: &str, args: &[String]) -> Option<AgentId> {
    let path = exe.to_string_lossy();
    // Grok 2.0 runs as `~/.grok/downloads/agent-host-<version>-<platform>`.
    if path.contains("/.grok/downloads/") || path.contains("/.grok/bin/") {
        return Some(AgentId::Grok);
    }
    if path.contains("/claude/versions/") {
        return Some(AgentId::ClaudeCode);
    }
    let program = file(&path);
    if program.starts_with("agent-host-") && versioned(&program["agent-host-".len()..]) {
        return Some(AgentId::Grok);
    }
    if let Some(agent) = by_name(program).or_else(|| by_name(name)) {
        return Some(agent);
    }
    let first = args.first().map_or("", |a| file(a));
    if let Some(agent) = by_name(first) {
        return Some(agent);
    }
    // Agents installed with npm run as a script.
    let runtime = [program, name, first]
        .iter()
        .any(|n| ["node", "bun", "deno"].contains(n));
    if !runtime {
        return None;
    }
    let script = args.iter().skip(1).find(|a| !a.starts_with('-'))?;
    const PACKAGES: [(&str, AgentId); 3] = [
        ("/@anthropic-ai/claude-code/", AgentId::ClaudeCode),
        ("/@openai/codex/", AgentId::Codex),
        ("/opencode-ai/", AgentId::OpenCode),
    ];
    PACKAGES
        .iter()
        .find(|(package, _)| script.contains(package))
        .map(|(_, agent)| *agent)
        .or_else(|| by_name(file(script).trim_end_matches(".js")))
}

/// Grok introduces itself as `grok-shell-<server>` (seen in 2.0.31). Other names are too loose.
pub fn introduced(client: &str) -> Option<AgentId> {
    let client = client.to_ascii_lowercase();
    (client == "grok" || client.starts_with("grok-shell") || client.starts_with("grok-build"))
        .then_some(AgentId::Grok)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(exe: &str, args: &[&str]) -> Option<AgentId> {
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        recognize(Path::new(exe), file(exe), &args)
    }

    #[test]
    fn knows_the_agents() {
        let grok = "/Users/a/.grok/downloads/agent-host-2.0.31-macos-aarch64";
        assert_eq!(of(grok, &["grok"]), Some(AgentId::Grok));
        assert_eq!(of(grok, &[]), Some(AgentId::Grok));
        assert_eq!(
            of("/h/.local/share/claude/versions/2.1.3", &["claude"]),
            Some(AgentId::ClaudeCode)
        );
        assert_eq!(of("/opt/bin/codex", &[]), Some(AgentId::Codex));
        assert_eq!(of("/h/.local/libexec/fx-real", &[]), Some(AgentId::Fx));
        assert_eq!(
            of("/h/.opencode/bin/.opencode", &[]),
            Some(AgentId::OpenCode)
        );
        assert_eq!(
            of(
                "/usr/bin/node",
                &[
                    "node",
                    "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"
                ]
            ),
            Some(AgentId::ClaudeCode)
        );
    }

    #[test]
    fn leaves_other_programs_alone() {
        assert_eq!(of("/bin/zsh", &["-zsh"]), None);
        assert_eq!(of("/usr/bin/node", &["node", "test.js", "claude"]), None);
        assert_eq!(of("/t/deps/gateway-1234", &[]), None);
        assert_eq!(
            of("/Applications/Grok Bot.app/Contents/MacOS/Grok Bot", &[]),
            None
        );
        assert_eq!(introduced("claude-code"), None);
        assert_eq!(introduced("grok-shell-nikothine"), Some(AgentId::Grok));
    }
}
