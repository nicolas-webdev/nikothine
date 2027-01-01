//! What you can do to one skill in one agent: turn it on or off, add, move and delete it.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};

use super::change::{self, Edit, Label, Receipt, What, place, undo};
use super::{grok_config, names, opencode_config, setting, settings, sync};
use crate::agents;
use crate::env::Env;
use crate::model::{AgentId, Cell, Entry, Load, OffReason, Scan, Skill, Switch};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Action {
    Switch {
        skill: String,
        agent: AgentId,
        on: bool,
    },
    /// Gives the agent the skill at `from`.
    Add {
        skill: String,
        agent: AgentId,
        from: PathBuf,
        way: Way,
    },
    Delete {
        skill: String,
        path: PathBuf,
    },
    /// Makes every other copy of yours the same as the one at `from`, and keeps it that way.
    Sync {
        skill: String,
        from: PathBuf,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Way {
    /// Both agents use one folder, so a change to the skill reaches both.
    Link,
    Copy,
    Move,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Preview {
    pub title: String,
    /// What else changes, because agents read each other's folders.
    pub notes: Vec<String>,
    pub edits: Vec<Edit>,
    pub stamp: String,
}

impl Action {
    fn skill(&self) -> &str {
        match self {
            Action::Switch { skill, .. }
            | Action::Add { skill, .. }
            | Action::Delete { skill, .. }
            | Action::Sync { skill, .. } => skill,
        }
    }

    fn kind(&self) -> &'static str {
        match self {
            Action::Switch { on: true, .. } => "turn-on",
            Action::Switch { on: false, .. } => "turn-off",
            Action::Add { way: Way::Move, .. } => "move",
            Action::Add { .. } => "add",
            Action::Delete { .. } => "delete",
            Action::Sync { .. } => "sync",
        }
    }
}

pub fn preview(env: &Env, scan: &Scan, action: &Action) -> anyhow::Result<Preview> {
    let name = action.skill();
    let skill = scan.skills.iter().find(|s| s.name == name);
    let skill =
        skill.with_context(|| format!("no agent on this machine has a skill named {name}"))?;
    let (title, notes, edits) = match action {
        Action::Switch { agent, on, .. } => {
            let state = if *on { "on" } else { "off" };
            let title = format!("Turn {state} {name} in {}", agent.name());
            (title, Vec::new(), switch(env, skill, *agent, *on)?)
        }
        Action::Add {
            agent, from, way, ..
        } => add(env, scan, skill, *agent, from, *way)?,
        Action::Delete { path, .. } => delete(env, scan, skill, path)?,
        Action::Sync { from, .. } => {
            let copy = entry(skill, from)?.copy.as_ref();
            let synced = sync::sync(env, scan, skill, copy.context("this link leads nowhere")?)?;
            (format!("Sync {name}"), synced.notes, synced.edits)
        }
    };
    Ok(Preview {
        title,
        notes,
        stamp: change::stamp(&edits),
        edits,
    })
}

/// Makes the change, then scans again. When the agent does not do what was asked, for example
/// because another setting decides, everything is put back.
///
/// `stamp` is the one of the preview you saw. Only a switch may go without one.
pub fn change(env: &Env, action: &Action, stamp: Option<&str>) -> anyhow::Result<Receipt> {
    let before = crate::scan(env);
    let preview = preview(env, &before, action)?;
    match stamp {
        Some(stamp) => ensure!(
            preview.stamp == stamp,
            "the files have changed since the preview"
        ),
        None => ensure!(
            matches!(action, Action::Switch { .. }),
            "this change needs a preview first"
        ),
    }
    let label = Label {
        fix: action.kind(),
        title: &preview.title,
        skill: Some(action.skill()),
    };
    let receipt = change::apply(env, label, &preview.edits)?;
    let cell = |scan: &Scan, agent: AgentId| loads(scan, action.skill(), agent);
    let wrong = match action {
        Action::Switch { agent, on, .. } => {
            (cell(&crate::scan(env), *agent) != *on).then_some(*agent)
        }
        Action::Add { agent, .. } => (!cell(&crate::scan(env), *agent)).then_some(*agent),
        Action::Delete { .. } => None,
        Action::Sync { .. } => {
            let after = crate::scan(env);
            let mut agents = after.agents.iter().map(|a| &a.id);
            agents
                .find(|a| cell(&before, **a) && !cell(&after, **a))
                .copied()
        }
    };
    if let Some(agent) = wrong {
        undo(env, &receipt.id).context("the change did not work, and could not be put back")?;
        bail!(
            "another setting of {} decides about this skill, so nothing was changed",
            agent.name()
        );
    }
    Ok(receipt)
}

pub(super) fn loads(scan: &Scan, skill: &str, agent: AgentId) -> bool {
    let skill = scan.skills.iter().find(|s| s.name == skill);
    let cell = skill.and_then(|s| s.cells.iter().find(|c| c.agent == agent));
    cell.is_some_and(is_loaded)
}

fn is_loaded(cell: &Cell) -> bool {
    cell.entries.iter().any(Entry::is_loaded)
}

fn cell(skill: &Skill, agent: AgentId) -> anyhow::Result<&Cell> {
    let cell = skill.cells.iter().find(|c| c.agent == agent);
    cell.with_context(|| format!("{} is not on this machine", agent.name()))
}

/// The file that holds an agent's setting for one skill.
pub(super) fn switch_file(env: &Env, agent: AgentId) -> anyhow::Result<PathBuf> {
    Ok(match agent {
        AgentId::ClaudeCode => env.home.join(".claude/settings.json"),
        AgentId::Codex => env.home.join(".codex/config.toml"),
        AgentId::Grok => grok_config(env),
        AgentId::OpenCode => opencode_config(env),
        AgentId::Antigravity => env.home.join(".gemini/config/skills.json"),
        AgentId::Fx => bail!("fx has no switch for a skill"),
    })
}

/// The new text of that file.
pub(super) fn switch_text(
    env: &Env,
    skill: &Skill,
    agent: AgentId,
    on: bool,
    text: &str,
) -> anyhow::Result<String> {
    let cell = cell(skill, agent)?;
    match (&cell.switch, on) {
        (Switch::None { why }, _) => bail!("{why}"),
        (Switch::On, true) | (Switch::Off, false) => {
            bail!("it is {} already", if on { "on" } else { "off" })
        }
        _ => {}
    }
    // Several copies with one name can have several names to call them by.
    let calls: BTreeSet<&str> = cell.entries.iter().map(|e| e.call_name.as_str()).collect();
    let folders: BTreeSet<String> = cell
        .entries
        .iter()
        .filter_map(|e| Some(e.path.file_name()?.to_string_lossy().into_owned()))
        .collect();
    let folders: BTreeSet<&str> = folders.iter().map(String::as_str).collect();
    let all = |names: &BTreeSet<&str>, edit: &dyn Fn(&str, &str) -> anyhow::Result<String>| {
        let mut names = names.iter();
        names.try_fold(text.to_string(), |text, name| edit(&text, name))
    };
    match agent {
        AgentId::ClaudeCode => all(&calls, &|text, name| {
            settings::claude_switch(text, name, on)
        }),
        AgentId::Codex => {
            let is_it = |path: &str| {
                let path = env.expand(path);
                let mut entries = cell.entries.iter();
                entries.any(|e| e.path == path || e.path.join("SKILL.md") == path)
            };
            all(&calls, &|text, name| {
                settings::codex_switch(text, name, is_it, on)
            })
        }
        AgentId::Grok if on => settings::toml_unlist(text, &["skills"], "disabled", &skill.name),
        AgentId::Grok => {
            let name = std::slice::from_ref(&skill.name);
            settings::toml_list(text, &["skills"], "disabled", name)
        }
        AgentId::OpenCode => all(&calls, &|text, name| match on {
            true => settings::opencode_allow(text, name),
            false => settings::opencode_deny(text, &[name.to_string()]),
        }),
        AgentId::Antigravity => all(&folders, &|text, name| {
            settings::antigravity_switch(text, name, on)
        }),
        AgentId::Fx => bail!("fx has no switch for a skill"),
    }
}

fn switch(env: &Env, skill: &Skill, agent: AgentId, on: bool) -> anyhow::Result<Vec<Edit>> {
    let edit = setting(env, &switch_file(env, agent)?, |text| {
        switch_text(env, skill, agent, on, text)
    });
    Ok(edit?.into_iter().collect())
}

type Parts = (String, Vec<String>, Vec<Edit>);

fn add(
    env: &Env,
    scan: &Scan,
    skill: &Skill,
    agent: AgentId,
    from: &Path,
    way: Way,
) -> anyhow::Result<Parts> {
    let entry = entry(skill, from)?;
    let copy = entry.copy.as_ref().context("this link leads nowhere")?;
    ensure!(
        !super::in_trash(entry),
        "this skill is in the trash folder of Claude Code, so it cannot be given to another agent"
    );
    ensure!(
        !is_loaded(cell(skill, agent)?),
        "{} loads this skill already",
        agent.name()
    );
    let folder = agents::own_folder(agent, env);
    let to = folder.join(from.file_name().context("a path without a name")?);
    let reads = |agent: AgentId| agents::reads(agent, env, &folder);
    let name = &skill.name;
    let (title, mut edits, gone) = match way {
        Way::Link => {
            ensure!(
                agent != AgentId::Fx,
                "fx does not follow links in its own folder, so make a copy"
            );
            ensure!(
                entry.scope == crate::Scope::User,
                "an update can move this folder, so make a copy"
            );
            let title = format!("Add {name} to {}", agent.name());
            (title, vec![Edit::link(env, &to, copy)?], BTreeSet::new())
        }
        Way::Copy => {
            let title = format!("Copy {name} to {}", agent.name());
            let edit = Edit::copy(env, copy, &to)?;
            (title, vec![edit], BTreeSet::new())
        }
        Way::Move => {
            unlocked(entry)?;
            let title = format!("Move {name} to {}", agent.name());
            let at = place(from);
            let mut gone = BTreeSet::from([at.clone()]);
            let mut edits = Vec::new();
            if at.is_symlink() {
                edits.push(Edit::link(env, &to, copy)?);
            } else {
                edits.push(Edit::copy(env, copy, &to)?);
                // They follow the folder, so that their agents keep the skill.
                for link in links_to(scan, copy, &at) {
                    if place(&to) == link {
                        gone.insert(link);
                    } else {
                        edits.push(Edit::relink(env, &link, &place(&to))?);
                    }
                }
            }
            let mut old = Edit::remove(env, &at)?;
            if let What::RemoveFolder { .. } = old.what {
                old.what = What::MoveFolder { to: place(&to) };
            }
            edits.push(old);
            (title, edits, gone)
        }
    };
    edits.dedup_by(|a, b| a.path == b.path);
    let gains = others(skill, agent, |c| {
        !is_loaded(c) && c.switch != Switch::Off && reads(c.agent)
    });
    let loses = others(skill, agent, |c| loses(c, &gone) && !reads(c.agent));
    let mut notes = Vec::new();
    if !gains.is_empty() {
        let read = if gains.len() == 1 { "reads" } else { "read" };
        notes.push(format!(
            "{} {read} that folder too, and will also get the skill",
            names(&gains)
        ));
    }
    notes.extend(lost(&loses));
    Ok((title, notes, edits))
}

fn delete(env: &Env, scan: &Scan, skill: &Skill, path: &Path) -> anyhow::Result<Parts> {
    let entry = entry(skill, path)?;
    unlocked(entry)?;
    let at = place(path);
    let mut gone = BTreeSet::from([at.clone()]);
    // Without the folder, the links to it would lead nowhere.
    if let Some(copy) = entry.copy.as_ref().filter(|_| !at.is_symlink()) {
        gone.extend(links_to(scan, copy, &at));
    }
    let edits: anyhow::Result<Vec<Edit>> = gone.iter().map(|p| Edit::remove(env, p)).collect();
    let agents = skill.cells.iter().filter(|c| loses(c, &gone));
    let agents: BTreeSet<AgentId> = agents.map(|c| c.agent).collect();
    let title = format!("Delete {} from {}", skill.name, env.short(path));
    Ok((title, lost(&agents).into_iter().collect(), edits?))
}

fn entry<'a>(skill: &'a Skill, path: &Path) -> anyhow::Result<&'a Entry> {
    let mut entries = skill.cells.iter().flat_map(|c| &c.entries);
    let entry = entries.find(|e| e.path == path);
    entry.with_context(|| format!("{} is not a place of this skill", path.display()))
}

fn unlocked(entry: &Entry) -> anyhow::Result<()> {
    match &entry.locked {
        Some(why) => bail!("{why}"),
        None => Ok(()),
    }
}

/// Every link in a skill folder that leads to this copy, apart from the one at `not`.
pub(crate) fn links_to(scan: &Scan, copy: &Path, not: &Path) -> BTreeSet<PathBuf> {
    let cells = scan.skills.iter().flat_map(|s| &s.cells);
    let entries = cells.flat_map(|c| &c.entries);
    entries
        .filter(|e| e.copy.as_deref() == Some(copy))
        .map(|e| place(&e.path))
        .filter(|p| p != not && p.is_symlink())
        .collect()
}

/// Whether the agent has the skill now and will not have it any more. A copy that stood behind the
/// one that goes away takes over.
fn loses(cell: &Cell, gone: &BTreeSet<PathBuf>) -> bool {
    let waits = |e: &Entry| matches!(e.load, Load::Off(OffReason::Shadowed { .. }));
    let mut usable = cell.entries.iter().filter(|e| e.is_loaded() || waits(e));
    is_loaded(cell) && usable.all(|e| gone.contains(&place(&e.path)))
}

fn others(skill: &Skill, not: AgentId, is: impl Fn(&Cell) -> bool) -> BTreeSet<AgentId> {
    let cells = skill.cells.iter().filter(|c| c.agent != not && is(c));
    cells.map(|c| c.agent).collect()
}

fn lost(agents: &BTreeSet<AgentId>) -> Option<String> {
    let lose = if agents.len() == 1 { "loses" } else { "lose" };
    (!agents.is_empty()).then(|| format!("{} {lose} the skill", names(agents)))
}
