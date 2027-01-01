//! Sync profiles, ignored problems, personal skills and instructions. Each Mac can also save
//! its MCP list. The state of the last sync tells which side changed. When both did, you choose.

pub mod catalog;
mod github;
pub mod library;
mod personal;
pub mod server_sets;
pub mod shared;
pub mod transfer;

pub use github::Version;
pub use personal::Listing;

use std::collections::{BTreeMap, BTreeSet};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, anyhow, bail, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ask::is_plain;
use crate::env::Env;
use crate::model::{AgentId, Effect, Load, OffReason, Owner, Scan, Scope, SkillCopy};
use crate::profiles::setup::{self, Files};
use crate::profiles::{self, Profile};
use crate::repair::{self, Edit, Label, Receipt};
use crate::store;

/// A problem you do not want to see, and how far it reached at that moment.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Ignored {
    pub key: String,
    pub effect: Effect,
    pub agents: Vec<AgentId>,
    pub cells: Vec<String>,
}

const IGNORED: &str = "ignored.json";

pub fn ignored(env: &Env) -> anyhow::Result<Vec<Ignored>> {
    Ok(store::read(env, IGNORED)?.unwrap_or_default())
}

pub fn save_ignored(env: &Env, all: &[Ignored]) -> anyhow::Result<()> {
    let _lock = store::lock(env)?;
    store::write(env, IGNORED, &all)
}

const STATE: &str = "cloud.json";
pub(crate) const VERSION: u64 = 2;

/// What this Mac remembers of the last sync.
#[derive(Clone, Default, Serialize, Deserialize)]
struct Known {
    repo: String,
    skills: bool,
    #[serde(default)]
    instructions: bool,
    #[serde(default)]
    inventory: Option<String>,
    /// Seconds since 1970.
    #[serde(default)]
    last: Option<u64>,
    /// A hash of each thing as it was on both sides, by its key.
    #[serde(default)]
    base: BTreeMap<String, String>,
    /// A hash of what a download replaced. When it is back, you undid that download.
    #[serde(default)]
    replaced: BTreeMap<String, String>,
}

/// The file on GitHub. nikothine can also import it as a setup file.
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
struct Cloud {
    nikothine: u64,
    #[serde(default)]
    profiles: Vec<Profile>,
    #[serde(default)]
    ignored: Vec<Ignored>,
    #[serde(default)]
    skills: BTreeMap<String, CloudSkill>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    instructions: Files,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    mcp: BTreeMap<String, Vec<Listing>>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct CloudSkill {
    files: Files,
    /// The files that can be started as a program.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    programs: BTreeSet<String>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Connection {
    /// `you/nikothine-settings`, or `None` when sync is off.
    pub repo: Option<String>,
    pub skills: bool,
    pub instructions: bool,
    pub inventory: Option<String>,
    pub last: Option<u64>,
    // Whether the `gh` command is on this Mac.
    pub gh: bool,
}

pub fn connection(env: &Env) -> anyhow::Result<Connection> {
    let known: Option<Known> = store::read(env, STATE)?;
    Ok(Connection {
        gh: github::is_installed(env),
        skills: known.as_ref().is_some_and(|k| k.skills),
        instructions: known.as_ref().is_some_and(|k| k.instructions),
        inventory: known.as_ref().and_then(|k| k.inventory.clone()),
        last: known.as_ref().and_then(|k| k.last),
        repo: known.map(|k| k.repo),
    })
}

/// Turns sync on, and makes the private repository when you have none yet. Sends no settings.
pub fn connect(env: &Env, skills: bool) -> anyhow::Result<Connection> {
    configure(env, skills, false, false)
}

pub fn configure(
    env: &Env,
    skills: bool,
    instructions: bool,
    mcp: bool,
) -> anyhow::Result<Connection> {
    let repo = github::connect(env)?;
    {
        let _lock = store::lock(env)?;
        let old: Option<Known> = store::read(env, STATE)?;
        let old = old.filter(|k| k.repo == repo).unwrap_or_default();
        let known = Known {
            repo,
            skills,
            instructions,
            inventory: mcp.then(|| personal::machine_id(env)).transpose()?,
            ..old
        };
        store::write(env, STATE, &known)?;
    }
    connection(env)
}

/// Turns sync off on this Mac. The repository stays as it is.
pub fn disconnect(env: &Env) -> anyhow::Result<Connection> {
    {
        let _lock = store::lock(env)?;
        store::remove(env, STATE)?;
    }
    connection(env)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Place {
    Mac,
    Github,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Thing {
    Profile,
    Skill,
    Ignored,
    Instruction,
    Mcp,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Move {
    Add,
    Change,
    Remove,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SyncStep {
    pub key: String,
    pub thing: Thing,
    pub name: String,
    pub step: Move,
    /// What is different inside: the files of a skill, or the skills of a profile.
    pub parts: Vec<SyncPart>,
    /// It would send the version from before a download that you undid.
    pub undone: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SyncPart {
    pub name: String,
    pub step: Move,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Conflict {
    pub key: String,
    pub thing: Thing,
    pub name: String,
    /// `None` until you choose. Both sides stay as they are until then.
    pub keep: Option<Place>,
    /// The side that deleted it.
    pub deleted: Option<Place>,
    // Differences from GitHub to this Mac, independent of the chosen direction.
    pub parts: Vec<SyncPart>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SyncPlan {
    /// What GitHub gets.
    pub up: Vec<SyncStep>,
    /// What this Mac gets.
    pub down: Vec<SyncStep>,
    pub conflicts: Vec<Conflict>,
    /// What stays as it is on both sides, and why.
    pub left_out: Vec<String>,
    /// Saved inventories, before this sync. They never configure an agent.
    pub mcp: BTreeMap<String, Vec<Listing>>,
    /// Personal instructions leaving this Mac for review.
    pub instructions: BTreeMap<String, String>,
    pub edits: Vec<Edit>,
    /// Both sides agree but their common baseline has changed.
    pub remember: bool,
    /// Nothing in it needs you: no conflict, no change to a skill here, nothing deleted and
    /// no new skill that leaves this Mac. The first sync of a Mac needs you when it moves something.
    pub quiet: bool,
    pub stamp: String,
}

/// `profile/ID` and so on, with the side you chose.
pub type Keep = BTreeMap<String, Place>;

/// What both sides hold after a sync, and what the next one compares with.
struct Outcome {
    plan: SyncPlan,
    known: Known,
    version: String,
    theirs: Cloud,
    cloud: Cloud,
    before: Vec<Profile>,
    profiles: Vec<Profile>,
    ignored: Option<Vec<Ignored>>,
}

pub fn preview(env: &Env, scan: &Scan, keep: &Keep) -> anyhow::Result<SyncPlan> {
    Ok(work_out(env, scan, keep)?.plan)
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Synced {
    pub connection: Connection,
    /// Takes back the files that changed on this Mac.
    pub receipt: Option<Receipt>,
}

/// Makes what `preview` showed. GitHub comes first: when that fails, nothing changes here, and when
/// this Mac fails after it, the next sync brings the rest.
pub fn sync(env: &Env, keep: &Keep, stamp: &str) -> anyhow::Result<Synced> {
    let out = work_out(env, &crate::scan(env), keep)?;
    ensure!(
        out.plan.stamp == stamp,
        "something has changed since the preview"
    );
    // A protected download should stop a mixed sync before its first upload.
    if !out.plan.edits.is_empty() {
        repair::protection::check(env, &out.plan.edits)?;
    }
    if out.cloud != out.theirs {
        let text = serde_json::to_string_pretty(&out.cloud)? + "\n";
        ensure!(text.len() <= setup::LARGEST, "your settings are over 20 MB");
        let about = about(&out.plan.up);
        github::write(env, &out.known.repo, &out.version, &text, &about)?;
    }
    let label = Label {
        fix: "cloud",
        title: "Sync with GitHub",
        skill: Some("GitHub"),
    };
    let receipt = match out.plan.edits.is_empty() {
        true => None,
        false => Some(repair::apply_edits(env, label, &out.plan.edits)?),
    };
    profiles::update(env, |all| {
        ensure!(
            same(all, &out.before),
            "a profile changed during the sync. Sync again"
        );
        *all = out.profiles;
        Ok(())
    })?;
    if let Some(ignored) = &out.ignored {
        save_ignored(env, ignored)?;
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    {
        let _lock = store::lock(env)?;
        let known = Known {
            last: Some(now),
            ..out.known
        };
        store::write(env, STATE, &known)?;
    }
    Ok(Synced {
        connection: connection(env)?,
        receipt,
    })
}

/// The message of the commit, so that the history can be read on GitHub too.
fn about(up: &[SyncStep]) -> String {
    const SHOWN: usize = 3;
    let ignored = up.iter().filter(|s| s.thing == Thing::Ignored).count();
    let named = up.iter().filter(|s| s.thing != Thing::Ignored);
    let mut all: Vec<String> = named
        .map(|s| {
            let step = match s.step {
                Move::Add => "add",
                Move::Change => "change",
                Move::Remove => "delete",
            };
            let thing = match s.thing {
                Thing::Profile => "profile",
                Thing::Skill => "skill",
                Thing::Instruction => "instructions",
                Thing::Mcp => "MCP server",
                Thing::Ignored => unreachable!(),
            };
            // One line, whatever is in the name.
            let name: String = s
                .name
                .chars()
                .filter(|c| !c.is_control())
                .take(60)
                .collect();
            format!("{step} {thing} {name}")
        })
        .collect();
    if all.len() > SHOWN {
        let more = all.len() - SHOWN;
        all.truncate(SHOWN);
        all.push(format!("{more} more"));
    }
    if ignored > 0 {
        all.push("update ignored problems".into());
    }
    let text = all.join(", ");
    let mut letters = text.chars();
    match letters.next() {
        Some(first) => first.to_uppercase().chain(letters).collect(),
        None => "Sync nikothine".into(),
    }
}

fn repo(env: &Env) -> anyhow::Result<String> {
    let known: Option<Known> = store::read(env, STATE)?;
    Ok(known
        .with_context(|| format!("sync is off on {}", crate::THIS_MACHINE))?
        .repo)
}

/// What the repository held over time, newest first.
pub fn versions(env: &Env) -> anyhow::Result<Vec<Version>> {
    github::versions(env, &repo(env)?)
}

/// Makes an older version the newest one on GitHub. Nothing changes on this Mac until the next
/// sync, which shows it first like any other change from GitHub.
pub fn restore(env: &Env, id: &str) -> anyhow::Result<()> {
    let repo = repo(env)?;
    let now = github::read(env, &repo)?;
    if let Some(current) = &now.text {
        read_cloud(current)?;
    }
    let text = github::read_at(env, &repo, id)?;
    read_cloud(&text)?;
    ensure!(
        now.text.as_ref() != Some(&text),
        "this is already the newest version"
    );
    let about = format!("Go back to version {}", &id[..id.len().min(7)]);
    github::write(env, &repo, &now.version, &text, &about)
}

fn same(a: &[Profile], b: &[Profile]) -> bool {
    a.len() == b.len() && a.iter().all(|p| b.contains(p))
}

fn hash(value: &impl Serialize) -> anyhow::Result<String> {
    Ok(crate::hash::sha256_hex(&serde_json::to_vec(value)?))
}

/// What to do with one thing. `None` as a value means that a side does not have it.
enum Way<T> {
    Same,
    Up(Option<T>),
    Down(Option<T>),
    Conflict,
}

fn way<T: Serialize + Clone>(
    base: Option<&String>,
    mine: Option<&T>,
    theirs: Option<&T>,
    keep: Option<Place>,
) -> anyhow::Result<(Way<T>, bool)> {
    let (a, b) = (mine.map(hash).transpose()?, theirs.map(hash).transpose()?);
    let up = || Way::Up(mine.cloned());
    let down = || Way::Down(theirs.cloned());
    Ok(if a == b {
        (Way::Same, false)
    } else if b.as_ref() == base {
        (up(), false)
    } else if a.as_ref() == base {
        (down(), false)
    } else {
        match keep {
            Some(Place::Mac) => (up(), true),
            Some(Place::Github) => (down(), true),
            None => (Way::Conflict, true),
        }
    })
}

/// The entries of two maps that are not the same.
fn parts<V: PartialEq>(old: &BTreeMap<String, V>, new: &BTreeMap<String, V>) -> Vec<SyncPart> {
    let names: BTreeSet<&String> = old.keys().chain(new.keys()).collect();
    let other = names.into_iter().filter(|n| old.get(*n) != new.get(*n));
    other
        .map(|name| SyncPart {
            name: name.clone(),
            step: step(old.contains_key(name), new.contains_key(name)),
        })
        .collect()
}

fn skill_parts(old: Option<&CloudSkill>, new: Option<&CloudSkill>) -> Vec<SyncPart> {
    let files = |skill: Option<&CloudSkill>| -> BTreeMap<String, (String, bool)> {
        let Some(CloudSkill { files, programs }) = skill else {
            return BTreeMap::new();
        };
        let about = |(name, text): (&String, &String)| {
            (name.clone(), (text.clone(), programs.contains(name)))
        };
        files.iter().map(about).collect()
    };
    parts(&files(old), &files(new))
}

fn profile_parts(old: Option<&Profile>, new: Option<&Profile>) -> Vec<SyncPart> {
    let skills = |profile: Option<&Profile>| -> BTreeMap<String, ()> {
        let all = profile.into_iter().flat_map(|p| &p.skills);
        all.map(|name| (name.clone(), ())).collect()
    };
    parts(&skills(old), &skills(new))
}

fn step(old: bool, new: bool) -> Move {
    match (old, new) {
        (false, _) => Move::Add,
        (_, false) => Move::Remove,
        _ => Move::Change,
    }
}

/// Collects what a sync does, for things of one kind after the other.
struct Merge<'a> {
    base: BTreeMap<String, String>,
    replaced: BTreeMap<String, String>,
    keep: &'a Keep,
    up: Vec<SyncStep>,
    down: Vec<SyncStep>,
    conflicts: Vec<Conflict>,
}

impl Merge<'_> {
    /// The things of the last sync. One that is gone on both sides has to be forgotten too.
    fn known(&self, kind: &str) -> Vec<String> {
        let ids = self.base.keys().filter_map(|k| k.strip_prefix(kind));
        ids.map(String::from).collect()
    }

    /// Returns the way, and notes it. `can` makes the change on this Mac possible, or says no.
    fn one<T: Serialize + Clone>(
        &mut self,
        thing: Thing,
        (id, name): (&str, &str),
        mine: Option<&T>,
        theirs: Option<&T>,
        differences: impl Fn(Option<&T>, Option<&T>) -> Vec<SyncPart>,
        can: impl FnOnce(Option<&T>) -> bool,
    ) -> anyhow::Result<Way<T>> {
        let kind = match thing {
            Thing::Profile => "profile",
            Thing::Skill => "skill",
            Thing::Ignored => "ignored",
            Thing::Instruction => "instruction",
            Thing::Mcp => "mcp",
        };
        let key = format!("{kind}/{id}");
        let mut keep = self.keep.get(&key).copied();
        if thing == Thing::Ignored {
            keep = Some(Place::Mac);
        }
        let (way, both) = way(self.base.get(&key), mine, theirs, keep)?;
        let line = |old: Option<&T>, new: Option<&T>| SyncStep {
            key: key.clone(),
            thing,
            name: name.into(),
            step: step(old.is_some(), new.is_some()),
            parts: differences(old, new),
            undone: false,
        };
        if both && thing != Thing::Ignored {
            self.conflicts.push(Conflict {
                key: key.clone(),
                thing,
                name: name.into(),
                keep,
                parts: differences(theirs, mine),
                deleted: match (mine, theirs) {
                    (None, _) => Some(Place::Mac),
                    (_, None) => Some(Place::Github),
                    _ => None,
                },
            });
        }
        let after = match &way {
            Way::Conflict => return Ok(way),
            Way::Same => mine,
            Way::Up(new) => {
                let mut line = line(theirs, new.as_ref());
                let old = self.replaced.remove(&key);
                line.undone = old.is_some() && old == new.as_ref().map(hash).transpose()?;
                self.up.push(line);
                new.as_ref()
            }
            Way::Down(new) => {
                if !can(new.as_ref()) {
                    return Ok(Way::Conflict);
                }
                self.down.push(line(mine, new.as_ref()));
                if let Some(mine) = mine {
                    self.replaced.insert(key.clone(), hash(mine)?);
                }
                new.as_ref()
            }
        };
        match after {
            Some(value) => self.base.insert(key, hash(value)?),
            None => self.base.remove(&key),
        };
        Ok(way)
    }
}

fn work_out(env: &Env, scan: &Scan, keep: &Keep) -> anyhow::Result<Outcome> {
    let known: Option<Known> = store::read(env, STATE)?;
    let known = known.with_context(|| format!("sync is off on {}", crate::THIS_MACHINE))?;
    let remote = github::read(env, &known.repo)?;
    let theirs = match &remote.text {
        Some(text) => read_cloud(text)?,
        None => Cloud {
            nikothine: 1,
            ..Cloud::default()
        },
    };
    let mut merge = Merge {
        base: known.base.clone(),
        replaced: known.replaced.clone(),
        keep,
        up: Vec::new(),
        down: Vec::new(),
        conflicts: Vec::new(),
    };
    let mut cloud = theirs.clone();

    let before = profiles::list(env)?;
    let mut here = before.clone();
    let ids = before.iter().chain(&theirs.profiles).map(|p| p.id.clone());
    for id in ids.chain(merge.known("profile/")).collect::<BTreeSet<_>>() {
        let find = |all: &[Profile]| all.iter().find(|p| p.id == id).cloned();
        let (mine, other) = (find(&before), find(&theirs.profiles));
        let name = mine.as_ref().or(other.as_ref()).map(|p| p.name.clone());
        let name = name.unwrap_or_default();
        let way = merge.one(
            Thing::Profile,
            (&id, &name),
            mine.as_ref(),
            other.as_ref(),
            profile_parts,
            |_| true,
        )?;
        match way {
            Way::Up(new) => {
                put(&mut cloud.profiles, |p| p.id == id, new);
            }
            Way::Down(new) => {
                put(&mut here, |p| p.id == id, new);
            }
            Way::Same | Way::Conflict => {}
        }
    }
    // Each side can have made a profile with the same name.
    for all in [&here, &cloud.profiles] {
        let mut names = BTreeSet::new();
        for profile in all {
            ensure!(
                names.insert(profile.name.to_lowercase()),
                "two profiles are named {}. Rename one of them, then sync again",
                profile.name
            );
        }
    }

    let mine = ignored(env)?;
    let mut kept = mine.clone();
    let keys = mine.iter().chain(&theirs.ignored).map(|i| i.key.clone());
    for key in keys.chain(merge.known("ignored/")).collect::<BTreeSet<_>>() {
        let find = |all: &[Ignored]| all.iter().find(|i| i.key == key).cloned();
        let (own, other) = (find(&mine), find(&theirs.ignored));
        let way = merge.one(
            Thing::Ignored,
            (&key, &key),
            own.as_ref(),
            other.as_ref(),
            |_, _| Vec::new(),
            |_| true,
        )?;
        match way {
            Way::Up(new) => put(&mut cloud.ignored, |i| i.key == key, new),
            Way::Down(new) => put(&mut kept, |i| i.key == key, new),
            Way::Same | Way::Conflict => {}
        }
    }

    let mut left_out = Vec::new();
    let mut edits = Vec::new();
    if known.skills {
        merge_skills(
            env,
            scan,
            &theirs,
            &mut merge,
            &mut cloud,
            &mut edits,
            &mut left_out,
        )?;
    }
    if known.instructions {
        personal::instructions(env, scan, &mut merge, &mut cloud, &mut edits, &mut left_out)?;
    }
    if let Some(id) = &known.inventory {
        personal::inventory(scan, id, &mut cloud, &mut merge.up, &mut left_out);
    }
    if !cloud.instructions.is_empty() || !cloud.mcp.is_empty() {
        cloud.nikothine = VERSION;
    }
    personal::validate(&cloud)?;

    let Merge {
        base,
        replaced,
        up,
        down,
        conflicts,
        ..
    } = merge;
    let mut stamp = Sha256::new();
    stamp.update(&remote.version);
    stamp.update(serde_json::to_vec(&(&known, &up, &down, &conflicts))?);
    stamp.update(serde_json::to_vec(&(&cloud, &here, &kept, &base))?);
    stamp.update(repair::stamp(&edits));
    let gone = up.iter().chain(&down).any(|s| s.step == Move::Remove);
    let nothing = up.is_empty() && down.is_empty();
    let new_skill = |s: &SyncStep| s.thing == Thing::Skill && s.step == Move::Add;
    let sends_new = up
        .iter()
        .any(|s| s.undone || new_skill(s) || matches!(s.thing, Thing::Instruction | Thing::Mcp));
    let instructions = up
        .iter()
        .filter(|s| s.thing == Thing::Instruction)
        .filter_map(|s| {
            cloud
                .instructions
                .get(&s.name)
                .map(|text| (s.name.clone(), text.clone()))
        })
        .collect();
    let plan = SyncPlan {
        remember: base != known.base,
        instructions,
        mcp: if known.inventory.is_some() {
            theirs.mcp.clone()
        } else {
            BTreeMap::new()
        },
        quiet: (known.last.is_some() || nothing)
            && !sends_new
            // Picking a side only prepares its preview. Even the last choice needs confirmation.
            && conflicts.is_empty()
            && edits.is_empty()
            && !gone,
        up,
        down,
        conflicts,
        left_out,
        edits,
        stamp: crate::hash::sha256_finish(stamp),
    };
    Ok(Outcome {
        plan,
        version: remote.version,
        theirs,
        cloud,
        before,
        profiles: here,
        ignored: (kept != mine).then_some(kept),
        known: Known {
            base,
            replaced,
            ..known
        },
    })
}

fn put<T>(all: &mut Vec<T>, is: impl Fn(&T) -> bool, new: Option<T>) {
    match (all.iter().position(is), new) {
        (Some(at), Some(new)) => all[at] = new,
        (Some(at), None) => drop(all.remove(at)),
        (None, Some(new)) => all.push(new),
        (None, None) => {}
    }
}

/// The file can come from another program that writes to your repository, so it is checked like a
/// file from a stranger.
fn read_cloud(text: &str) -> anyhow::Result<Cloud> {
    #[derive(Deserialize)]
    struct Header {
        nikothine: Option<u64>,
    }
    ensure!(
        text.len() <= setup::LARGEST,
        "the file on GitHub is over 20 MB"
    );
    let damaged =
        |e: serde_json::Error| anyhow!("the file on GitHub is damaged at line {}", e.line());
    let header: Header = serde_json::from_str(text).map_err(damaged)?;
    ensure!(
        matches!(header.nikothine, Some(1 | VERSION)),
        "the file on GitHub is from another version of nikothine"
    );
    let mut cloud: Cloud = serde_json::from_str(text).map_err(damaged)?;
    personal::validate(&cloud)?;
    let mut ids = BTreeSet::new();
    for profile in &mut cloud.profiles {
        *profile = profiles::tidy(profile.clone()).context("a profile on GitHub")?;
        ensure!(
            is_plain(&profile.id) && profile.id.len() <= 200 && ids.insert(profile.id.clone()),
            "a profile on GitHub has no name of its own"
        );
    }
    let mut keys = BTreeSet::new();
    ensure!(
        cloud.ignored.iter().all(|i| keys.insert(&i.key)),
        "an ignored problem is on GitHub twice"
    );
    let files: usize = cloud.skills.values().map(|s| s.files.len()).sum();
    ensure!(
        files <= setup::FILES,
        "the skills on GitHub have over {} files",
        setup::FILES
    );
    Ok(cloud)
}

#[allow(clippy::too_many_arguments)]
fn merge_skills(
    env: &Env,
    scan: &Scan,
    theirs: &Cloud,
    merge: &mut Merge,
    cloud: &mut Cloud,
    edits: &mut Vec<Edit>,
    left_out: &mut Vec<String>,
) -> anyhow::Result<()> {
    let here = scan.skills.iter().map(|s| &s.name);
    let names = here.chain(theirs.skills.keys()).cloned();
    let names: BTreeSet<String> = names.chain(merge.known("skill/")).collect();
    let managed = crate::installer::Managed::load(env);
    let mut lower = BTreeSet::new();
    for name in &names {
        let other = theirs.skills.get(name);
        if managed.reserves(name) {
            if other.is_some() {
                left_out.push(format!("{name}: managed by an installer"));
            }
            continue;
        }
        let copy = setup::best_copy(scan, name);
        let mut twins = Vec::new();
        let mine = copy.map(|copy| {
            let own = own_skill(name, copy)?;
            // Picking one of several versions would hide the edits in the others. An error here
            // skips the merge, so both sides and the merge base stay as they are.
            Some(own.and_then(|own| {
                twins = same_copies(env, scan, name, copy, &own)?;
                Ok(own)
            }))
        });
        let own = match mine {
            // Not deleted, only out of sight, for example in a home without agents.
            None if setup::target(env, name).symlink_metadata().is_ok() => Err(anyhow!(
                "no agent on {} reads its folder",
                crate::THIS_MACHINE
            )),
            None => Ok(None),
            // A skill of a plugin or an agent has its own way to reach your other Macs.
            Some(None) if other.is_none() => continue,
            Some(None) => Err(anyhow!(
                "{} has it from somewhere else",
                crate::THIS_MACHINE
            )),
            Some(Some(own)) => own.map(Some),
        };
        let checked = own.and_then(|own| {
            if let Some(other) = other {
                setup::check_files(name, &other.files)?;
            }
            // A Mac does not tell capitals apart in the name of a folder.
            ensure!(
                lower.insert(name.to_lowercase()),
                "another skill has the same name"
            );
            Ok(own)
        });
        let own = match checked {
            Ok(own) => own,
            Err(why) => {
                let name = if is_plain(name) { name } else { "a skill" };
                left_out.push(format!("{name}: {why:#}"));
                continue;
            }
        };
        let mut failed = None;
        let mut made = Vec::new();
        let way = merge.one(
            Thing::Skill,
            (name, name),
            own.as_ref(),
            other,
            skill_parts,
            |new| match bring(env, scan, name, copy, &twins, new) {
                Ok(all) => {
                    made = all;
                    true
                }
                Err(why) => {
                    failed = Some(why);
                    false
                }
            },
        )?;
        if let Some(why) = failed {
            left_out.push(format!("{name}: {why:#}"));
        }
        edits.extend(made);
        match way {
            Way::Up(new) => {
                match new {
                    Some(new) => cloud.skills.insert(name.clone(), new),
                    None => cloud.skills.remove(name),
                };
            }
            Way::Down(_) | Way::Same | Way::Conflict => {}
        }
    }
    Ok(())
}

fn is_own(copy: &SkillCopy) -> bool {
    let deleted = copy.id.components().any(|c| c.as_os_str() == ".trash");
    // A clone is the way to your other Macs.
    copy.owner == Owner::Unknown && !deleted && copy.origin.repo.is_none()
}

/// Your other folders with this skill, when they hold the same as `own`. Links to one folder are
/// one copy. A copy that is off still counts, because it can be turned on again.
fn same_copies<'a>(
    env: &Env,
    scan: &'a Scan,
    name: &str,
    chosen: &SkillCopy,
    own: &CloudSkill,
) -> anyhow::Result<Vec<&'a SkillCopy>> {
    let skill = scan.skills.iter().find(|s| s.name == name);
    let entries = skill.into_iter().flat_map(|s| &s.cells);
    let ids: BTreeSet<&PathBuf> = entries
        .flat_map(|c| &c.entries)
        .filter(|e| e.scope == Scope::User && e.load != Load::Off(OffReason::HiddenFolder))
        .filter_map(|e| e.copy.as_ref())
        .filter(|id| **id != chosen.id)
        .collect();
    let mut twins = Vec::new();
    for copy in ids.into_iter().filter_map(|id| scan.copy(id)) {
        let Some(other) = own_skill(name, copy) else {
            continue;
        };
        ensure!(
            other.is_ok_and(|other| other == *own),
            "copies differ on {}",
            env.machine()
        );
        twins.push(copy);
    }
    Ok(twins)
}

/// `None` when it is not a skill that you wrote. `Err` is the reason to keep it off GitHub.
fn own_skill(name: &str, copy: &SkillCopy) -> Option<anyhow::Result<CloudSkill>> {
    if !is_own(copy) {
        return None;
    }
    let read = || {
        let files = setup::read_files(&copy.id)?;
        setup::check_files(name, &files)?;
        for (file, text) in &files {
            if let Some(line) = setup::secret_line(text) {
                bail!("it may hold a secret in {file}, line {line}");
            }
            ensure!(!personal::sensitive(text), "it may hold a secret in {file}");
        }
        let can_run = |file: &&String| {
            let about = copy.id.join(file).metadata();
            about.is_ok_and(|a| a.permissions().mode() & 0o100 != 0)
        };
        Ok(CloudSkill {
            programs: files.keys().filter(can_run).cloned().collect(),
            files,
        })
    };
    Some(read())
}

/// What changes on this Mac when a skill comes from GitHub, or was deleted there. `twins` are
/// other copies with the same contents, and they follow so that the copies stay the same.
fn bring(
    env: &Env,
    scan: &Scan,
    name: &str,
    copy: Option<&SkillCopy>,
    twins: &[&SkillCopy],
    new: Option<&CloudSkill>,
) -> anyhow::Result<Vec<Edit>> {
    let place: PathBuf = copy.map_or_else(|| setup::target(env, name), |c| c.id.clone());
    let mut places = vec![place];
    places.extend(twins.iter().map(|c| c.id.clone()));
    if !twins.is_empty() {
        // Agents can call one folder by different names.
        let shared = scan.skills.iter().filter(|s| s.name != name).any(|s| {
            let mut entries = s.cells.iter().flat_map(|c| &c.entries);
            entries.any(|e| e.copy.as_ref().is_some_and(|id| places.contains(id)))
        });
        ensure!(!shared, "a copy of it has another name in another agent");
    }
    let mut edits = Vec::new();
    for place in &places {
        if let Some(new) = new {
            let from = "GitHub";
            edits.push(Edit::folder(env, place, &new.files, &new.programs, from)?);
            continue;
        }
        let links = repair::links_to(scan, place, Path::new(""));
        for path in links.iter().chain([place]) {
            edits.push(Edit::remove(env, path)?);
        }
    }
    Ok(edits)
}
