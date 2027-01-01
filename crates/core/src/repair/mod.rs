//! Finds problems that have a known repair, and makes that repair.

mod change;
mod control;
mod environment;
mod gateway;
pub use environment::Environment;
pub(crate) use gateway::{
    add_gateway, gateway_installed, gateway_setup, preview_gateway, preview_gateway_removal,
    remove_gateway,
};
pub(crate) mod plugins;
pub mod projects;
mod proposal;
pub mod protection;
mod server;
mod settings;
mod sync;
mod zapier;

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};

pub use change::{Changed, Edit, Receipt, Saved, What, history, undo};
pub(crate) use change::{Label, apply as apply_edits, place, skill_version, stamp};
pub(crate) use control::links_to;
pub use control::{Action, Preview, Way, change as change_skill, preview};
pub use proposal::{Plan, Step, accept, plan};
pub(crate) use proposal::{carry_out, copy_at, editable};
pub use server::{ServerAction, change_server, change_servers, preview_server, preview_servers};
pub use sync::{newest, preview_copies, sync_copies};
pub use zapier::{
    add_new_server, add_public, add_zapier, preview_new_server, preview_public, preview_zapier,
};

use crate::env::Env;
use crate::instructions::{AgentInstructions, Instructions, text};
use crate::model::{AgentId, Colour, Effect, Load, OffReason, Scan};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// Takes nothing away that works, so it is safe without a look at the preview.
    Automatic,
    /// Can remove something you want. Look at the preview first.
    Review,
    /// A command that you run yourself.
    ByYou,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Fix {
    pub id: String,
    pub effect: Effect,
    pub title: String,
    pub why: String,
    pub agents: Vec<AgentId>,
    pub skills: Vec<String>,
    /// Tokens this saves in every session.
    pub tokens: Option<usize>,
    /// What the repair does.
    pub action: String,
    /// What else changes.
    pub note: Option<String>,
    pub mode: Mode,
    pub command: Option<String>,
    pub edits: Vec<Edit>,
    /// Names these edits. `apply` refuses when they are no longer the same.
    pub stamp: String,
    /// Why nikothine cannot make the edits. The problem itself is real.
    pub error: Option<String>,
    // Opaque whole-folder fingerprints, only for differences between copies.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub versions: Option<BTreeMap<PathBuf, String>>,
}

impl Fix {
    fn new(id: &str, title: String, why: &str, action: &str) -> Self {
        Fix {
            id: id.into(),
            effect: Effect::Limits,
            title,
            why: why.into(),
            agents: Vec::new(),
            skills: Vec::new(),
            versions: None,
            tokens: None,
            action: action.into(),
            note: None,
            mode: Mode::Automatic,
            command: None,
            edits: Vec::new(),
            stamp: String::new(),
            error: None,
        }
    }

    fn edited(mut self, edits: anyhow::Result<Vec<Edit>>) -> Self {
        match edits {
            Ok(edits) => {
                self.stamp = change::stamp(&edits);
                self.edits = edits;
            }
            Err(error) => self.error = Some(format!("{error:#}")),
        }
        self
    }
}

pub fn fixes(env: &Env, scan: &Scan, instructions: &Instructions) -> Vec<Fix> {
    let mut out = Vec::new();
    out.extend(blocked_skills(env, scan));
    out.extend(trash(env, scan));
    out.extend(broken_links(env, scan));
    out.extend(loads_twice(env, instructions));
    out.extend(missing_rules(env, instructions));
    out.extend(outdated_copies(env, instructions));
    out.extend(missing_commands(env, scan));
    out.extend(sync::out_of_sync(env, scan));
    out.extend(sync::older_plugins(env, scan));
    // A repair that `apply` would refuse must not look safe to apply.
    for fix in &mut out {
        if fix.error.is_none()
            && !fix.edits.is_empty()
            && let Err(error) = protection::check(env, &fix.edits)
        {
            let why = format!("{error:#}");
            fix.error = Some(why.replace(" No files in this change were written.", ""));
        }
    }
    out
}

/// `stamp` is the one of the preview.
pub fn apply(env: &Env, fix: &Fix, stamp: &str) -> anyhow::Result<Receipt> {
    if let Some(error) = &fix.error {
        bail!("{error}");
    }
    if let Some(command) = &fix.command {
        bail!("run `{command}` yourself");
    }
    ensure!(!fix.edits.is_empty(), "nikothine cannot make this repair");
    ensure!(
        fix.stamp == stamp,
        "the files have changed since the preview"
    );
    let label = change::Label {
        fix: &fix.id,
        title: &fix.title,
        skill: None,
    };
    change::apply(env, label, &fix.edits)
}

/// A repair and the stamp of the preview you saw.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Wanted {
    pub id: String,
    pub stamp: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Outcome {
    pub made: Vec<Receipt>,
    /// Why the other repairs were not made.
    pub failed: Vec<String>,
}

/// Makes several repairs. All previews must be current at the start. After that it looks again
/// before each repair, because the one before it can have changed the same file.
pub fn apply_all(env: &Env, wanted: &[Wanted]) -> Outcome {
    let look = || {
        let scan = crate::scan(env);
        fixes(
            env,
            &scan,
            &crate::instructions::instructions(env, &scan, None),
        )
    };
    let mut out = Outcome::default();
    let mut current = look();
    let (fresh, old): (Vec<&Wanted>, Vec<&Wanted>) = wanted
        .iter()
        .partition(|w| current.iter().any(|f| f.id == w.id && f.stamp == w.stamp));
    out.failed.extend(
        old.iter()
            .map(|w| format!("{}: the files have changed since the preview", w.id)),
    );
    for (i, wanted) in fresh.iter().enumerate() {
        if i > 0 {
            current = look();
        }
        // An earlier repair can solve this problem too.
        let Some(fix) = current.iter().find(|f| f.id == wanted.id) else {
            continue;
        };
        match apply(env, fix, &fix.stamp) {
            Ok(receipt) => out.made.push(receipt),
            Err(error) => out.failed.push(format!("{}: {error:#}", fix.title)),
        }
    }
    out
}

fn read(path: &Path) -> anyhow::Result<String> {
    match std::fs::read_to_string(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        other => other.with_context(|| path.display().to_string()),
    }
}

pub(crate) fn names(agents: &BTreeSet<AgentId>) -> String {
    let names: Vec<&str> = agents.iter().map(|a| a.name()).collect();
    match names.as_slice() {
        [all @ .., last] if !all.is_empty() => format!("{} and {last}", all.join(", ")),
        _ => names.concat(),
    }
}

fn count(skills: usize) -> String {
    format!("{skills} {}", if skills == 1 { "skill" } else { "skills" })
}

fn grok_config(env: &Env) -> PathBuf {
    env.home.join(".grok/config.toml")
}

/// Edits one settings file.
fn setting(
    env: &Env,
    path: &Path,
    edit: impl Fn(&str) -> anyhow::Result<String>,
) -> anyhow::Result<Option<Edit>> {
    let text = edit(&read(path)?).with_context(|| path.display().to_string())?;
    let mut setting = Edit::write(env, path, text)?;
    // A whole settings file, credentials included, can fit on a changed
    // line. Leave its path and the description in a remote preview.
    if env.over_ssh
        && let Some(edit) = &mut setting
    {
        edit.lines.clear();
    }
    Ok(setting)
}

/// Agents whose settings can hide one skill, and that change is known to work.
const CAN_HIDE: [AgentId; 2] = [AgentId::Grok, AgentId::OpenCode];

fn blocked_skills(env: &Env, scan: &Scan) -> Option<Fix> {
    let mut found: BTreeMap<AgentId, Vec<String>> = BTreeMap::new();
    let mut skills = BTreeSet::new();
    for skill in &scan.skills {
        for cell in &skill.cells {
            if cell.colour != Colour::Red || !CAN_HIDE.contains(&cell.agent) {
                continue;
            }
            skills.insert(skill.name.clone());
            let hidden = found.entry(cell.agent).or_default();
            if cell.agent == AgentId::Grok {
                hidden.push(skill.name.clone());
            } else {
                let loaded = cell.entries.iter().filter(|e| e.is_loaded());
                hidden.extend(loaded.map(|e| e.call_name.clone()));
            }
        }
    }
    if skills.is_empty() {
        return None;
    }
    let agents: BTreeSet<AgentId> = found.keys().copied().collect();
    let edits = found
        .iter()
        .filter_map(|(agent, hidden)| {
            match agent {
                AgentId::Grok => setting(env, &grok_config(env), |text| {
                    settings::toml_list(text, &["skills"], "disabled", hidden)
                }),
                _ => setting(env, &opencode_config(env), |text| {
                    settings::opencode_deny(text, hidden)
                }),
            }
            .transpose()
        })
        .collect();
    let fix = Fix::new(
        "blocked-skills",
        format!("{} cannot work in {}", count(skills.len()), names(&agents)),
        "Each of them needs an MCP server that the agent does not have.",
        &format!("Hide them in {}", names(&agents)),
    );
    Some(Fix {
        effect: Effect::Blocks,
        agents: agents.into_iter().collect(),
        skills: skills.into_iter().collect(),
        ..fix.edited(edits)
    })
}

fn opencode_config(env: &Env) -> PathBuf {
    let dir = env.home.join(".config/opencode");
    let commented = dir.join("opencode.jsonc");
    if commented.is_file() {
        commented
    } else {
        dir.join("opencode.json")
    }
}

/// Whether this place, or the folder that it leads to, is in Claude Code's `.trash`.
fn in_trash(entry: &crate::model::Entry) -> bool {
    let trashed = |path: &Path| path.components().any(|c| c.as_os_str() == ".trash");
    trashed(&entry.path) || entry.copy.as_deref().is_some_and(trashed)
}

/// Claude Code moves deleted skills to `.trash` in its skill folder. Grok Build enters hidden folders.
fn trash(env: &Env, scan: &Scan) -> Option<Fix> {
    let mut folders = BTreeSet::new();
    let mut skills = BTreeSet::new();
    for skill in &scan.skills {
        let cells = skill.cells.iter().filter(|c| c.agent == AgentId::Grok);
        for entry in cells.flat_map(|c| &c.entries).filter(|e| e.is_loaded()) {
            let is_trash = |p: &&Path| p.file_name().is_some_and(|n| n == ".trash");
            if let Some(folder) = entry.path.ancestors().find(is_trash) {
                folders.insert(env.short(folder));
                skills.insert(skill.name.clone());
            }
        }
    }
    if skills.is_empty() {
        return None;
    }
    let folders: Vec<String> = folders.into_iter().collect();
    let edit = setting(env, &grok_config(env), |text| {
        settings::toml_list(text, &["skills"], "ignore", &folders)
    });
    let fix = Fix::new(
        "trash",
        format!("Grok Build loads {} from the trash", count(skills.len())),
        &format!(
            "Claude Code moves deleted skills to {}, and Grok Build reads that folder too.",
            folders.join(" and ")
        ),
        "Tell Grok Build to ignore the folder",
    );
    Some(Fix {
        agents: vec![AgentId::Grok],
        skills: skills.into_iter().collect(),
        ..fix.edited(edit.map(|e| e.into_iter().collect()))
    })
}

fn broken_links(env: &Env, scan: &Scan) -> Option<Fix> {
    let mut agents = BTreeSet::new();
    let mut skills = BTreeSet::new();
    let mut links = BTreeSet::new();
    for skill in &scan.skills {
        for cell in &skill.cells {
            for entry in &cell.entries {
                if matches!(entry.load, Load::Off(OffReason::BrokenLink { .. })) {
                    agents.insert(cell.agent);
                    skills.insert(skill.name.clone());
                    links.insert(change::place(&entry.path));
                }
            }
        }
    }
    if links.is_empty() {
        return None;
    }
    let edits = links.iter().map(|link| Edit::remove(env, link)).collect();
    let fix = Fix::new(
        "broken-links",
        match links.len() {
            1 => "1 skill links to a folder that is gone".into(),
            n => format!("{n} skills link to folders that are gone"),
        },
        "The agent finds a link where the skill should be, and skips it.",
        "Remove the links",
    );
    Some(Fix {
        agents: agents.into_iter().collect(),
        skills: skills.into_iter().collect(),
        note: Some("Keep a link when its folder is on a disk that is not connected now".into()),
        mode: Mode::Review,
        ..fix.edited(edits)
    })
}

fn of(instructions: &Instructions, agent: AgentId) -> Option<&AgentInstructions> {
    instructions.agents.iter().find(|a| a.agent == agent)
}

/// Grok Build reads the rules in `~/.cursor/rules` as well. It has one switch for all of them, so the other rules in that
/// folder move to Grok Build's own.
fn loads_twice(env: &Env, instructions: &Instructions) -> Option<Fix> {
    let cursor = env.home.join(".cursor/rules");
    let grok = of(instructions, AgentId::Grok)?;
    let (twice, others): (Vec<_>, Vec<_>) = grok
        .files
        .iter()
        .filter(|f| f.path.starts_with(&cursor) && f.is_always_read())
        .partition(|f| f.findings.iter().any(|f| f.rule == "loads-twice"));
    if twice.is_empty() {
        return None;
    }
    let edits = || -> anyhow::Result<Vec<Edit>> {
        let off = |text: &str| settings::toml_flag(text, &["compat", "cursor"], "rules", false);
        let mut edits: Vec<Edit> = setting(env, &grok_config(env), off)?.into_iter().collect();
        for file in others {
            let name = file.path.file_stem().context("a rule without a name")?;
            let own = env.home.join(".grok/rules").join(name).with_extension("md");
            ensure!(!own.exists(), "{} exists already", env.short(&own));
            edits.extend(Edit::write(env, &own, file.text.clone())?);
        }
        Ok(edits)
    };
    let paths: Vec<String> = twice.iter().map(|f| env.short(&f.path)).collect();
    let fix = Fix::new(
        "loads-twice",
        "Grok Build reads the same rules twice".into(),
        &format!(
            "It has the text of {} from another file already.",
            paths.join(" and ")
        ),
        "Stop Grok Build from reading rules in ~/.cursor/rules",
    );
    Some(Fix {
        agents: vec![AgentId::Grok],
        tokens: Some(twice.iter().map(|f| f.tokens).sum()),
        note: Some("Grok Build then also ignores `.cursor/rules` inside your projects".into()),
        mode: Mode::Review,
        ..fix.edited(edits())
    })
}

/// The file each agent reads in every project.
fn own_file(agent: AgentId) -> Option<&'static str> {
    match agent {
        AgentId::Codex => Some(".codex/AGENTS.md"),
        AgentId::Grok => Some(".grok/AGENTS.md"),
        AgentId::OpenCode => Some(".config/opencode/AGENTS.md"),
        AgentId::Antigravity => Some(".gemini/AGENTS.md"),
        AgentId::ClaudeCode | AgentId::Fx => None,
    }
}

/// `~/.agents/AGENTS.md` counts as shared when an agent reads it already.
fn missing_rules(env: &Env, instructions: &Instructions) -> Vec<Fix> {
    let shared = env.home.join(".agents/AGENTS.md");
    let Ok(target) = shared.canonicalize() else {
        return Vec::new();
    };
    let has = |agent: &AgentInstructions| {
        let mut read = agent.files.iter().filter(|f| f.is_always_read());
        read.any(|f| f.target == target)
    };
    if !instructions.agents.iter().any(has) {
        return Vec::new();
    }
    let without = instructions.agents.iter().filter(|a| !has(a));
    without
        .filter_map(|agent| {
            let path = env.home.join(own_file(agent.agent)?);
            // A file of its own is a choice, whatever it says.
            if path.symlink_metadata().is_ok() {
                return None;
            }
            let name = agent.agent.name();
            let fix = Fix::new(
                &format!("missing-rules-{}", agent.agent.command()),
                format!("{name} never gets the shared rules"),
                &format!("Nothing it reads holds the text of {}.", env.short(&shared)),
                "Link the shared rules",
            );
            Some(Fix {
                agents: vec![agent.agent],
                ..fix.edited(Edit::link(env, &path, &shared).map(|e| vec![e]))
            })
        })
        .collect()
}

/// It says so in a comment at the top. An edit is lost, or takes away what the installer added.
fn is_generated(text: &str) -> bool {
    let top = text.lines().take(5).collect::<Vec<_>>().join("\n");
    let top = top.to_lowercase();
    top.contains("do not edit") || top.contains("generated by")
}

fn outdated_copies(env: &Env, instructions: &Instructions) -> Vec<Fix> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for agent in &instructions.agents {
        for file in &agent.files {
            let Some(source) = file.copy_of.as_ref().filter(|_| seen.insert(&file.target)) else {
                continue;
            };
            let edits = || -> anyhow::Result<Vec<Edit>> {
                let old = read(&file.path)?;
                ensure!(
                    !is_generated(&old),
                    "an installer writes this file, so run that installer again"
                );
                let same_shape = text::split(&old).0.is_null();
                ensure!(same_shape, "the copy has a header that its source lacks");
                let edit = Edit::write(env, &file.path, read(source)?)?;
                Ok(edit.into_iter().collect())
            };
            let name = agent.agent.name();
            let fix = Fix::new(
                &format!("outdated-copy-{}", agent.agent.command()),
                format!("{name} has an outdated copy of its rules"),
                &format!(
                    "{} differs from {}.",
                    env.short(&file.path),
                    env.short(source)
                ),
                "Copy the source again",
            );
            out.push(Fix {
                agents: vec![agent.agent],
                note: Some("Lines that only the copy has are lost".into()),
                mode: Mode::Review,
                ..fix.edited(edits())
            });
        }
    }
    out
}

/// Common commands and the Homebrew formula that provides each. Only listed commands get an
/// install command, because a skill's text must not choose what is installed.
const FORMULAS: &[(&str, &str)] = &[
    ("aws", "awscli"),
    ("bat", "bat"),
    ("bun", "bun"),
    ("cargo", "rust"),
    ("deno", "deno"),
    ("fd", "fd"),
    ("ffmpeg", "ffmpeg"),
    ("ffprobe", "ffmpeg"),
    ("fzf", "fzf"),
    ("gh", "gh"),
    ("git", "git"),
    ("glab", "glab"),
    ("go", "go"),
    ("helm", "helm"),
    ("jq", "jq"),
    ("just", "just"),
    ("kubectl", "kubernetes-cli"),
    ("magick", "imagemagick"),
    ("node", "node"),
    ("npm", "node"),
    ("npx", "node"),
    ("pandoc", "pandoc"),
    ("pdftotext", "poppler"),
    ("pipx", "pipx"),
    ("pnpm", "pnpm"),
    ("rg", "ripgrep"),
    ("ruff", "ruff"),
    ("shellcheck", "shellcheck"),
    ("tmux", "tmux"),
    ("tree", "tree"),
    ("uv", "uv"),
    ("uvx", "uv"),
    ("wget", "wget"),
    ("yq", "yq"),
];

fn missing_commands(env: &Env, scan: &Scan) -> Vec<Fix> {
    if env.find_binary("brew").is_none() {
        return Vec::new();
    }
    let mut found: BTreeMap<String, (BTreeSet<AgentId>, BTreeSet<String>)> = BTreeMap::new();
    for skill in &scan.skills {
        for cell in &skill.cells {
            for entry in cell.entries.iter().filter(|e| e.is_loaded()) {
                for finding in entry
                    .findings
                    .iter()
                    .filter(|f| f.rule == "missing-command")
                {
                    let Some(command) = finding.message.split('`').nth(1) else {
                        continue;
                    };
                    let (agents, skills) = found.entry(command.into()).or_default();
                    agents.insert(cell.agent);
                    skills.insert(skill.name.clone());
                }
            }
        }
    }
    let known = |command: &str| FORMULAS.iter().find(|(name, _)| *name == command);
    found
        .into_iter()
        .filter_map(|(command, (agents, skills))| {
            let (_, formula) = known(&command)?;
            let fix = Fix::new(
                &format!("missing-command-{command}"),
                format!(
                    "{} cannot find the command `{command}`",
                    count(skills.len())
                ),
                "They use it, and it is not installed.",
                "Install it with Homebrew",
            );
            Some(Fix {
                agents: agents.into_iter().collect(),
                skills: skills.into_iter().collect(),
                mode: Mode::ByYou,
                command: Some(format!("brew install {formula}")),
                ..fix
            })
        })
        .collect()
}
