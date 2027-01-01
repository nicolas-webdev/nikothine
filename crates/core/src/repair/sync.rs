//! Finds copies of one skill, and versions of one plugin, that are no longer the same.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use anyhow::{Context, bail, ensure};

use super::change::{self, Edit, place};
use super::{Fix, Mode, count, names};
use crate::agents;
use crate::env::Env;
use crate::installer::Managed;
use crate::model::{AgentId, Entry, Owner, Scan, Scope, Skill, SkillCopy};

/// One folder of a skill that you or your installer keep. Plugins, agents and your claude.ai
/// account have skills with the same names from other authors, and those are not the same skill.
struct Own<'a> {
    copy: &'a SkillCopy,
    entries: Vec<&'a Entry>,
    /// Those that load it.
    agents: BTreeSet<AgentId>,
}

fn own<'a>(scan: &'a Scan, skill: &'a Skill) -> Vec<Own<'a>> {
    let mut found: BTreeMap<&Path, Own> = BTreeMap::new();
    for cell in &skill.cells {
        for entry in &cell.entries {
            let deleted = super::in_trash(entry);
            let Some(id) = entry.copy.as_deref().filter(|_| !deleted) else {
                continue;
            };
            let Some(copy) = scan.copy(id) else {
                continue;
            };
            let kept = matches!(
                copy.owner,
                Owner::Unknown | Owner::Installer(_) | Owner::SkillsCli
            );
            if entry.scope != Scope::User || !kept {
                continue;
            }
            let own = found.entry(id).or_insert_with(|| Own {
                copy,
                entries: Vec::new(),
                agents: BTreeSet::new(),
            });
            own.entries.push(entry);
            if entry.is_loaded() {
                own.agents.insert(cell.agent);
            }
        }
    }
    found.into_values().collect()
}

fn changed(folder: &Path) -> Option<SystemTime> {
    let mut newest = None;
    let mut left = vec![folder.to_path_buf()];
    while let Some(dir) = left.pop() {
        for entry in std::fs::read_dir(dir).ok()?.flatten() {
            let about = entry.metadata().ok()?;
            if about.is_dir() {
                left.push(entry.path());
            } else if entry.file_name() != ".DS_Store" {
                newest = newest.max(about.modified().ok());
            }
        }
    }
    newest
}

/// What an installer keeps wins, because it would come back. After that the newest one.
fn winner<'a, 'b>(copies: &'b [Own<'a>]) -> Option<&'b Own<'a>> {
    let rank = |own: &&Own| (own.copy.owner != Owner::Unknown, changed(&own.copy.id));
    copies.iter().max_by_key(rank)
}

/// The place of the copy that wins when you do not choose one.
pub fn newest(scan: &Scan, name: &str) -> anyhow::Result<PathBuf> {
    let skill = scan.skills.iter().find(|s| s.name == name);
    let skill = skill.with_context(|| {
        format!(
            "no agent on {} has a skill named {name}",
            crate::THIS_MACHINE
        )
    })?;
    let copies = own(scan, skill);
    let best = winner(&copies).with_context(|| format!("you have no copy of {name} yourself"))?;
    Ok(best.entries[0].path.clone())
}

pub(super) struct Synced {
    pub edits: Vec<Edit>,
    pub notes: Vec<String>,
}

/// Every other copy becomes a link to `from`, so that they cannot differ again.
pub(super) fn sync(env: &Env, scan: &Scan, skill: &Skill, from: &Path) -> anyhow::Result<Synced> {
    let copies = own(scan, skill);
    ensure!(
        copies.iter().any(|c| c.copy.id == from),
        "someone else keeps this copy, and an update can move it"
    );
    let managed = Managed::load(env);
    let kept = change::contents(from, managed.marker())?;
    let fx = agents::own_folder(AgentId::Fx, env);
    let mut out = Synced {
        edits: Vec::new(),
        notes: Vec::new(),
    };
    for other in copies.iter().filter(|c| c.copy.id != from) {
        match &other.copy.owner {
            Owner::Unknown => {}
            Owner::Installer(name) => bail!(
                "{name} keeps {} and would put it back, so use that copy",
                env.short(&other.copy.id)
            ),
            _ => bail!(
                "`npx skills` keeps {}, so use that copy",
                env.short(&other.copy.id)
            ),
        }
        let places: BTreeSet<PathBuf> = other.entries.iter().map(|e| place(&e.path)).collect();
        // Links to a folder that is swapped still lead to the right place.
        let folder = places.contains(&other.copy.id);
        for at in places.iter().filter(|p| !folder || **p == other.copy.id) {
            out.edits.push(
                if at.parent() == Some(&*place(&fx)) || at.starts_with(&fx) {
                    Edit::swap_for_copy(env, at, from)?
                } else if at.is_symlink() {
                    Edit::relink(env, at, from)?
                } else {
                    Edit::swap_for_link(env, at, from)?
                },
            );
        }
        if folder {
            let old = change::contents(&other.copy.id, managed.marker())?;
            let only = old.keys().filter(|p| !kept.contains_key(*p));
            let only: Vec<String> = only.map(|p| format!("`{}`", p.display())).collect();
            if !only.is_empty() {
                let shown = only.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
                let more = match only.len() {
                    0..=3 => String::new(),
                    n => format!(" and {} more", n - 3),
                };
                out.notes.push(format!(
                    "Only {} has {shown}{more}, and that goes to the Trash with it",
                    env.short(&other.copy.id)
                ));
            }
        }
    }
    ensure!(!out.edits.is_empty(), "there is no other copy to sync");
    Ok(out)
}

/// Skills that two agents load from two folders with different contents.
pub(super) fn out_of_sync(env: &Env, scan: &Scan) -> Option<Fix> {
    differences(env, scan, None)
}

fn differences(env: &Env, scan: &Scan, selected: Option<&BTreeSet<&str>>) -> Option<Fix> {
    let mut agents = BTreeSet::new();
    let mut skills = Vec::new();
    let mut edits = Vec::new();
    let mut wins = Vec::new();
    let mut versions = BTreeMap::new();
    let mut error = None;
    let managed = Managed::load(env);
    // Reading and comparing folders is the slow part, and one skill does not depend on another.
    let looked = crate::scan::in_parallel(&scan.skills, |skill| {
        if selected.is_some_and(|names| !names.contains(skill.name.as_str())) {
            return None;
        }
        let mut copies = own(scan, skill);
        copies.retain(|c| !c.agents.is_empty());
        if copies.len() < 2 {
            return None;
        }
        let folders: BTreeMap<_, _> = copies
            .iter()
            .filter_map(|c| {
                let id = &c.copy.id;
                Some((
                    id.clone(),
                    change::skill_version(id, managed.marker()).ok()?,
                ))
            })
            .collect();
        let same_text = copies.iter().all(|c| c.copy.hash == copies[0].copy.hash);
        let first = folders.values().next();
        if same_text
            && folders.values().all(|v| Some(v) == first)
            && (folders.is_empty() || folders.len() == copies.len())
        {
            return None;
        }
        let best = winner(&copies)?;
        let users: BTreeSet<AgentId> = copies.iter().flat_map(|c| c.agents.clone()).collect();
        let synced = if selected.is_some() && folders.len() != copies.len() {
            Err(anyhow::anyhow!("a skill folder could not be read"))
        } else {
            sync(env, scan, skill, &best.copy.id)
        };
        Some((
            skill.name.clone(),
            users,
            best.copy.id.clone(),
            synced,
            folders,
        ))
    });
    for (name, users, best, synced, folders) in looked.into_iter().flatten() {
        versions.extend(folders);
        skills.push(name);
        agents.extend(users);
        match synced {
            Ok(synced) => {
                edits.extend(synced.edits);
                wins.push(format!("`{}`", env.short(&best)));
            }
            Err(e) => error = Some(e),
        }
    }
    if skills.is_empty() {
        return None;
    }
    // What can be synced is offered, and the rest stays in the list for the next look.
    let edits = match error {
        Some(error) if edits.is_empty() || selected.is_some() => Err(error),
        _ => Ok(edits),
    };
    let title = match skills.as_slice() {
        [one] => format!("{one} is out of sync"),
        all => format!("{} are out of sync", count(all.len())),
    };
    let fix = Fix::new(
        "out-of-sync",
        title,
        "Agents have their own copies, and one copy has changed. They no longer do the same.",
        "Use the newest copy everywhere",
    );
    let kept = match wins.as_slice() {
        [one] => format!("{one} stays, and the other copies become links to it"),
        all => format!(
            "The newest copy of each stays ({}{}), and the others become links to it",
            all[..all.len().min(3)].join(", "),
            if all.len() > 3 { " and more" } else { "" }
        ),
    };
    Some(Fix {
        agents: agents.into_iter().collect(),
        skills,
        versions: Some(versions),
        note: Some(format!(
            "{kept}, so they cannot differ again. \
             To keep another copy, open the skill"
        )),
        mode: Mode::Review,
        ..fix.edited(edits)
    })
}

/// A desktop choice to keep one skill must not prevent a repair of unrelated
/// skills. Only the named skills participate, even if new differences appear.
fn selected(env: &Env, scan: &Scan, names: &[String]) -> anyhow::Result<super::Preview> {
    ensure!(
        scan.problems.is_empty(),
        "check unreadable settings before combining skills"
    );
    let allowed: BTreeSet<_> = names.iter().map(String::as_str).collect();
    ensure!(
        !allowed.is_empty() && allowed.len() == names.len(),
        "choose one or more distinct skills"
    );
    let fix =
        differences(env, scan, Some(&allowed)).context("the selected skills no longer differ")?;
    if let Some(why) = fix.error {
        bail!("{why}");
    }
    ensure!(
        fix.skills.len() == allowed.len(),
        "the selected skills changed. Review them again"
    );
    let targets: BTreeSet<_> = fix.edits.iter().map(|e| e.path.as_path()).collect();
    ensure!(
        targets.len() == fix.edits.len(),
        "some skills share a folder. Review them separately"
    );
    for skill in &scan.skills {
        if allowed.contains(skill.name.as_str()) {
            continue;
        }
        for entry in skill.cells.iter().flat_map(|c| &c.entries) {
            if let Some(copy) = &entry.copy {
                ensure!(
                    !targets.contains(copy.as_path())
                        && !targets.contains(place(&entry.path).as_path()),
                    "a folder is shared with another skill. Review it separately"
                );
            }
        }
    }
    // A replacement link has the same path when the preferred copy is edited.
    // Bind its contents to the preview as well as the files being replaced.
    let stamp =
        crate::hash::sha256_hex(&serde_json::to_vec(&(&fix.stamp, &fix.versions, &allowed))?);
    Ok(super::Preview {
        title: fix.title,
        edits: fix.edits,
        notes: fix.note.into_iter().collect(),
        stamp,
    })
}

pub fn preview_copies(env: &Env, names: &[String]) -> anyhow::Result<super::Preview> {
    selected(env, &crate::scan(env), names)
}

pub fn sync_copies(env: &Env, names: &[String], stamp: &str) -> anyhow::Result<super::Receipt> {
    let before = crate::scan(env);
    let plan = selected(env, &before, names)?;
    ensure!(plan.stamp == stamp, "the skills changed since the preview");
    let receipt = change::apply(
        env,
        change::Label {
            fix: "out-of-sync",
            title: &plan.title,
            skill: None,
        },
        &plan.edits,
    )?;
    let after = crate::scan(env);
    let lost = names.iter().any(|skill| {
        before.agents.iter().any(|a| {
            super::control::loads(&before, skill, a.id)
                && !super::control::loads(&after, skill, a.id)
        })
    });
    let chosen = names.iter().map(String::as_str).collect();
    if lost || !after.problems.is_empty() || differences(env, &after, Some(&chosen)).is_some() {
        change::undo(env, &receipt.id).context("could not restore the original skills")?;
        bail!("the repair could not be verified, so it was undone");
    }
    Ok(receipt)
}

struct Plugin {
    agent: AgentId,
    name: String,
    dir: PathBuf,
    version: String,
    skills: BTreeMap<String, String>,
}

/// `0.57.0-agy.1` counts as 0.57.0.
fn numbers(version: &str) -> Option<Vec<u64>> {
    let plain = version.split(['-', '+']).next()?;
    plain.split('.').map(|n| n.parse().ok()).collect()
}

/// The plugins that each agent has itself, by the repository they come from.
fn plugins(env: &Env, scan: &Scan) -> BTreeMap<(String, String), Vec<Plugin>> {
    let mut all: BTreeMap<(String, String), Vec<Plugin>> = BTreeMap::new();
    let claude = env.home.join(".claude");
    for agent in &scan.agents {
        for root in &agent.roots {
            let Scope::Plugin(name) = &root.scope else {
                continue;
            };
            // Grok also loads the plugins of Claude Code, and those follow it.
            if agent.id != AgentId::ClaudeCode && root.path.starts_with(&claude) {
                continue;
            }
            let about = root.path.ancestors().take(4).find_map(|dir| {
                let files: &[&str] = match agent.id {
                    AgentId::Antigravity => &[
                        "plugin.json",
                        ".antigravity-plugin/plugin.json",
                        ".gemini-plugin/plugin.json",
                        ".claude-plugin/plugin.json",
                    ],
                    AgentId::Codex => &[".codex-plugin/plugin.json", "plugin.json"],
                    AgentId::Grok => &[
                        ".grok-plugin/plugin.json",
                        ".claude-plugin/plugin.json",
                        "plugin.json",
                    ],
                    _ => &[
                        ".claude-plugin/plugin.json",
                        ".codex-plugin/plugin.json",
                        ".grok-plugin/plugin.json",
                        ".antigravity-plugin/plugin.json",
                        ".gemini-plugin/plugin.json",
                        "plugin.json",
                    ],
                };
                let file = files.iter().map(|f| dir.join(f)).find(|f| f.is_file())?;
                Some((dir.to_path_buf(), env.json(&file)))
            });
            let Some((dir, about)) = about else {
                continue;
            };
            let link = about["repository"].as_str();
            let link = link.or_else(|| about["repository"]["url"].as_str());
            let (Some(link), Some(version)) = (link, about["version"].as_str()) else {
                continue;
            };
            let link = link.trim_end_matches('/').trim_end_matches(".git");
            let key = (
                link.to_lowercase(),
                name.trim_end_matches("-plugin").to_string(),
            );
            let entries = scan.skills.iter().flat_map(|skill| {
                let cells = skill.cells.iter().filter(|c| c.agent == agent.id);
                let entries = cells.flat_map(|c| &c.entries);
                entries.map(move |e| (skill.name.clone(), e))
            });
            let mine = entries.filter(|(_, e)| e.is_loaded() && e.path.starts_with(&root.path));
            let skills = mine.filter_map(|(name, e)| {
                let copy = scan.copy(e.copy.as_deref()?)?;
                Some((name, copy.hash.clone()))
            });
            let plugin = Plugin {
                agent: agent.id,
                name: name.clone(),
                version: version.to_string(),
                skills: skills.collect(),
                dir,
            };
            let known = all.entry(key).or_default();
            if known.iter().all(|p| p.agent != plugin.agent) {
                known.push(plugin);
            }
        }
    }
    all
}

/// From the `--help` of Claude Code 2.1.358 and Grok 2.0.25. Antigravity and Codex
/// have no command that updates one plugin.
fn update(env: &Env, plugin: &Plugin) -> Option<String> {
    let plain = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    let name = &plugin.name;
    match plugin.agent {
        AgentId::ClaudeCode => {
            let cache = env.home.join(".claude/plugins/cache");
            let rest = plugin.dir.strip_prefix(cache).ok()?;
            let market = rest.iter().next()?.to_str()?;
            (plain(market) && plain(name)).then(|| {
                format!("claude plugin marketplace update {market} && claude plugin update {name}@{market}")
            })
        }
        AgentId::Grok => plain(name).then(|| format!("grok plugin update {name}")),
        _ => None,
    }
}

pub(super) fn outdated_names(env: &Env, scan: &Scan) -> BTreeSet<(AgentId, String)> {
    let mut names = BTreeSet::new();
    for all in plugins(env, scan).into_values() {
        let latest = all.iter().filter_map(|p| numbers(&p.version)).max();
        for plugin in all {
            if numbers(&plugin.version).is_some_and(|v| Some(&v) < latest.as_ref()) {
                names.insert((plugin.agent, plugin.name));
            }
        }
    }
    names
}

pub(super) fn older_plugins(env: &Env, scan: &Scan) -> Vec<Fix> {
    let mut out = Vec::new();
    for ((_, name), all) in plugins(env, scan) {
        let known = all.iter().filter(|p| numbers(&p.version).is_some());
        let Some(newest) = known.clone().max_by_key(|p| numbers(&p.version)) else {
            continue;
        };
        let top = numbers(&newest.version);
        let old: Vec<&Plugin> = known.filter(|p| numbers(&p.version) < top).collect();
        if old.is_empty() {
            continue;
        }
        let differs = |skill: &String, hash: &String| {
            let new = newest.skills.get(skill);
            new.is_some_and(|new| new != hash)
        };
        let skills: BTreeSet<String> = old
            .iter()
            .flat_map(|p| p.skills.iter().filter(|(s, h)| differs(s, h)))
            .map(|(skill, _)| skill.clone())
            .collect();
        let agents: BTreeSet<AgentId> = old.iter().map(|p| p.agent).collect();
        let versions = old
            .iter()
            .map(|p| format!("{} has {}", p.agent.name(), p.version));
        let versions: Vec<String> = versions.collect();
        let commands: Vec<String> = old.iter().filter_map(|p| update(env, p)).collect();
        let without = old.iter().filter(|p| update(env, p).is_none());
        let without: BTreeSet<AgentId> = without.map(|p| p.agent).collect();
        let mut note =
            "The store of an agent can be behind too, and then its version stays".to_string();
        if !without.is_empty() {
            note = format!(
                "{} cannot be updated with a command. Install the plugin again there. {note}",
                names(&without)
            );
        }
        let fix = Fix::new(
            &format!("older-plugin-{name}"),
            format!("The plugin {name} is older in {}", names(&agents)),
            &format!(
                "{} has {}. {}.",
                newest.agent.name(),
                newest.version,
                versions.join(", ")
            ),
            "Update the plugin",
        );
        out.push(Fix {
            agents: agents.into_iter().collect(),
            skills: skills.into_iter().collect(),
            note: Some(note),
            mode: Mode::ByYou,
            command: (!commands.is_empty()).then(|| commands.join(" && ")),
            ..fix
        });
    }
    out
}
