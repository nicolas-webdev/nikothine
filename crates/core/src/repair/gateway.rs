//! Registers the gateway bridge in the agents and takes it out again. Each agent gets an entry with its own name, and
//! no entry holds a token.

use std::collections::BTreeSet;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use anyhow::{Context, bail, ensure};
use jsonc_parser::ParseOptions;
use jsonc_parser::cst::CstRootNode;
use serde_json::Value;

use super::zapier::{apply, edit_settings, grok_disabled, grok_settings};
use super::{Edit, Preview, Receipt, change, names, settings};
use crate::gateway::{GatewaySetup, SERVER};
use crate::mcp::{self, BridgeEntry};
use crate::{AgentId, Env, NewServer, Scan, ServerFrom, ServerTarget, scan};

const LABEL: &str = "shared connectors";

fn own(env: &Env, agent: AgentId) -> Vec<BridgeEntry> {
    let mut all = mcp::bridge_entries(agent, env);
    all.retain(|e| e.from == ServerFrom::Settings);
    env.take_problems();
    all
}

pub(crate) fn gateway_setup(env: &Env, agent: AgentId) -> GatewaySetup {
    let present = crate::agents::profile(agent, env).is_some();
    env.take_problems();
    if !present {
        return GatewaySetup::Absent;
    }
    let found = own(env, agent).into_iter().find(|e| {
        e.bridge
            .as_ref()
            .is_some_and(|(program, id)| *id == agent && program.is_file())
    });
    match found {
        Some(e) if e.on == Some(true) => GatewaySetup::Added,
        Some(_) => GatewaySetup::Off,
        None => GatewaySetup::Missing,
    }
}

fn runnable(path: &Path) -> bool {
    path.is_absolute()
        && path
            .metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// An older nikothine does not know the bridge.
fn knows_bridge(path: &Path) -> bool {
    let child = Command::new(path)
        .args(["gateway", "serve", "--help"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn();
    let Ok(child) = child else { return false };
    crate::process::finish(
        child,
        "nikothine",
        Duration::from_secs(5),
        &AtomicBool::new(false),
    )
    .is_ok_and(|done| done.ok && done.out.contains("--agent"))
}

/// The installed command first, because its path stays when nikothine is updated. Without one,
/// the running program serves: the command, or the app, which can serve the bridge too.
fn program(env: &Env) -> anyhow::Result<String> {
    let current = std::env::current_exe().ok();
    let named = |name: &str| {
        current
            .as_ref()
            .filter(|p| p.file_name().is_some_and(|n| n == name))
            .cloned()
    };
    let cli = named("nikothine");
    let app = named("nikothine-desktop");
    let same = |path: &Path| {
        cli.as_ref()
            .is_some_and(|c| c.canonicalize().ok() == path.canonicalize().ok())
    };
    let mut candidates = vec![
        env.home.join(".cargo/bin/nikothine"),
        env.home.join(".local/bin/nikothine"),
    ];
    candidates.extend(cli.clone());
    candidates.extend(app.as_ref().map(|a| a.with_file_name("nikothine")));
    candidates.extend(env.find_binary("nikothine"));
    let mut old = None;
    let mut found = None;
    for path in candidates.into_iter().filter(|p| runnable(p)) {
        if same(&path) || knows_bridge(&path) {
            found = Some(path);
            break;
        }
        old.get_or_insert(path);
    }
    let Some(path) = found.or(app) else {
        match old {
            Some(old) => bail!(
                "{} is too old for shared connectors. Update nikothine first",
                env.short(&old)
            ),
            None => bail!(
                "the nikothine command is not installed. Install it with `curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --cli-only`"
            ),
        }
    };
    let text = path.to_str().context("the path of nikothine is not text")?;
    ensure!(
        crate::ask::is_plain(text),
        "the path of nikothine has unusual characters"
    );
    Ok(text.to_owned())
}

fn registration(program: &str, agent: AgentId) -> NewServer {
    let command = [program, "gateway", "serve", "--agent", agent.command()];
    NewServer {
        name: SERVER.into(),
        target: ServerTarget::Program {
            command: command.map(String::from).to_vec(),
        },
    }
}

struct Plan {
    preview: Preview,
    agents: Vec<AgentId>,
    program: String,
}

pub(crate) fn preview_gateway(
    env: &Env,
    before: &Scan,
    agents: &[AgentId],
    granted: &BTreeSet<AgentId>,
    origin: &str,
) -> anyhow::Result<Preview> {
    Ok(plan(env, before, agents, granted, origin)?.preview)
}

pub(crate) fn add_gateway(
    env: &Env,
    agents: &[AgentId],
    granted: &BTreeSet<AgentId>,
    origin: &str,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let plan = plan(env, &scan(env), agents, granted, origin)?;
    let identity = |agent| registration(&plan.program, agent).identity_hash();
    apply(env, &plan.agents, identity, LABEL, &plan.preview, stamp)
}

fn plan(
    env: &Env,
    before: &Scan,
    agents: &[AgentId],
    granted: &BTreeSet<AgentId>,
    origin: &str,
) -> anyhow::Result<Plan> {
    ensure!(!env.over_ssh, "add shared connectors on the machine itself");
    ensure!(
        !granted.is_empty(),
        "this machine has no access for any agent. Ask for access with `nikothine gateway add <agent>`"
    );
    let installed = |id| before.agents.iter().any(|agent| agent.id == id);
    let selected: BTreeSet<AgentId> = if agents.is_empty() {
        let open: BTreeSet<_> = granted
            .iter()
            .copied()
            .filter(|&id| installed(id) && gateway_setup(env, id) == GatewaySetup::Missing)
            .collect();
        ensure!(
            !open.is_empty(),
            "every installed agent with access already has shared connectors"
        );
        open
    } else {
        agents.iter().copied().collect()
    };
    let program = program(env)?;
    let host = origin.split_once("://").map_or(origin, |(_, h)| h);
    let mut notes = vec![
        format!(
            "Adds the MCP server `{SERVER}`, which connects each agent to {host} with its own access"
        ),
        format!("Runs `{program} gateway serve --agent <agent>`. No token goes into the settings"),
    ];
    let mut edits = Vec::new();
    for &agent in &selected {
        let name = agent.name();
        ensure!(installed(agent), "{name} is not installed here");
        ensure!(
            granted.contains(&agent),
            "{name} has no access to the gateway on this machine. Ask for it with `nikothine gateway add {}`",
            agent.command()
        );
        let existing = own(env, agent);
        let mut replace = false;
        for entry in &existing {
            let Some((path, id)) = &entry.bridge else {
                bail!("another server uses the name {SERVER} in {name}");
            };
            ensure!(
                *id != agent || !path.is_file(),
                "{name} already has shared connectors"
            );
            ensure!(existing.len() == 1, "{name} has {SERVER} more than once");
            notes.push(format!("Replaces the outdated `{SERVER}` entry in {name}"));
            replace = true;
        }
        // Grok prefers its own entry to one of the same name from another app.
        let taken = before.servers.iter().flat_map(|s| &s.places).any(|p| {
            p.agent == agent
                && mcp::normal(&p.name) == SERVER
                && matches!(p.from, ServerFrom::Plugin(_))
        });
        ensure!(!taken, "a plugin uses the name {SERVER} in {name}");
        let new = registration(&program, agent);
        if agent == AgentId::Grok {
            grok_settings(env, before)?;
            if selected.contains(&AgentId::ClaudeCode) {
                notes
                    .push("Grok Build gets its own entry instead of the one of Claude Code".into());
            }
        }
        edits.push(edit_settings(env, before, agent, LABEL, |text| {
            let mut text = text.to_owned();
            if replace {
                text = settings::remove_mcp(&text, agent, SERVER)?;
            }
            if agent == AgentId::Grok {
                // Left by an earlier install that kept Claude Code's entry away from Grok.
                text = settings::toml_unlist(&text, &[], "disabled_mcp_servers", SERVER)?;
            }
            settings::add_mcp(&text, agent, &new)
        })?);
    }
    // Grok 2.0.31 starts Claude Code's servers unless it has one of the same name or the name
    // is in `disabled_mcp_servers`.
    if selected.contains(&AgentId::ClaudeCode)
        && !selected.contains(&AgentId::Grok)
        && installed(AgentId::Grok)
    {
        let config = grok_settings(env, before)?;
        let has_own = config
            .get("mcp_servers")
            .and_then(|s| s.get(SERVER))
            .is_some();
        if mcp::grok_reads(&config, "claude") && !has_own && !grok_disabled(&config, SERVER) {
            notes.push(format!(
                "Grok Build also reads Claude Code’s servers, so `{SERVER}` is turned off in Grok Build. Add it to Grok Build to give it its own access"
            ));
            edits.push(edit_settings(env, before, AgentId::Grok, LABEL, |text| {
                settings::toml_list(text, &[], "disabled_mcp_servers", &[SERVER.into()])
            })?);
        }
    }
    notes.push("Undo restores these settings. The machine stays connected".into());
    let title = format!("Add {LABEL} to {}", names(&selected));
    let stamp = format!("{}:{origin}", change::stamp(&edits));
    Ok(Plan {
        preview: Preview {
            title,
            notes,
            edits,
            stamp,
        },
        agents: selected.into_iter().collect(),
        program,
    })
}

/// The files in which an agent keeps its own MCP servers.
fn files(env: &Env, agent: AgentId) -> Vec<PathBuf> {
    let at = |path: &str| env.home.join(path);
    match agent {
        AgentId::ClaudeCode => vec![at(".claude.json")],
        AgentId::Codex => vec![at(".codex/config.toml")],
        AgentId::Grok => vec![super::grok_config(env)],
        AgentId::OpenCode => vec![
            at(".config/opencode/opencode.json"),
            at(".config/opencode/opencode.jsonc"),
        ],
        AgentId::Antigravity => vec![at(".gemini/config/mcp_config.json")],
        AgentId::Fx => vec![at(".fx/mcp.json")],
    }
}

fn parsed(text: &str, agent: AgentId) -> Option<Value> {
    if text.trim().is_empty() {
        return None;
    }
    match agent {
        AgentId::Codex | AgentId::Grok => {
            serde_json::to_value(text.parse::<toml::Table>().ok()?).ok()
        }
        AgentId::OpenCode => json5::from_str(text).ok(),
        _ => serde_json::from_str(text).ok(),
    }
}

/// Where in the file servers are listed.
fn groups(agent: AgentId) -> &'static [&'static [&'static str]] {
    match agent {
        AgentId::Codex | AgentId::Grok => &[&["mcp_servers"]],
        AgentId::OpenCode => &[&["mcp", "servers"], &["mcp"]],
        _ => &[&["mcpServers"]],
    }
}

fn group<'a>(config: &'a Value, path: &[&str]) -> &'a Value {
    path.iter().fold(config, |at, key| &at[*key])
}

/// Whether this entry is the bridge and nothing else. Stricter than recognising it, because
/// what matches here is removed.
fn is_bridge(entry: &Value) -> bool {
    let Some(entry) = entry.as_object() else {
        return false;
    };
    let empty = |v: &Value| {
        v.is_null()
            || v.as_object().is_some_and(|o| o.is_empty())
            || v.as_array().is_some_and(|a| a.is_empty())
    };
    let foreign = [
        "url",
        "serverUrl",
        "httpUrl",
        "headers",
        "http_headers",
        "env_http_headers",
        "bearer_token_env_var",
        "oauth",
        "env",
        "environment",
        "env_vars",
    ];
    if foreign
        .iter()
        .any(|key| entry.get(*key).is_some_and(|v| !empty(v)))
    {
        return false;
    }
    if let Some(kind) = entry.get("type")
        && !matches!(kind.as_str(), Some("stdio" | "local"))
    {
        return false;
    }
    let list = |v: &Value| -> Option<Vec<String>> { serde_json::from_value(v.clone()).ok() };
    let args = match entry.get("args") {
        Some(args) => list(args),
        None => Some(Vec::new()),
    };
    let words = match (entry.get("command"), args) {
        (Some(Value::String(program)), Some(args)) => [vec![program.clone()], args].concat(),
        (Some(all @ Value::Array(_)), Some(args)) if args.is_empty() => {
            list(all).unwrap_or_default()
        }
        _ => return false,
    };
    let [program, gateway, serve, flag, id] = words.as_slice() else {
        return false;
    };
    gateway == "gateway"
        && serve == "serve"
        && flag == "--agent"
        && crate::gateway::agent_named(id).is_some()
        && is_nikothine(Path::new(program))
}

fn is_nikothine(program: &Path) -> bool {
    if program
        .file_name()
        .is_some_and(|n| n == "nikothine" || n == "nikothine-desktop")
    {
        return true;
    }
    // The command can have been started under another name.
    program.is_absolute()
        && std::env::current_exe()
            .and_then(|c| c.canonicalize())
            .is_ok_and(|c| program.canonicalize().is_ok_and(|p| p == c))
}

/// What one file holds under the name of the bridge.
#[derive(Default)]
struct Held {
    ours: usize,
    foreign: bool,
}

fn held(config: &Value, agent: AgentId) -> Held {
    let mut out = Held::default();
    for path in groups(agent) {
        for (name, entry) in group(config, path).as_object().into_iter().flatten() {
            if mcp::normal(name) != SERVER {
                continue;
            }
            if name == SERVER && is_bridge(entry) {
                out.ours += 1;
            } else {
                out.foreign = true;
            }
        }
    }
    out
}

fn held_in(path: &Path, agent: AgentId) -> Held {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| parsed(&text, agent))
        .map(|config| held(&config, agent))
        .unwrap_or_default()
}

fn holds(env: &Env, agent: AgentId) -> Held {
    files(env, agent)
        .iter()
        .map(|path| held_in(path, agent))
        .fold(Held::default(), |a, b| Held {
            ours: a.ours + b.ours,
            foreign: a.foreign || b.foreign,
        })
}

pub(crate) fn gateway_installed(env: &Env) -> Vec<AgentId> {
    AgentId::ALL
        .into_iter()
        .filter(|&agent| holds(env, agent).ours > 0)
        .collect()
}

/// Takes the bridge out of this very text, after checking the text itself.
fn without_bridge(text: &str, agent: AgentId) -> anyhow::Result<String> {
    const CHANGED: &str = "the settings changed meanwhile";
    let config = parsed(text, agent).context(CHANGED)?;
    let mut out = text.to_owned();
    for path in groups(agent) {
        let entry = &group(&config, path)[SERVER];
        if !is_bridge(entry) {
            continue;
        }
        if *path == ["mcp"] {
            // OpenCode's older, flat form.
            let root = CstRootNode::parse(&out, &ParseOptions::default())
                .map_err(|_| anyhow::anyhow!("the file is not valid JSON"))?;
            root.object_value()
                .and_then(|o| o.object_value("mcp"))
                .and_then(|mcp| mcp.get(SERVER))
                .context(CHANGED)?
                .remove();
            out = root.to_string();
        } else {
            out = settings::remove_mcp(&out, agent, SERVER)?;
        }
    }
    let after = parsed(&out, agent).context(CHANGED)?;
    ensure!(held(&after, agent).ours == 0, CHANGED);
    Ok(out)
}

fn removal_edit(
    env: &Env,
    agent: AgentId,
    path: &Path,
    change: impl Fn(&str) -> anyhow::Result<String>,
) -> anyhow::Result<Edit> {
    ensure!(
        !path
            .ancestors()
            .take_while(|p| *p != env.home)
            .any(|p| p.is_symlink()),
        "{} settings use a symbolic link. Remove `{SERVER}` in the agent instead",
        agent.name()
    );
    let mut edit = super::setting(env, path, change)?.context("the settings changed meanwhile")?;
    edit.lines.clear();
    super::protection::check(env, std::slice::from_ref(&edit))?;
    Ok(edit)
}

struct Removal {
    preview: Preview,
    agents: BTreeSet<AgentId>,
}

pub(crate) fn preview_gateway_removal(env: &Env, agents: &[AgentId]) -> anyhow::Result<Preview> {
    Ok(removal(env, agents)?.preview)
}

pub(crate) fn remove_gateway(
    env: &Env,
    agents: &[AgentId],
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let plan = removal(env, agents)?;
    ensure!(
        plan.preview.stamp == stamp,
        "the settings changed since the preview"
    );
    let receipt = change::apply(
        env,
        change::Label {
            fix: "mcp-server",
            title: &plan.preview.title,
            skill: None,
        },
        &plan.preview.edits,
    )?;
    if plan.agents.iter().any(|&agent| holds(env, agent).ours > 0) {
        change::undo(env, &receipt.id).context("could not restore the previous settings")?;
        bail!("{LABEL} stayed in an agent. The settings were restored");
    }
    Ok(receipt)
}

fn removal(env: &Env, agents: &[AgentId]) -> anyhow::Result<Removal> {
    ensure!(
        !env.over_ssh,
        "remove shared connectors on the machine itself"
    );
    let chosen: BTreeSet<AgentId> = agents.iter().copied().collect();
    let mut notes = vec![format!(
        "Removes the MCP server `{SERVER}` that connects agents to your gateway. Other servers stay"
    )];
    let mut kept = Vec::new();
    let mut removed = BTreeSet::new();
    let mut edits = Vec::new();
    let wanted = |agent| chosen.is_empty() || chosen.contains(&agent);

    for agent in AgentId::ALL.into_iter().filter(|&a| wanted(a)) {
        let name = agent.name();
        let all = holds(env, agent);
        if !chosen.is_empty() && all.ours == 0 {
            if all.foreign {
                bail!(
                    "the server named {SERVER} in {name} is not the nikothine bridge, so it stays"
                );
            }
            bail!("{name} does not have shared connectors");
        }
        if all.foreign {
            kept.push(format!(
                "Another server named `{SERVER}` in {name} is not this bridge and stays"
            ));
        }
        if all.ours == 0 {
            continue;
        }
        let made: anyhow::Result<Vec<Edit>> = files(env, agent)
            .iter()
            .filter(|path| held_in(path, agent).ours > 0)
            .map(|path| removal_edit(env, agent, path, |text| without_bridge(text, agent)))
            .collect();
        match made {
            Ok(made) => {
                removed.insert(agent);
                edits.extend(made);
            }
            Err(error) if chosen.is_empty() => {
                kept.push(format!("{name} keeps `{SERVER}`: {error:#}"));
            }
            Err(error) => return Err(error),
        }
    }
    if removed.is_empty() {
        match kept.first() {
            Some(why) => bail!("{why}"),
            None => bail!("no agent here has shared connectors"),
        }
    }

    // Grok reads Claude Code's servers. Keep `disabled_mcp_servers` in step.
    let grok_path = super::grok_config(env);
    let grok_here = crate::agents::profile(AgentId::Grok, env).is_some();
    let config = env.toml(&grok_path);
    env.take_problems();
    let claude = holds(env, AgentId::ClaudeCode);
    let grok = holds(env, AgentId::Grok);
    let cursor = held_in(&env.home.join(".cursor/mcp.json"), AgentId::ClaudeCode);
    let claude_gone = removed.contains(&AgentId::ClaudeCode);
    let grok_gone = removed.contains(&AgentId::Grok);
    let others = claude.foreign || grok.foreign || cursor.foreign || cursor.ours > 0;
    let off = grok_disabled(&config, SERVER);
    let grok_left = grok.ours > 0 && !grok_gone;
    let claude_left = claude.ours > 0 && !claude_gone;
    let switch = if off && (claude_gone || grok_gone) && !others && !grok_left && !claude_left {
        Some(false)
    } else if !off && grok_gone && claude_left && mcp::grok_reads(&config, "claude") {
        Some(true)
    } else {
        None
    };
    if let Some(turn_off) = switch
        && grok_here
    {
        let edit = removal_edit(env, AgentId::Grok, &grok_path, |text| {
            let text = if grok_gone {
                without_bridge(text, AgentId::Grok)?
            } else {
                text.to_owned()
            };
            if turn_off {
                settings::toml_list(&text, &[], "disabled_mcp_servers", &[SERVER.into()])
            } else {
                settings::toml_unlist(&text, &[], "disabled_mcp_servers", SERVER)
            }
        });
        match edit {
            Ok(edit) => {
                edits.retain(|e| e.path != edit.path);
                edits.push(edit);
                notes.push(if turn_off {
                    format!("Grok Build also reads Claude Code’s servers, so `{SERVER}` is turned off in Grok Build")
                } else {
                    format!("Takes `{SERVER}` out of Grok Build’s list of turned-off servers")
                });
            }
            // The bridge still gives Grok only its own access.
            Err(_) if grok_gone && turn_off => notes.push(
                "Grok Build also reads the entry of Claude Code, and gets only its own access through it".into(),
            ),
            Err(_) => {}
        }
    }
    notes.extend(kept);
    notes.push("Undo puts these entries back. Access at the gateway does not change".into());
    let title = format!("Remove {LABEL} from {}", names(&removed));
    let stamp = format!("{}:remove", change::stamp(&edits));
    Ok(Removal {
        preview: Preview {
            title,
            notes,
            edits,
            stamp,
        },
        agents: removed,
    })
}
