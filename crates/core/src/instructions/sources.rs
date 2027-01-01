//! Where each agent looks for instruction files. `docs/architecture.md` links the documentation.

use std::path::{Path, PathBuf};

use serde_yaml_ng::Value as Yaml;

use super::text::ImportStyle;
use super::{Project, Reach};
use crate::env::Env;
use crate::model::{AgentId, OffReason};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Always,
    OnDemand,
    Ignored(&'static str),
}

pub struct Found {
    pub path: PathBuf,
    pub reach: Reach,
    pub off: Option<OffReason>,
    /// Decides from the frontmatter.
    pub mode: fn(&Yaml) -> Mode,
}

impl Found {
    pub fn always(path: PathBuf, reach: Reach) -> Self {
        Found {
            path,
            reach,
            off: None,
            mode: |_| Mode::Always,
        }
    }
}

pub fn import_style(agent: AgentId) -> Option<ImportStyle> {
    match agent {
        AgentId::ClaudeCode => Some(ImportStyle::At),
        AgentId::Antigravity => Some(ImportStyle::Label),
        _ => None,
    }
}

pub fn sources(env: &Env, agent: AgentId, project: &Project) -> Vec<Found> {
    let mut list = List(Vec::new());
    match agent {
        AgentId::ClaudeCode => claude_code(env, project, &mut list),
        AgentId::Codex => codex(env, project, &mut list),
        AgentId::Grok => grok(env, project, &mut list),
        AgentId::OpenCode => opencode(env, project, &mut list),
        AgentId::Antigravity => antigravity(env, project, &mut list),
        AgentId::Fx => fx(env, project, &mut list),
    }
    list.0
}

struct List(Vec<Found>);

impl List {
    fn file(&mut self, path: PathBuf, reach: Reach) -> bool {
        let exists = path.is_file();
        if exists {
            self.0.push(Found::always(path, reach));
        }
        exists
    }

    /// The first file is read, and the others lose to it.
    fn first(&mut self, dir: &Path, names: &[&str], reach: Reach) {
        let mut winner: Option<PathBuf> = None;
        for path in names.iter().map(|n| dir.join(n)) {
            let empty = std::fs::read_to_string(&path).is_ok_and(|t| t.trim().is_empty());
            if !path.is_file() || empty {
                continue;
            }
            let mut found = Found::always(path.clone(), reach);
            match &winner {
                Some(by) => found.off = Some(OffReason::Shadowed { by: by.clone() }),
                None => winner = Some(path),
            }
            self.0.push(found);
        }
    }

    fn rules(&mut self, dir: &Path, extension: &str, reach: Reach, mode: fn(&Yaml) -> Mode) {
        for path in files(dir) {
            if path.extension().is_some_and(|e| e == extension) {
                self.0.push(Found {
                    mode,
                    ..Found::always(path, reach)
                });
            }
        }
    }
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let mut out: Vec<PathBuf> = entries.map(|e| e.path()).filter(|p| p.is_file()).collect();
    out.sort();
    out
}

fn claude_code(env: &Env, project: &Project, list: &mut List) {
    fn by_paths(header: &Yaml) -> Mode {
        match header.get("paths") {
            Some(_) => Mode::OnDemand,
            None => Mode::Always,
        }
    }
    fn nested_rules(dir: &Path, reach: Reach, list: &mut List) {
        list.rules(dir, "md", reach, by_paths);
        let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
        let mut folders: Vec<PathBuf> = entries.map(|e| e.path()).filter(|p| p.is_dir()).collect();
        folders.sort();
        for folder in folders {
            nested_rules(&folder, reach, list);
        }
    }
    let own = env.home.join(".claude");
    list.file(own.join("CLAUDE.md"), Reach::EveryProject);
    nested_rules(&own.join("rules"), Reach::EveryProject, list);
    let here = Reach::ThisProject;
    let mut any = false;
    let outside_home = |d: &&PathBuf| d.canonicalize().ok() != env.home.canonicalize().ok();
    for dir in &project.all {
        any |= list.file(dir.join("CLAUDE.md"), here);
        if outside_home(&dir) {
            any |= list.file(dir.join(".claude/CLAUDE.md"), here);
            nested_rules(&dir.join(".claude/rules"), here, list);
        }
        any |= list.file(dir.join("CLAUDE.local.md"), here);
    }
    if !any {
        for dir in &project.all {
            list.file(dir.join("AGENTS.md"), here);
        }
    }
}

fn codex(env: &Env, project: &Project, list: &mut List) {
    let own = env.home.join(".codex");
    let config = env.toml(&own.join("config.toml"));
    let mut names = vec!["AGENTS.override.md", "AGENTS.md"];
    list.first(&own, &names, Reach::EveryProject);
    let fallback = config
        .get("project_doc_fallback_filenames")
        .and_then(|f| f.as_array());
    names.extend(fallback.into_iter().flatten().filter_map(|n| n.as_str()));
    for dir in &project.in_repository {
        list.first(dir, &names, Reach::ThisProject);
    }
}

fn grok(env: &Env, project: &Project, list: &mut List) {
    const NAMES: [&str; 4] = ["agents.md", "claude.md", "claude.local.md", "agent.md"];
    /// The disk may ignore case, so names are compared in lower case.
    fn named(dir: &Path, names: &[&str], reach: Reach, list: &mut List) {
        let here = files(dir);
        let lower = |p: &Path| p.file_name().map(|n| n.to_string_lossy().to_lowercase());
        for name in names {
            for path in here.iter().filter(|p| lower(p).as_deref() == Some(*name)) {
                list.file(path.clone(), reach);
            }
        }
    }
    fn cursor_rule(header: &Yaml) -> Mode {
        if header.get("alwaysApply").and_then(Yaml::as_bool) == Some(true) {
            Mode::Always
        } else if header.get("globs").is_some() || header.get("description").is_some() {
            Mode::OnDemand
        } else {
            Mode::Ignored(
                "Grok Build reads an `.mdc` rule only when it has `alwaysApply`, `globs` or a description",
            )
        }
    }
    let own = env.home.join(".grok");
    let config = env.toml(&own.join("config.toml"));
    let reads = |vendor: &str| {
        let cell = config
            .get("compat")
            .and_then(|c| c.get(vendor)?.get("rules")?.as_bool());
        cell.unwrap_or(true)
    };
    let (claude, cursor) = (reads("claude"), reads("cursor"));
    let every = Reach::EveryProject;
    named(&own, &NAMES, every, list);
    if claude {
        named(&env.home.join(".claude"), &NAMES, every, list);
    }
    if cursor {
        named(&env.home.join(".cursor"), &NAMES, every, list);
    }
    let rules = |base: &Path, reach: Reach, list: &mut List| {
        list.rules(&base.join(".grok/rules"), "md", reach, |_| Mode::Always);
        if claude {
            list.rules(&base.join(".claude/rules"), "md", reach, |_| Mode::Always);
        }
        if cursor {
            let dir = base.join(".cursor/rules");
            list.rules(&dir, "md", reach, |_| Mode::Always);
            list.rules(&dir, "mdc", reach, cursor_rule);
        }
    };
    rules(&env.home, every, list);
    let extra = config
        .get("paths")
        .and_then(|p| p.get("extra_rule_dirs")?.as_array());
    for dir in extra.into_iter().flatten().filter_map(|d| d.as_str()) {
        list.rules(&env.expand(dir), "md", every, |_| Mode::Always);
    }
    for dir in &project.in_repository {
        named(dir, &NAMES, Reach::ThisProject, list);
        if claude {
            let names = ["claude.md", "claude.local.md"];
            named(&dir.join(".claude"), &names, Reach::ThisProject, list);
        }
        rules(dir, Reach::ThisProject, list);
    }
}

fn opencode(env: &Env, project: &Project, list: &mut List) {
    let own = env.home.join(".config/opencode");
    if !list.file(own.join("AGENTS.md"), Reach::EveryProject) {
        list.file(env.home.join(".claude/CLAUDE.md"), Reach::EveryProject);
    }
    // The nearest folder comes first.
    for dir in project.below_home.iter().rev() {
        list.first(dir, &["AGENTS.md", "CLAUDE.md"], Reach::ThisProject);
    }
    for file in ["opencode.json", "opencode.jsonc"] {
        let config = env.jsonc(&own.join(file));
        let paths = config["instructions"].as_array().into_iter().flatten();
        for path in paths.filter_map(|p| p.as_str()) {
            // A web address or a pattern such as `docs/*.md` matches no file here.
            list.file(env.expand(path), Reach::EveryProject);
        }
    }
}

fn antigravity(env: &Env, project: &Project, list: &mut List) {
    fn by_trigger(header: &Yaml) -> Mode {
        match header.get("trigger").and_then(Yaml::as_str) {
            Some("always_on") => Mode::Always,
            Some("model_decision" | "glob" | "manual") => Mode::OnDemand,
            _ => Mode::Ignored("Antigravity skips a rule without a valid `trigger`"),
        }
    }
    let own = env.home.join(".gemini");
    for dir in [own.clone(), own.join("config")] {
        list.file(dir.join("AGENTS.md"), Reach::EveryProject);
        list.file(dir.join("GEMINI.md"), Reach::EveryProject);
    }
    let rules = own.join("config/rules");
    list.rules(&rules, "md", Reach::EveryProject, by_trigger);
    for dir in &project.in_repository {
        for dir in [dir.clone(), dir.join(".agents")] {
            list.file(dir.join("AGENTS.md"), Reach::ThisProject);
            list.file(dir.join("GEMINI.md"), Reach::ThisProject);
        }
        let rules = dir.join(".agents/rules");
        list.rules(&rules, "md", Reach::ThisProject, by_trigger);
    }
}

fn fx(env: &Env, project: &Project, list: &mut List) {
    list.file(env.home.join(".fx/AGENTS.md"), Reach::EveryProject);
    let in_home = project.below_home.first().is_some_and(|d| {
        let home = env.home.canonicalize().unwrap_or(env.home.clone());
        d.starts_with(home)
    });
    // Elsewhere on the disk, fx reads the folder itself and no folder above it.
    let skip = if in_home {
        0
    } else {
        project.below_home.len().saturating_sub(1)
    };
    for dir in &project.below_home[skip..] {
        let path = dir.join("AGENTS.md");
        let inside = path.canonicalize().is_ok_and(|t| t.starts_with(dir));
        if list.file(path, Reach::ThisProject)
            && !inside
            && let Some(last) = list.0.last_mut()
        {
            last.off = Some(OffReason::Excluded {
                why: "fx skips a project file that links outside its own folder".into(),
            });
        }
    }
}
