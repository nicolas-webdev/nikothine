//! Use the same plugin switches as the four agent profiles in agents/.
use super::{Label, Preview, Receipt, apply_edits, setting, settings, stamp};
use crate::{AgentId, Env, Scan, model::Scope};
use anyhow::ensure;

pub fn preview(env: &Env, scan: &Scan) -> anyhow::Result<Preview> {
    let mut edits = Vec::new();
    let mut notes = Vec::new();
    let mut flagged = super::sync::outdated_names(env, scan);
    for cell in scan.skills.iter().flat_map(|s| &s.cells) {
        for entry in &cell.entries {
            if let Scope::Plugin(name) = &entry.scope
                && !entry.findings.is_empty()
            {
                flagged.insert((cell.agent, name.clone()));
            }
        }
    }
    for (agent, file) in [
        (AgentId::ClaudeCode, ".claude/settings.json"),
        (AgentId::Codex, ".codex/config.toml"),
        (AgentId::Grok, ".grok/config.toml"),
        (AgentId::Antigravity, ".gemini/config/config.json"),
    ] {
        let path = env.home.join(file);
        let mut ids = Vec::new();
        if !flagged.iter().any(|(a, _)| *a == agent) {
            continue;
        }
        let active: Vec<String> = if agent == AgentId::ClaudeCode {
            env.json(&path)["enabledPlugins"]
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(_, v)| **v == true)
                .map(|(id, _)| id.clone())
                .collect()
        } else if agent == AgentId::Codex {
            env.toml(&path)
                .get("plugins")
                .and_then(|v| v.as_table())
                .into_iter()
                .flatten()
                .filter(|(_, v)| v.get("enabled").and_then(|x| x.as_bool()) == Some(true))
                .map(|(id, _)| id.clone())
                .collect()
        } else {
            Vec::new()
        };
        for (_, name) in flagged.iter().filter(|(a, _)| *a == agent) {
            if matches!(agent, AgentId::Antigravity | AgentId::Grok) {
                ids.push(name.clone());
                continue;
            }
            let matches: Vec<&String> = active
                .iter()
                .filter(|id| id.split('@').next() == Some(name.as_str()))
                .collect();
            match matches.as_slice() {
                [id] => ids.push((*id).clone()),
                [] if agent == AgentId::ClaudeCode
                    && scan
                        .agents
                        .iter()
                        .filter(|a| a.id == agent)
                        .flat_map(|a| &a.roots)
                        .any(|r| {
                            r.scope == Scope::Plugin(name.clone())
                                && r.path.starts_with(env.home.join(".claude/plugins/synced"))
                        }) =>
                {
                    ids.push(format!("{name}@synced"))
                }
                _ => notes.push(format!(
                    "Skipped ambiguous or unmanaged plugin {name} in {}",
                    agent.name()
                )),
            }
        }
        if ids.is_empty() {
            continue;
        }
        if let Some(mut edit) = setting(env, &path, |text| {
            if matches!(agent, AgentId::ClaudeCode | AgentId::Antigravity) {
                return settings::disable_json_plugins(text, &ids, agent == AgentId::ClaudeCode);
            }
            if agent == AgentId::Grok {
                let disabled = settings::toml_list(text, &["plugins"], "disabled", &ids)?;
                return ids.iter().try_fold(disabled, |current, id| {
                    settings::toml_unlist(&current, &["plugins"], "enabled", id)
                });
            }
            ids.iter().try_fold(text.to_owned(), |current, id| {
                settings::toml_flag(&current, &["plugins", id], "enabled", false)
            })
        })? {
            edit.lines.clear();
            edits.push(edit);
            notes.extend(ids.iter().map(|id| format!("{} · {id}", agent.name())));
        }
    }
    for (agent, name) in flagged {
        if matches!(agent, AgentId::OpenCode | AgentId::Fx) {
            notes.push(format!(
                "{} · {name} has no supported plugin switch",
                agent.name()
            ));
        }
    }
    Ok(Preview {
        title: "Disable flagged plugins".into(),
        notes,
        stamp: stamp(&edits),
        edits,
    })
}

pub fn disable(env: &Env, expected: &str) -> anyhow::Result<Receipt> {
    let plan = preview(env, &crate::scan(env))?;
    ensure!(
        !plan.edits.is_empty() && plan.stamp == expected,
        "Plugins changed. Preview again."
    );
    apply_edits(
        env,
        Label {
            fix: "disable-plugins",
            title: &plan.title,
            skill: None,
        },
        &plan.edits,
    )
}
