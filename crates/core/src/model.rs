use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum AgentId {
    ClaudeCode,
    Codex,
    Grok,
    OpenCode,
    Antigravity,
    Fx,
}

impl AgentId {
    pub const ALL: [AgentId; 6] = [
        AgentId::ClaudeCode,
        AgentId::Codex,
        AgentId::Grok,
        AgentId::OpenCode,
        AgentId::Antigravity,
        AgentId::Fx,
    ];

    pub fn name(self) -> &'static str {
        match self {
            AgentId::ClaudeCode => "Claude Code",
            AgentId::Codex => "Codex",
            AgentId::Grok => "Grok Build",
            AgentId::OpenCode => "OpenCode",
            AgentId::Antigravity => "Antigravity",
            AgentId::Fx => "fx",
        }
    }

    pub fn command(self) -> &'static str {
        match self {
            AgentId::ClaudeCode => "claude",
            AgentId::Codex => "codex",
            AgentId::Grok => "grok",
            AgentId::OpenCode => "opencode",
            AgentId::Antigravity => "agy",
            AgentId::Fx => "fx",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", content = "plugin", rename_all = "snake_case")]
pub enum Scope {
    Bundled,
    User,
    Account,
    Plugin(String),
}

/// A folder that an agent reads skills from. Roots are listed in the order the agent reads them.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Root {
    pub path: PathBuf,
    pub scope: Scope,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Agent {
    pub id: AgentId,
    pub name: &'static str,
    pub binary: Option<PathBuf>,
    pub version: Option<String>,
    pub roots: Vec<Root>,
    pub note: Option<&'static str>,
    /// Whether it can be asked for a repair.
    pub answers: bool,
}

/// These applications host agents. They do not own a row of skill switches.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum CodingApp {
    T3Code,
    Orca,
}

impl CodingApp {
    pub fn bundle_id(self) -> &'static str {
        match self {
            Self::T3Code => "com.t3tools.t3code",
            Self::Orca => "com.stablyai.orca",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::T3Code => "T3 Code",
            Self::Orca => "Orca",
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Client {
    pub id: CodingApp,
    // False when only a data folder was found. It can outlive the app.
    pub installed: bool,
}

/// An agent that left a folder on this Mac and that nikothine cannot read yet.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Unsupported {
    pub name: &'static str,
    pub path: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", content = "name", rename_all = "snake_case")]
pub enum Owner {
    Installer(String),
    SkillsCli,
    Plugin(String),
    Agent(AgentId),
    Account,
    Unknown,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Manifest {
    pub name: Option<String>,
    pub description: Option<String>,
    /// Top-level frontmatter keys, in alphabetical order.
    pub fields: Vec<String>,
    pub disable_model_invocation: bool,
    /// Why the frontmatter could not be read. `None` also when the file has no frontmatter.
    pub error: Option<String>,
}

/// One skill folder on disk. `id` is its resolved path, so two links to one folder are one copy.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SkillCopy {
    pub id: PathBuf,
    /// SHA-256 of `SKILL.md`.
    pub hash: String,
    pub manifest: Manifest,
    pub owner: Owner,
    pub origin: Origin,
}

/// What this Mac has on record about where a copy came from.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Origin {
    /// `owner/name` on GitHub, or `host/path`.
    pub repo: Option<String>,
    /// Only the plugin itself names the repository, and no installer recorded it.
    pub claimed: bool,
    pub marketplace: Option<String>,
    /// What the claude.ai account calls the source, such as `anthropic`.
    pub maker: Option<String>,
    // The GitHub repository that nikothine installed this copy from. Unlike `repo`, it does not
    // mean that something else manages the copy.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub installed_from: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OffReason {
    Shadowed { by: PathBuf },
    Disabled { setting: String },
    Excluded { why: String },
    HiddenFolder,
    BrokenLink { target: PathBuf },
    Unreadable { why: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "state", content = "reason", rename_all = "snake_case")]
pub enum Load {
    Loaded,
    Off(OffReason),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Effect {
    Limits,
    Blocks,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Finding {
    pub rule: &'static str,
    pub effect: Effect,
    pub line: Option<u32>,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Colour {
    Green,
    Amber,
    Red,
    Gray,
}

/// The answer for one copy of a skill in one agent.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Entry {
    /// What you type in this agent to call the skill.
    pub call_name: String,
    /// The path as the agent sees it, before links are resolved.
    pub path: PathBuf,
    /// `None` when the path leads nowhere.
    pub copy: Option<PathBuf>,
    pub scope: Scope,
    /// Whether the model may start the skill by itself.
    pub automatic: bool,
    pub load: Load,
    pub findings: Vec<Finding>,
    /// Why nikothine does not move or delete what is at `path`.
    pub locked: Option<String>,
}

impl Entry {
    pub fn is_loaded(&self) -> bool {
        self.load == Load::Loaded
    }

    pub fn colour(&self) -> Colour {
        if !self.is_loaded() {
            return Colour::Gray;
        }
        if self.findings.iter().any(|f| f.effect == Effect::Blocks) {
            Colour::Red
        } else if self.findings.is_empty() {
            Colour::Green
        } else {
            Colour::Amber
        }
    }
}

/// One skill in one agent. No entries means that no folder this agent reads holds the skill.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Cell {
    pub agent: AgentId,
    pub colour: Colour,
    pub entries: Vec<Entry>,
    pub switch: Switch,
}

/// Whether the agent has a setting that turns this skill off, and where it stands.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Switch {
    On,
    Off,
    None { why: String },
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Skill {
    pub name: String,
    pub cells: Vec<Cell>,
}

/// A settings file that exists and could not be read. The verdicts that depend on it may be wrong.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Problem {
    pub path: PathBuf,
    pub message: String,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Scan {
    pub agents: Vec<Agent>,
    pub unsupported: Vec<Unsupported>,
    pub skills: Vec<Skill>,
    pub copies: Vec<SkillCopy>,
    /// MCP servers.
    pub servers: Vec<crate::mcp::Server>,
    pub problems: Vec<Problem>,
    // Older helpers and machines without a known app omit this field.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub clients: Option<Vec<Client>>,
    // Agent folders that an environment variable moves elsewhere. Omitted when there are none.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub moved: Option<Vec<Moved>>,
}

/// An environment variable that points an agent at a folder nikothine does not read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Moved {
    pub agent: AgentId,
    pub variable: &'static str,
    /// The folder nikothine uses instead.
    pub standard: &'static str,
}

impl Scan {
    /// The copy in this resolved folder. `scan` sorts the copies by it.
    pub(crate) fn copy(&self, id: &Path) -> Option<&SkillCopy> {
        let at = self.copies.binary_search_by(|c| c.id.as_path().cmp(id));
        at.ok().map(|i| &self.copies[i])
    }

    pub fn entries(&self, agent: AgentId) -> impl Iterator<Item = &Entry> {
        self.skills
            .iter()
            .flat_map(|s| &s.cells)
            .filter(move |c| c.agent == agent)
            .flat_map(|c| &c.entries)
    }
}
