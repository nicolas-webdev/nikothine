//! What each agent reads, and how it chooses when two skills share a name.
//! `docs/architecture.md` links the documentation or the report behind each rule.

mod antigravity;
mod claude_code;
mod codex;
mod fx;
mod grok;
mod opencode;

use std::path::{Component, Path, PathBuf};

use crate::env::Env;
use crate::model::{AgentId, Entry, Load, Manifest, OffReason, Scope, Switch};

/// One folder to search, and how this agent searches it.
#[derive(Clone, Debug)]
pub struct Source {
    pub path: PathBuf,
    pub scope: Scope,
    /// How many folders below `path` a `SKILL.md` may be.
    pub depth: usize,
    pub enters_hidden: bool,
    pub follows_links: bool,
    /// Folder names directly under `path` that belong to another source.
    pub skip: &'static [&'static str],
}

impl Source {
    pub fn new(path: impl Into<PathBuf>, scope: Scope) -> Self {
        Source {
            path: path.into(),
            scope,
            depth: 1,
            enters_hidden: false,
            follows_links: true,
            skip: &[],
        }
    }

    pub fn depth(self, depth: usize) -> Self {
        Source { depth, ..self }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Collision {
    FirstWins,
    LastWins,
}

/// Sees one skill before names are compared, and may turn it off.
pub struct Candidate<'a> {
    pub name: &'a str,
    pub call_name: &'a str,
    pub path: &'a Path,
    pub scope: &'a Scope,
    /// The folder after links are resolved.
    pub copy: &'a Path,
    pub manifest: &'a Manifest,
}

type OffRule = Box<dyn Fn(&Candidate) -> Option<OffReason>>;
type SameSkillRule = fn(&Candidate) -> Option<String>;
type AutomaticRule = Box<dyn Fn(&Candidate) -> bool>;

/// Everything nikothine knows about how one agent finds skills.
pub struct Profile {
    pub sources: Vec<Source>,
    pub collision: Collision,
    /// Two skills with the same key compete, and `collision` picks one. `None` never competes.
    pub same_skill: SameSkillRule,
    /// The folder name is the skill's name, whatever the frontmatter says.
    pub named_by_folder: bool,
    /// Joins the plugin's name and the skill's name.
    pub plugin_separator: &'static str,
    /// A folder that holds a `SKILL.md` is searched for more skills.
    pub searches_inside_skills: bool,
    pub off: OffRule,
    pub automatic: AutomaticRule,
}

/// Returns `None` when the agent has neither a command nor a folder on this Mac.
pub fn profile(id: AgentId, env: &Env) -> Option<Profile> {
    let (folder, build): (_, fn(&Env) -> Profile) = match id {
        AgentId::ClaudeCode => (".claude", claude_code::profile),
        AgentId::Codex => (".codex", codex::profile),
        AgentId::Grok => (".grok", grok::profile),
        AgentId::OpenCode => (".config/opencode", opencode::profile),
        AgentId::Antigravity => (".gemini/config", antigravity::profile),
        AgentId::Fx => (".fx", fx::profile),
    };
    let present = env.home.join(folder).is_dir() || env.find_binary(id.command()).is_some();
    present.then(|| build(env))
}

/// Where a skill goes that only this agent should get.
pub fn own_folder(id: AgentId, env: &Env) -> PathBuf {
    env.home.join(match id {
        AgentId::ClaudeCode => ".claude/skills",
        AgentId::Codex => ".codex/skills",
        AgentId::Grok => ".grok/skills",
        AgentId::OpenCode => ".config/opencode/skills",
        AgentId::Antigravity => ".gemini/config/skills",
        AgentId::Fx => ".fx/skills",
    })
}

/// Whether the agent reads skills from this folder.
pub fn reads(id: AgentId, env: &Env, folder: &Path) -> bool {
    let sources = profile(id, env).map(|p| p.sources).unwrap_or_default();
    sources.iter().any(|s| s.path == folder)
}

/// Codex and Grok Build were measured, plugin skills included. The others are in their documentation:
/// <https://code.claude.com/docs/en/skills>, <https://opencode.ai/docs/skills>,
/// <https://antigravity.google/docs/customization-discovery>, <https://fx.sh/docs/capabilities/skills>.
pub fn switch(env: &Env, id: AgentId, entries: &[Entry]) -> Switch {
    let none = |why: &str| Switch::None { why: why.into() };
    let is_off = |e: &&Entry| matches!(e.load, Load::Off(OffReason::Disabled { .. }));
    let on = entries.iter().any(Entry::is_loaded);
    let Some(entry) = entries
        .iter()
        .find(|e| e.is_loaded())
        .or_else(|| entries.iter().find(is_off))
    else {
        return none("Another reason keeps it off");
    };
    let clis = [".gemini/antigravity-cli/skills", ".gemini/skills"];
    match (id, &entry.scope) {
        (AgentId::Fx, _) => none("fx has no switch for a skill"),
        (AgentId::ClaudeCode | AgentId::Antigravity, Scope::Plugin(name)) => none(&format!(
            "{} has a switch only for the whole plugin {name}",
            id.name()
        )),
        (AgentId::ClaudeCode, Scope::Account) => none("Turn it off on claude.ai"),
        (AgentId::Antigravity, _)
            if clis
                .iter()
                .any(|c| entry.path.starts_with(env.home.join(c))) =>
        {
            none("Antigravity has no switch for skills in this folder")
        }
        // Grok Build 2.0.25 still lists a disabled copy outside an ignored folder in `grok inspect`.
        // The name switch can restore that copy without changing the folder exclusion.
        (AgentId::Grok, _)
            if !on
                && entries
                    .iter()
                    .filter(is_off)
                    .all(|e| e.load == Load::Off(grok::ignored_folder())) =>
        {
            none("Grok Build ignores the whole folder")
        }
        _ if on => Switch::On,
        _ => Switch::Off,
    }
}

/// A fact about an agent that touches every skill in it.
pub fn note(id: AgentId) -> Option<&'static str> {
    match id {
        AgentId::Codex => Some(
            "Codex shows its model the names of skills without their descriptions, so a skill starts by itself only when its name says enough. Seen in Codex 0.180",
        ),
        _ => None,
    }
}

/// `~/.cursor` is not listed: Grok Build reads it, and alone it is only legacy files.
pub const UNSUPPORTED: &[(&str, &str)] = &[
    ("GitHub Copilot", ".copilot"),
    ("Windsurf", ".codeium/windsurf"),
    ("Factory", ".factory"),
    ("Kiro", ".kiro"),
    ("Qwen Code", ".qwen"),
    ("Kimi", ".kimi"),
    ("Hermes", ".hermes"),
    ("Mistral Vibe", ".vibe"),
    ("Amp", ".config/amp"),
    ("Goose", ".config/goose"),
    ("Crush", ".config/crush"),
];

/// Plugin skills carry their plugin's name, so they never compete with others.
fn by_name(c: &Candidate) -> Option<String> {
    (!matches!(c.scope, Scope::Plugin(_))).then(|| c.call_name.to_string())
}

/// Every skill stays listed, but one folder reached twice is one skill.
fn by_folder_on_disk(c: &Candidate) -> Option<String> {
    Some(c.copy.to_string_lossy().into_owned())
}

/// Drops the `./` that manifests put in paths.
fn tidy(path: &Path) -> PathBuf {
    path.components()
        .filter(|c| *c != Component::CurDir)
        .collect()
}
