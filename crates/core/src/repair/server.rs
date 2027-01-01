//! Documented flags on existing registrations. The rest of the
//! registration, including credentials, never goes in the preview.
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};

use super::{Preview, Receipt, change, setting, settings};
use crate::{AgentId, Env, Scan, scan};

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ServerAction {
    pub agent: AgentId,
    pub name: String,
    pub path: PathBuf,
    pub enabled: bool,
    // A saved or compared switch belongs to a specific registration, even before preview.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub expected: Option<String>,
}

pub(super) fn current<'a>(scan: &'a Scan, action: &ServerAction) -> Option<(bool, &'a str)> {
    scan.servers.iter().find_map(|server| {
        let place = server.places.iter().find(|place| {
            place.editable
                && place.agent == action.agent
                && place.name == action.name
                && place.path == action.path
        })?;
        if action
            .expected
            .as_ref()
            .is_some_and(|id| id != &server.identity_hash)
        {
            return None;
        }
        Some((place.on?, server.identity_hash.as_str()))
    })
}

fn flag(env: &Env, action: &ServerAction) -> anyhow::Result<&'static str> {
    let path = &action.path;
    Ok(match action.agent {
        AgentId::Codex if *path == env.home.join(".codex/config.toml") => "enabled",
        AgentId::Grok if *path == env.home.join(".grok/config.toml") => "enabled",
        AgentId::OpenCode
            if ["opencode.json", "opencode.jsonc"]
                .iter()
                .any(|file| *path == env.home.join(".config/opencode").join(file)) =>
        {
            "disabled"
        }
        _ => bail!("this server is read only"),
    })
}

pub(super) fn switched(text: &str, action: &ServerAction) -> anyhow::Result<String> {
    let name = &action.name;
    let on = action.enabled;
    match action.agent {
        AgentId::Codex => settings::toml_flag(text, &["mcp_servers", name], "enabled", on),
        AgentId::Grok => {
            // grok mcp enable/disable edits both settings for a native entry.
            let text = if on {
                settings::toml_unlist(text, &[], "disabled_mcp_servers", name)?
            } else {
                settings::toml_list(
                    text,
                    &[],
                    "disabled_mcp_servers",
                    std::slice::from_ref(name),
                )?
            };
            settings::toml_flag(&text, &["mcp_servers", name], "enabled", on)
        }
        AgentId::OpenCode => settings::opencode_server(text, name, on),
        _ => bail!("this server is read only"),
    }
}

pub fn preview_server(env: &Env, scan: &Scan, action: &ServerAction) -> anyhow::Result<Preview> {
    preview_servers(env, scan, std::slice::from_ref(action))
}

/// Compose switches in memory. Two changes to one file must never overwrite
/// each other or require separate confirmations and undo records.
pub fn preview_servers(
    env: &Env,
    scan: &Scan,
    actions: &[ServerAction],
) -> anyhow::Result<Preview> {
    ensure!(!actions.is_empty(), "choose at least one server switch");
    let mut by_file: BTreeMap<&Path, Vec<&ServerAction>> = BTreeMap::new();
    let mut seen = BTreeSet::new();
    let mut notes = Vec::new();
    let mut identities = Vec::new();
    for action in actions {
        let (old, identity) = current(scan, action)
            .context("server changed or no longer editable. Refresh and review it again")?;
        identities.push(identity);
        ensure!(old != action.enabled, "the server is already set that way");
        ensure!(
            seen.insert((action.agent, &action.name)),
            "choose each server only once per agent"
        );
        let flag = flag(env, action)?;
        by_file.entry(&action.path).or_default().push(action);
        let on = action.enabled;
        let value = if flag == "enabled" { on } else { !on };
        let note = if action.agent == AgentId::Grok {
            let how = if on {
                "Remove this name from"
            } else {
                "Add this name to"
            };
            format!(
                "Set `{flag}` to `{value}`. {how} `disabled_mcp_servers` in your Grok Build settings"
            )
        } else {
            format!("Set `{flag}` to `{value}`. Other settings stay in place")
        };
        notes.push(if actions.len() == 1 {
            note
        } else {
            format!("{} · {} — {note}", action.agent.name(), action.name)
        });
    }
    let mut edits = Vec::with_capacity(by_file.len());
    let mut targets = BTreeSet::new();
    for (path, group) in by_file {
        let mut edit = setting(env, path, |text| {
            group
                .iter()
                .try_fold(text.to_owned(), |text, action| switched(&text, action))
        })?
        .context("the server is already set that way")?;
        ensure!(
            targets.insert(edit.path.clone()),
            "two agents use the same settings file. Review one at a time"
        );
        // One line of JSON or inline TOML can contain the whole configuration.
        edit.lines.clear();
        edits.push(edit);
    }
    let title = match actions {
        [one] => format!(
            "Turn {} {} in {}",
            if one.enabled { "on" } else { "off" },
            one.name,
            one.agent.name()
        ),
        _ => format!("Change {} MCP server switches", actions.len()),
    };
    Ok(Preview {
        title,
        notes,
        // The scan that supplied the name may predate the file read. A reused
        // name must not redirect this preview to a different registration.
        stamp: crate::hash::sha256_hex(&serde_json::to_vec(&(change::stamp(&edits), identities))?),
        edits,
    })
}

pub fn change_server(env: &Env, action: &ServerAction, stamp: &str) -> anyhow::Result<Receipt> {
    change_servers(env, std::slice::from_ref(action), stamp)
}

pub fn change_servers(env: &Env, actions: &[ServerAction], stamp: &str) -> anyhow::Result<Receipt> {
    let preview = preview_servers(env, &scan(env), actions)?;
    ensure!(
        preview.stamp == stamp,
        "the files have changed since the preview"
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
    if actions
        .iter()
        .any(|action| current(&after, action).map(|(on, _)| on) != Some(action.enabled))
    {
        change::undo(env, &receipt.id).context("could not restore the previous settings")?;
        bail!("a server setting did not take effect, so the change was undone");
    }
    Ok(receipt)
}
