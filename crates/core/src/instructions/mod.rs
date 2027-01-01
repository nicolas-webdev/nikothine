//! Which instruction files (`AGENTS.md`, `CLAUDE.md` and similar) each agent reads, in order, and
//! what is wrong with them. Reports omit text. Opening a document requires its scanned fingerprint.

mod checks;
mod sources;
pub(crate) mod text;

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::env::Env;
use crate::model::{AgentId, Finding, Load, OffReason, Owner, Scan};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Reach {
    EveryProject,
    ThisProject,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct InstructionFile {
    pub path: PathBuf,
    /// The file after links are resolved.
    pub target: PathBuf,
    pub reach: Reach,
    /// The file whose import line brings this one in.
    pub imported_by: Option<PathBuf>,
    pub bytes: usize,
    /// One token for every four bytes. A rough guide, and the rule Grok uses.
    pub tokens: usize,
    /// The agent sees only a description until the file applies.
    pub on_demand: bool,
    pub load: Load,
    pub owner: Owner,
    /// The file that this one looks like a copy of, when the two differ.
    pub copy_of: Option<PathBuf>,
    pub digest: String,
    pub findings: Vec<Finding>,
    #[serde(skip)]
    pub(crate) original: String,
    /// Without frontmatter. Never part of any output.
    #[serde(skip)]
    pub(crate) text: String,
}

impl InstructionFile {
    /// Its whole text is in every session.
    pub fn is_always_read(&self) -> bool {
        self.load == Load::Loaded && !self.on_demand
    }
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct AgentInstructions {
    pub agent: AgentId,
    /// In the order the agent reads them.
    pub files: Vec<InstructionFile>,
    /// Tokens in every session.
    pub tokens: usize,
    /// Findings about all files together.
    pub findings: Vec<Finding>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Instructions {
    pub folder: Option<PathBuf>,
    pub agents: Vec<AgentInstructions>,
    /// Findings about the project itself, whatever agent reads it.
    pub project: Vec<Finding>,
}

/// Reads the instruction files for every project, and for one project when `folder` is given.
pub fn instructions(env: &Env, scan: &Scan, folder: Option<&Path>) -> Instructions {
    let folder = folder.map(|f| f.canonicalize().unwrap_or(f.to_path_buf()));
    let project = Project::new(env, folder.as_deref());
    let originals = checks::originals(env);
    let agents = scan
        .agents
        .iter()
        .map(|agent| {
            let mut files = read(env, agent.id, &project);
            let mut findings = Vec::new();
            checks::run(env, agent.id, &originals, &mut files, &mut findings);
            let read = files.iter().filter(|f| f.is_always_read());
            AgentInstructions {
                agent: agent.id,
                tokens: read.map(|f| f.tokens).sum(),
                files,
                findings,
            }
        })
        .collect();
    let project = checks::project(&project);
    Instructions {
        folder,
        agents,
        project,
    }
}

/// The folders that lead to one project folder.
struct Project {
    /// From the root of the repository to the folder. Only the folder outside a repository.
    in_repository: Vec<PathBuf>,
    /// From below the home folder to the folder. Only `in_repository` elsewhere.
    below_home: Vec<PathBuf>,
    /// From below the root of the disk to the folder.
    all: Vec<PathBuf>,
}

impl Project {
    fn new(env: &Env, folder: Option<&Path>) -> Self {
        let Some(folder) = folder else {
            return Project {
                in_repository: Vec::new(),
                below_home: Vec::new(),
                all: Vec::new(),
            };
        };
        let down_from = |keep: &dyn Fn(&Path) -> bool| -> Vec<PathBuf> {
            let mut dirs: Vec<PathBuf> = folder
                .ancestors()
                .take_while(|d| keep(d))
                .map(Path::to_path_buf)
                .collect();
            dirs.reverse();
            dirs
        };
        let root = folder.ancestors().find(|d| d.join(".git").exists());
        let root = root.unwrap_or(folder).to_path_buf();
        let home = env.home.canonicalize().unwrap_or(env.home.clone());
        let in_repository = down_from(&|d| d.starts_with(&root));
        let below_home = if folder.starts_with(&home) {
            down_from(&|d| d != home)
        } else {
            in_repository.clone()
        };
        Project {
            in_repository,
            below_home,
            all: down_from(&|d| d.parent().is_some()),
        }
    }
}

fn read(env: &Env, agent: AgentId, project: &Project) -> Vec<InstructionFile> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for found in sources::sources(env, agent, project) {
        let Ok(bytes) = std::fs::read(&found.path) else {
            continue;
        };
        // One file under two names, such as a link, is read once by its own path.
        if !seen.insert(found.path.to_string_lossy().to_lowercase()) {
            continue;
        }
        let full = String::from_utf8_lossy(&bytes);
        let (header, body) = text::split(&full);
        let mode = (found.mode)(&header);
        let file = file(env, &found, &full, body, None, mode);
        let expands = sources::import_style(agent).filter(|_| file.load == Load::Loaded);
        let index = out.len();
        out.push(file);
        if let Some(style) = expands {
            add_imports(env, style, index, 0, &mut seen, &mut out);
        }
    }
    out
}

/// Claude Code follows imports four files deep. The same limit serves Antigravity, whose docs give none.
const DEEPEST_IMPORT: usize = 4;

fn add_imports(
    env: &Env,
    style: text::ImportStyle,
    parent: usize,
    depth: usize,
    seen: &mut HashSet<String>,
    out: &mut Vec<InstructionFile>,
) {
    if depth == DEEPEST_IMPORT {
        return;
    }
    let (path, reach) = (out[parent].path.clone(), out[parent].reach);
    for target in text::imports(env, &path, &out[parent].text, style) {
        let Ok(bytes) = std::fs::read(&target) else {
            continue;
        };
        if !seen.insert(target.to_string_lossy().to_lowercase()) {
            continue;
        }
        let full = String::from_utf8_lossy(&bytes);
        let (_, body) = text::split(&full);
        let found = sources::Found::always(target, reach);
        let index = out.len();
        let mode = sources::Mode::Always;
        out.push(file(env, &found, &full, body, Some(path.clone()), mode));
        add_imports(env, style, index, depth + 1, seen, out);
    }
}

fn file(
    env: &Env,
    found: &sources::Found,
    full: &str,
    body: &str,
    imported_by: Option<PathBuf>,
    mode: sources::Mode,
) -> InstructionFile {
    let target = found.path.canonicalize().unwrap_or(found.path.clone());
    let managed = crate::installer::Managed::load(env);
    let owner = match managed
        .owner(&target)
        .or_else(|| managed.owner(&found.path))
    {
        Some(name) => Owner::Installer(name.into()),
        None => Owner::Unknown,
    };
    let load = match (&found.off, mode) {
        (Some(reason), _) => Load::Off(reason.clone()),
        (None, sources::Mode::Ignored(why)) => Load::Off(OffReason::Excluded { why: why.into() }),
        _ => Load::Loaded,
    };
    InstructionFile {
        path: found.path.clone(),
        target,
        reach: found.reach,
        imported_by,
        digest: crate::hash::sha256_hex(full.as_bytes()),
        original: full.to_owned(),
        bytes: body.len(),
        tokens: body.len() / 4,
        on_demand: mode == sources::Mode::OnDemand,
        load,
        owner,
        copy_of: None,
        findings: Vec::new(),
        text: body.to_string(),
    }
}
