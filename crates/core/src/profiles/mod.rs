//! Named sets of skills that you turn on or off together. They are nikothine's own data. An agent
//! only sees the switches that a profile changes.

pub mod setup;

use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};

use crate::ask::is_plain;
use crate::env::Env;
use crate::instructions::Instructions;
use crate::model::{AgentId, Cell, Entry, Scan, Switch};
use crate::repair::{Label, Plan, Receipt, Step, carry_out, names, plan};
use crate::store;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Profile {
    /// Empty for a new profile.
    pub id: String,
    pub name: String,
    pub about: String,
    /// Sorted, each one once.
    pub skills: Vec<String>,
}

const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    profiles: Vec<Profile>,
}

const FILE: &str = "profiles.json";

/// By name.
pub fn list(env: &Env) -> anyhow::Result<Vec<Profile>> {
    let Some(stored) = store::read::<Stored>(env, FILE)? else {
        return Ok(Vec::new());
    };
    ensure!(
        stored.version == VERSION,
        "your profiles are from another version of nikothine, so they stay as they are"
    );
    let mut profiles = stored.profiles;
    profiles.sort_by_key(|p| (p.name.to_lowercase(), p.id.clone()));
    Ok(profiles)
}

/// Reads the profiles, changes them and writes them back, while no other nikothine does the same.
pub(crate) fn update<T>(
    env: &Env,
    change: impl FnOnce(&mut Vec<Profile>) -> anyhow::Result<T>,
) -> anyhow::Result<T> {
    let _lock = store::lock(env)?;
    let mut profiles = list(env)?;
    let out = change(&mut profiles)?;
    let stored = Stored {
        version: VERSION,
        profiles,
    };
    store::write(env, FILE, &stored)?;
    Ok(out)
}

/// Saves a new profile, or the new state of the one with this id.
pub fn save(env: &Env, profile: Profile) -> anyhow::Result<Profile> {
    save_checked(env, profile, None, None)
}

/// Compare the editor's starting version under the same lock as the write.
/// Undo inserts a new row with its original id, even after a rename.
pub fn save_checked(
    env: &Env,
    profile: Profile,
    expected: Option<&Profile>,
    restore_id: Option<String>,
) -> anyhow::Result<Profile> {
    let mut profile = tidy(profile)?;
    update(env, |all| {
        check_current(all, &profile.id, expected)?;
        if let Some(id) = restore_id {
            ensure!(
                profile.id.is_empty() && is_plain(&id) && id.len() <= 200,
                "invalid profile id"
            );
            ensure!(
                !all.iter().any(|p| p.id == id),
                "Another profile now uses this id"
            );
            profile.id = id;
            check_name(all, &profile)?;
            all.push(profile.clone());
            return Ok(profile);
        }
        put(all, profile)
    })
}

fn check_current(all: &[Profile], id: &str, expected: Option<&Profile>) -> anyhow::Result<()> {
    if let Some(original) = expected {
        ensure!(
            original.id == id && all.iter().find(|p| p.id == id) == Some(original),
            "This profile changed or was deleted. Read it again"
        );
    }
    Ok(())
}

pub fn remove(env: &Env, id: &str) -> anyhow::Result<()> {
    remove_checked(env, id, None)
}

pub fn remove_checked(env: &Env, id: &str, expected: Option<&Profile>) -> anyhow::Result<()> {
    update(env, |all| {
        check_current(all, id, expected)?;
        let at = all.iter().position(|p| p.id == id);
        all.remove(at.with_context(|| format!("there is no profile {id}"))?);
        Ok(())
    })
}

pub(crate) fn same_name(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

pub(crate) fn tidy(mut profile: Profile) -> anyhow::Result<Profile> {
    profile.name = profile.name.trim().into();
    profile.about = profile.about.trim().into();
    ensure!(!profile.name.is_empty(), "a profile needs a name");
    ensure!(
        is_plain(&profile.name) && profile.name.chars().count() <= 100,
        "the name of a profile is one line of at most 100 characters"
    );
    let mut lines = profile.about.lines().filter(|l| !l.trim().is_empty());
    ensure!(
        lines.all(is_plain) && profile.about.chars().count() <= 2000,
        "the description is over 2,000 characters or holds some that you cannot see"
    );
    let skills: BTreeSet<String> = profile.skills.into_iter().collect();
    ensure!(
        skills.iter().all(|s| is_plain(s)),
        "the name of a skill is empty or holds characters that you cannot see"
    );
    profile.skills = skills.into_iter().collect();
    Ok(profile)
}

fn check_name(all: &[Profile], profile: &Profile) -> anyhow::Result<()> {
    let taken = |p: &&Profile| p.id != profile.id && same_name(&p.name, &profile.name);
    ensure!(
        !all.iter().any(|p| taken(&p)),
        "there is a profile named {} already",
        profile.name
    );
    Ok(())
}

fn put(all: &mut Vec<Profile>, mut profile: Profile) -> anyhow::Result<Profile> {
    check_name(all, &profile)?;
    if profile.id.is_empty() {
        profile.id = free_id(all, &profile.name);
        all.push(profile.clone());
    } else {
        let old = all.iter_mut().find(|p| p.id == profile.id);
        *old.with_context(|| format!("there is no profile {}", profile.id))? = profile.clone();
    }
    Ok(profile)
}

fn free_id(all: &[Profile], name: &str) -> String {
    let lower = name.to_lowercase();
    let words = lower.split(|c: char| !c.is_ascii_alphanumeric());
    let words: Vec<&str> = words.filter(|w| !w.is_empty()).collect();
    let slug = match words.is_empty() {
        true => "profile".into(),
        false => words.join("-"),
    };
    let mut id = slug.clone();
    let mut n = 1;
    while all.iter().any(|p| p.id == id) {
        n += 1;
        id = format!("{slug}-{n}");
    }
    id
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Turn {
    On,
    Off,
    /// On for the skills of the profile, and off for every other skill that has a switch.
    Only,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Turned {
    pub plan: Plan,
    pub title: String,
    /// Skills, and not switches: one skill in two agents counts once.
    pub turned_on: usize,
    pub turned_off: usize,
    pub skipped: Vec<Skipped>,
}

/// Skills that do not get the state you asked for, all for one reason.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Skipped {
    pub why: String,
    pub skills: Vec<String>,
}

/// What the profile would change. A skill that has the wanted state already is in no list.
pub fn turn(
    env: &Env,
    scan: &Scan,
    instructions: &Instructions,
    profile: &Profile,
    agents: &[AgentId],
    turn: Turn,
) -> Turned {
    let agents: BTreeSet<AgentId> = agents.iter().copied().collect();
    let set: BTreeSet<&str> = profile.skills.iter().map(String::as_str).collect();
    let here: BTreeSet<&str> = scan.skills.iter().map(|s| s.name.as_str()).collect();
    let mut skipped: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut skip = |why: String, skill: &str| {
        skipped.entry(why).or_default().insert(skill.into());
    };
    for skill in set.difference(&here) {
        skip(format!("It is not on {}", env.machine()), skill);
    }
    for agent in &agents {
        if !scan.agents.iter().any(|a| a.id == *agent) {
            for skill in set.intersection(&here) {
                skip(
                    format!("{} is not on {}", agent.name(), env.machine()),
                    skill,
                );
            }
        }
    }
    let mut steps = Vec::new();
    for skill in &scan.skills {
        let is_in = set.contains(skill.name.as_str());
        if !is_in && turn != Turn::Only {
            continue;
        }
        let on = is_in && turn != Turn::Off;
        for cell in skill.cells.iter().filter(|c| agents.contains(&c.agent)) {
            match wants(cell, on) {
                Want::Nothing => {}
                Want::Switch => steps.push(Step::Switch {
                    skill: skill.name.clone(),
                    agent: cell.agent,
                    on,
                }),
                Want::Skip(why) => skip(why.into(), &skill.name),
            }
        }
    }
    let plan = plan(env, scan, instructions, &steps);
    let count = |wanted: bool| {
        let steps = plan.steps.iter().filter_map(|step| match step {
            Step::Switch { skill, on, .. } if *on == wanted => Some(skill),
            _ => None,
        });
        steps.collect::<BTreeSet<_>>().len()
    };
    let (turned_on, turned_off) = (count(true), count(false));
    let what = match turn {
        Turn::On => "Turn on",
        Turn::Off => "Turn off",
        Turn::Only => "Use only",
    };
    Turned {
        title: format!("{what} {} in {}", profile.name, names(&agents)),
        turned_on,
        turned_off,
        skipped: skipped
            .into_iter()
            .map(|(why, skills)| Skipped {
                why,
                skills: skills.into_iter().collect(),
            })
            .collect(),
        plan,
    }
}

/// Agents in which "use only" would turn skills off and leave none of the profile's skills on.
pub fn would_empty(scan: &Scan, profile: &Profile, turned: &Turned) -> Vec<AgentId> {
    let mut off = BTreeSet::new();
    let mut on = BTreeSet::new();
    for step in &turned.plan.steps {
        match step {
            Step::Switch {
                agent, on: true, ..
            } => on.insert(*agent),
            Step::Switch { agent, .. } => off.insert(*agent),
            _ => false,
        };
    }
    let mine = scan
        .skills
        .iter()
        .filter(|s| profile.skills.contains(&s.name));
    let cells = mine.flat_map(|s| &s.cells);
    on.extend(
        cells
            .filter(|c| c.entries.iter().any(Entry::is_loaded))
            .map(|c| c.agent),
    );
    off.difference(&on).copied().collect()
}

enum Want<'a> {
    Nothing,
    Switch,
    Skip(&'a str),
}

fn wants(cell: &Cell, on: bool) -> Want<'_> {
    match &cell.switch {
        _ if cell.entries.is_empty() => Want::Nothing,
        Switch::On if on => Want::Nothing,
        Switch::Off if !on => Want::Nothing,
        Switch::On | Switch::Off => Want::Switch,
        Switch::None { .. } if cell.entries.iter().any(Entry::is_loaded) == on => Want::Nothing,
        Switch::None { why } => Want::Skip(why),
    }
}

/// Makes what `turn` showed. `stamp` is the one of its plan. What was skipped or refused there
/// stays as it is.
pub fn make(
    env: &Env,
    profile: &Profile,
    agents: &[AgentId],
    turn: Turn,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let scan = crate::scan(env);
    let instructions = crate::instructions::instructions(env, &scan, None);
    let turned = self::turn(env, &scan, &instructions, profile, agents, turn);
    let label = Label {
        fix: "profile",
        title: &turned.title,
        skill: Some(&profile.name),
    };
    carry_out(env, label, &scan, &turned.plan, stamp)
}
