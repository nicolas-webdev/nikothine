//! Counts how often each skill is used, from the logs that agents keep. The database holds the
//! skill, agent, project folder, session and time of each use, and nothing else from a log.

mod logs;
mod store;

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use serde::Serialize;

pub use store::Store;

use crate::env::Env;
use crate::model::{AgentId, Scan};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    /// The model called the skill through a tool made for that.
    Called,
    /// You typed `/name`.
    Typed,
    /// A tool call read the skill's file. Editing a skill also does that.
    Read,
}

/// One use of a skill. `key` is the agent's own id of the call, because a resumed session repeats
/// earlier lines.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Use {
    pub key: String,
    pub agent: AgentId,
    pub kind: Kind,
    pub skill: String,
    pub session: String,
    pub project: Option<String>,
    /// Seconds since 1970.
    pub at: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Label {
    Exact,
    Inferred,
    /// The agent keeps no log that nikothine can read. This is not the same as zero.
    Unknown,
}

pub fn label(agent: AgentId) -> Label {
    match agent {
        AgentId::ClaudeCode | AgentId::OpenCode => Label::Exact,
        AgentId::Codex | AgentId::Grok | AgentId::Fx => Label::Inferred,
        AgentId::Antigravity => Label::Unknown,
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Count {
    /// Calls by the model. For an inferred count, the number of sessions that read the skill.
    pub uses: u64,
    /// Times you typed `/name`.
    pub typed: u64,
    pub last_used: i64,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct AgentUsage {
    pub agent: AgentId,
    pub label: Label,
    /// By the skill's plain name.
    pub skills: BTreeMap<String, Count>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Usage {
    pub agents: Vec<AgentUsage>,
    /// Log files that could not be read, so the counts may be too low.
    pub unread: Vec<PathBuf>,
}

/// Reads what is new in the logs, then counts.
pub fn usage(env: &Env, scan: &Scan) -> anyhow::Result<Usage> {
    let mut store = Store::open(&env.home)?;
    let unread = logs::update(env, &mut store)?;
    let uses = store.uses()?;
    let agents = scan
        .agents
        .iter()
        .map(|agent| AgentUsage {
            agent: agent.id,
            label: label(agent.id),
            skills: count(scan, agent.id, &uses),
        })
        .collect();
    Ok(Usage { agents, unread })
}

fn count(scan: &Scan, agent: AgentId, uses: &[Use]) -> BTreeMap<String, Count> {
    let mut plain: HashMap<&str, &str> = HashMap::new();
    for skill in &scan.skills {
        for cell in skill.cells.iter().filter(|c| c.agent == agent) {
            for entry in &cell.entries {
                plain.insert(&entry.call_name, &skill.name);
            }
        }
    }
    let known = |name: &str| scan.skills.iter().any(|s| s.name == name);
    let mut out: BTreeMap<String, Count> = BTreeMap::new();
    let mut sessions = std::collections::HashSet::new();
    for one in uses.iter().filter(|u| u.agent == agent) {
        let bare = one.skill.rsplit(':').next().unwrap_or(&one.skill);
        let name = plain.get(one.skill.as_str()).copied().unwrap_or(bare);
        // `/model` and `/compact` are commands of the agent. A read can be of any file.
        if one.kind != Kind::Called && !known(name) {
            continue;
        }
        let count = out.entry(name.to_string()).or_default();
        count.last_used = count.last_used.max(one.at);
        match one.kind {
            Kind::Called => count.uses += 1,
            Kind::Typed => count.typed += 1,
            Kind::Read => {
                if sessions.insert((&one.session, name)) {
                    count.uses += 1;
                }
            }
        }
    }
    out
}
