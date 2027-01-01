use std::collections::BTreeSet;
use std::path::PathBuf;

use anyhow::{Context, bail, ensure};

use super::{
    Edit, Preview, Receipt, change, grok_config, names, opencode_config, setting, settings,
};
use crate::{AgentId, Env, NewServer, PublicServer, Scan, ServerTarget, mcp, scan};

pub fn preview_zapier(env: &Env, before: &Scan, agents: &[AgentId]) -> anyhow::Result<Preview> {
    preview_public(env, before, agents, PublicServer::Zapier)
}

pub fn preview_public(
    env: &Env,
    before: &Scan,
    agents: &[AgentId],
    service: PublicServer,
) -> anyhow::Result<Preview> {
    let (_, label, _) = service.details();
    let notes = if service == PublicServer::Zapier {
        vec![
            "Add the public Zapier MCP server. Sign in to the same Zapier account in each agent to share its apps and actions".into(),
            "Undo restores these settings. Revoke access separately in Zapier".into(),
        ]
    } else {
        vec![format!(
            "Add the public {label} MCP server. Sign in separately in the agent. No credentials are copied."
        )]
    };
    preview(env, before, agents, &registration(service), label, notes)
}

fn registration(service: PublicServer) -> NewServer {
    let (name, _, url) = service.details();
    NewServer {
        name: name.into(),
        target: ServerTarget::Remote { url: url.into() },
    }
}

/// For a server that you found or typed. Only for this Mac, because no other machine may name an
/// address or a command.
pub fn preview_new_server(
    env: &Env,
    before: &Scan,
    agents: &[AgentId],
    new: &NewServer,
) -> anyhow::Result<Preview> {
    ensure!(!env.over_ssh, "add this server on the machine itself");
    new.check()?;
    let text = new.target.text();
    let mut notes = match &new.target {
        ServerTarget::Remote { url } => {
            let host = url.split('/').nth(2).unwrap_or_default();
            vec![
                format!("Connects to {text}"),
                format!(
                    "{host} sees what the agent sends to it. If it needs an account, sign in from the agent"
                ),
            ]
        }
        ServerTarget::Program { .. } => vec![
            format!("Runs `{text}` each time the agent starts"),
            format!(
                "It runs with your rights on {}. Add it only if you trust who made it",
                crate::THIS_MACHINE
            ),
        ],
    };
    if let ServerTarget::Program { command } = &new.target {
        let program = &command[0];
        let found = if program.contains('/') {
            env.expand(program).is_file()
        } else {
            env.find_binary(program).is_some()
        };
        if !found {
            notes.push(format!(
                "`{program}` is not installed here. The server starts once you install it"
            ));
        }
    }
    preview(env, before, agents, new, &new.name, notes)
}

fn preview(
    env: &Env,
    before: &Scan,
    agents: &[AgentId],
    new: &NewServer,
    label: &str,
    mut notes: Vec<String>,
) -> anyhow::Result<Preview> {
    let name = new.name.as_str();
    let same = new.identity_hash();
    let selected: BTreeSet<_> = agents.iter().copied().collect();
    ensure!(!selected.is_empty(), "choose at least one agent");
    let installed = |id| before.agents.iter().any(|agent| agent.id == id);
    let mut affected = selected.clone();
    let mut inherited = None;
    let mut writes = selected.clone();
    if installed(AgentId::Grok)
        && (selected.contains(&AgentId::ClaudeCode) || selected.contains(&AgentId::Grok))
    {
        let config = grok_settings(env, before)?;
        let disabled = grok_disabled(&config, name);
        ensure!(
            !disabled || !selected.contains(&AgentId::Grok),
            "{label} is disabled in Grok Build"
        );
        if selected.contains(&AgentId::ClaudeCode) && mcp::grok_reads(&config, "claude") {
            writes.remove(&AgentId::Grok);
            affected.insert(AgentId::Grok);
            inherited = Some(!disabled);
            notes.push(if disabled {
                format!("Grok Build reads Claude Code’s servers but has {label} turned off")
            } else {
                "Grok Build also gets this server from Claude Code, without a second entry".into()
            });
        }
    }
    for &id in &affected {
        ensure!(installed(id), "{} is not installed here", id.name());
        for server in &before.servers {
            for place in server.places.iter().filter(|p| p.agent == id) {
                if server.identity_hash == same && !selected.contains(&id) {
                    continue;
                }
                ensure!(
                    server.identity_hash != same,
                    "{label} is already registered in {}",
                    id.name()
                );
                ensure!(
                    mcp::normal(&place.name) != mcp::normal(name),
                    "another server uses the name {name} in {}",
                    id.name()
                );
            }
        }
    }

    let mut edits = Vec::new();
    for agent in writes {
        let edit = edit_settings(env, before, agent, label, |text| {
            settings::add_mcp(text, agent, new)
        })?;
        edits.push(edit);
    }
    let title = format!("Add {label} to {}", names(&affected));
    let stamp = format!("{}:{inherited:?}", change::stamp(&edits));
    Ok(Preview {
        title,
        notes,
        edits,
        stamp,
    })
}

pub fn add_zapier(env: &Env, agents: &[AgentId], stamp: &str) -> anyhow::Result<Receipt> {
    add_public(env, agents, PublicServer::Zapier, stamp)
}

pub fn add_public(
    env: &Env,
    agents: &[AgentId],
    service: PublicServer,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let (_, label, _) = service.details();
    let preview = preview_public(env, &scan(env), agents, service)?;
    add(env, agents, &registration(service), label, &preview, stamp)
}

pub fn add_new_server(
    env: &Env,
    agents: &[AgentId],
    new: &NewServer,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let preview = preview_new_server(env, &scan(env), agents, new)?;
    add(env, agents, new, &new.name, &preview, stamp)
}

fn add(
    env: &Env,
    agents: &[AgentId],
    new: &NewServer,
    label: &str,
    preview: &Preview,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let same = new.identity_hash();
    apply(env, agents, |_| same.clone(), label, preview, stamp)
}

pub(super) fn grok_settings(env: &Env, before: &Scan) -> anyhow::Result<toml::Table> {
    let path = grok_config(env);
    ensure!(
        !before.problems.iter().any(|p| p.path == path),
        "check the unreadable Grok Build settings first"
    );
    Ok(env.toml(&path))
}

pub(super) fn grok_disabled(config: &toml::Table, name: &str) -> bool {
    config
        .get("disabled_mcp_servers")
        .and_then(|v| v.as_array())
        .is_some_and(|list| list.iter().any(|v| v.as_str() == Some(name)))
}

/// The file in which an agent keeps its MCP servers.
fn settings_of(env: &Env, agent: AgentId) -> PathBuf {
    match agent {
        AgentId::ClaudeCode => env.home.join(".claude.json"),
        AgentId::Codex => env.home.join(".codex/config.toml"),
        AgentId::Grok => grok_config(env),
        AgentId::OpenCode => opencode_config(env),
        AgentId::Antigravity => env.home.join(".gemini/config/mcp_config.json"),
        AgentId::Fx => env.home.join(".fx/mcp.json"),
    }
}

/// Changes the MCP settings of one agent. The preview shows no lines of the file.
pub(super) fn edit_settings(
    env: &Env,
    before: &Scan,
    agent: AgentId,
    label: &str,
    change: impl Fn(&str) -> anyhow::Result<String>,
) -> anyhow::Result<Edit> {
    let path = settings_of(env, agent);
    ensure!(
        !before.problems.iter().any(|p| p.path == path),
        "check the unreadable {} settings first",
        agent.name()
    );
    ensure!(
        !path
            .ancestors()
            .take_while(|p| *p != env.home)
            .any(|p| p.is_symlink()),
        "{} settings use a symbolic link. Add {label} in the agent instead",
        agent.name()
    );
    let mut edit = setting(env, &path, change)?.context("the server is already registered")?;
    edit.lines.clear();
    Ok(edit)
}

/// Makes the edits of a preview, and takes them back unless every agent then has its server.
pub(super) fn apply(
    env: &Env,
    agents: &[AgentId],
    identity: impl Fn(AgentId) -> String,
    label: &str,
    preview: &Preview,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    ensure!(
        preview.stamp == stamp,
        "the settings changed since the preview"
    );
    let receipt = change::apply(
        env,
        change::Label {
            fix: "mcp-server",
            title: &preview.title,
            skill: None,
        },
        &preview.edits,
    )?;
    let after = scan(env);
    let registered = |id: &AgentId| {
        let same = identity(*id);
        after.servers.iter().any(|server| {
            server.identity_hash == same
                && server
                    .places
                    .iter()
                    .any(|p| p.agent == *id && p.on == Some(true))
        })
    };
    if !agents.iter().all(registered) {
        change::undo(env, &receipt.id).context("could not restore the previous settings")?;
        bail!("{label} did not appear in every selected agent. The settings were restored");
    }
    Ok(receipt)
}
