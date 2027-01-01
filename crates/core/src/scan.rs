use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::Value as Json;

use crate::agents::{self, Candidate, Collision, Profile, Source};
use crate::ask::can_answer;
use crate::env::Env;
use crate::hash::sha256_hex;
use crate::manifest;
use crate::mcp;
use crate::model::*;
use crate::origin::Origins;
use crate::rules;

/// Reads the skill folders of every agent on this Mac. The only processes it starts are
/// `<agent> --version`.
pub fn scan(env: &Env) -> Scan {
    let profiles: Vec<(AgentId, Profile)> = AgentId::ALL
        .into_iter()
        .filter_map(|id| Some((id, agents::profile(id, env)?)))
        .collect();
    let ids: Vec<AgentId> = profiles.iter().map(|(id, _)| *id).collect();

    std::thread::scope(|threads| {
        let versions: Vec<_> = ids
            .iter()
            .map(|id| {
                let binary = env.find_binary(id.command());
                threads.spawn(move || {
                    let version = binary.as_deref().and_then(|b| version_of(env, b));
                    (binary, version)
                })
            })
            .collect();

        let mut library = Library::new(env);
        library.read_ahead(profiles.iter().flat_map(|(_, p)| &p.sources));
        let mut judged: Vec<(AgentId, Vec<Judged>)> = profiles
            .iter()
            .map(|(id, profile)| (*id, judge_all(*id, profile, &mut library)))
            .collect();
        let known = judged.iter().flat_map(|(_, all)| all);
        let known: BTreeSet<String> = known.map(|j| j.name.clone()).collect();
        let entries: Vec<(AgentId, Vec<mcp::Entry>)> = profiles
            .iter()
            .map(|(id, profile)| (*id, mcp::entries(*id, env, &roots(profile))))
            .collect();
        for ((id, all), (_, entries)) in judged.iter_mut().zip(&entries) {
            let servers = entries
                .iter()
                .filter(|e| e.on != Some(false))
                .map(|e| mcp::normal(&e.name))
                .collect();
            find_problems(env, *id, servers, all, &known, &library);
        }

        let mut skills: BTreeMap<String, BTreeMap<AgentId, Vec<Entry>>> = BTreeMap::new();
        for (id, all) in &mut judged {
            for judged in all.drain(..) {
                let cells = skills.entry(judged.name).or_default();
                cells.entry(*id).or_default().push(judged.entry);
            }
        }
        let skills = skills
            .into_iter()
            .map(|(name, mut cells)| Skill {
                name,
                cells: ids
                    .iter()
                    .map(|id| cell(env, *id, cells.remove(id).unwrap_or_default()))
                    .collect(),
            })
            .collect();

        let agents = profiles
            .iter()
            .zip(versions)
            .map(|((id, profile), version)| {
                let (binary, version) = version.join().unwrap_or_default();
                let answers = binary.is_some() && can_answer(*id);
                Agent {
                    id: *id,
                    name: id.name(),
                    binary,
                    version,
                    roots: roots(profile),
                    note: agents::note(*id),
                    answers,
                }
            })
            .collect();
        let usable: Vec<AgentId> = ids
            .iter()
            .copied()
            .filter(|id| env.find_binary(id.command()).is_some())
            .collect();
        let unsupported = agents::UNSUPPORTED
            .iter()
            .map(|(name, folder)| Unsupported {
                name,
                path: env.home.join(folder),
            })
            .filter(|u| u.path.is_dir())
            .collect();
        let mut copies: Vec<SkillCopy> = library.copies.into_values().collect();
        copies.sort_by(|a, b| a.id.cmp(&b.id));
        let mut problems = env.take_problems();
        problems.sort_by(|a, b| a.path.cmp(&b.path));
        problems.dedup_by(|a, b| a.path == b.path);
        Scan {
            agents,
            unsupported,
            skills,
            copies,
            servers: mcp::servers(&entries, &usable, env.over_ssh),
            problems,
            clients: coding_apps(env),
            moved: Some(env.moved.clone()).filter(|m| !m.is_empty()),
        }
    })
}

/// Check only app metadata and directory presence. Do not run clients, read
/// their settings, or infer which of their providers the user has enabled.
fn coding_apps(env: &Env) -> Option<Vec<Client>> {
    let mut found = Vec::new();
    for id in [CodingApp::T3Code, CodingApp::Orca] {
        let folders: &[&str] = match id {
            CodingApp::T3Code => &[".t3/userdata"],
            CodingApp::Orca => &["Library/Application Support/Orca", ".config/Orca"],
        };
        #[cfg(target_os = "macos")]
        let installed = app_installed(env, id);
        #[cfg(not(target_os = "macos"))]
        let installed = false;
        if installed || folders.iter().any(|folder| env.home.join(folder).is_dir()) {
            found.push(Client { id, installed });
        }
    }
    (!found.is_empty()).then_some(found)
}

#[cfg(target_os = "macos")]
fn app_installed(env: &Env, id: CodingApp) -> bool {
    // Several unrelated apps use the name Orca. Match the exact identifier
    // in either XML or binary Info.plist without launching the app.
    #[derive(serde::Deserialize)]
    struct Bundle {
        #[serde(rename = "CFBundleIdentifier")]
        id: String,
    }
    let names: &[&str] = match id {
        CodingApp::T3Code => &["T3 Code.app", "T3 Code (Beta).app"],
        CodingApp::Orca => &["Orca.app"],
    };
    let mut roots = vec![env.home.join("Applications")];
    // A disposable HOME must not inherit applications from the developer's Mac.
    if env.home.parent() == Some(Path::new("/Users")) {
        roots.push("/Applications".into());
    }
    roots.iter().any(|root| {
        names.iter().any(|name| {
            let path = root.join(name).join("Contents/Info.plist");
            path.metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 256 * 1024)
                && plist::from_file::<_, Bundle>(path)
                    .is_ok_and(|bundle| bundle.id == id.bundle_id())
        })
    })
}

/// A command that hangs or needs `node` from another folder must not hold up the scan.
fn version_of(env: &Env, binary: &Path) -> Option<String> {
    version_within(env, binary, std::time::Duration::from_secs(15))
}

fn version_within(env: &Env, binary: &Path, limit: std::time::Duration) -> Option<String> {
    use std::os::unix::process::CommandExt;
    let mut command = Command::new(binary);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .process_group(0);
    if let Some(path) = env.search_path() {
        command.env("PATH", path);
    }
    let child = command.spawn().ok()?;
    let stop = std::sync::atomic::AtomicBool::new(false);
    let text = crate::process::finish(child, "the agent", limit, &stop)
        .ok()?
        .out;
    let version = text
        .split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| w.starts_with(|c: char| c.is_ascii_digit()) && w.contains('.'))?;
    Some(version.to_string())
}

/// The best entry decides the colour, because that is the one the agent uses.
fn cell(env: &Env, agent: AgentId, entries: Vec<Entry>) -> Cell {
    let rank = |c: &Colour| match c {
        Colour::Green => 0,
        Colour::Amber => 1,
        Colour::Red => 2,
        Colour::Gray => 3,
    };
    let colour = entries.iter().map(Entry::colour).min_by_key(rank);
    Cell {
        agent,
        colour: colour.unwrap_or(Colour::Gray),
        switch: agents::switch(env, agent, &entries),
        entries,
    }
}

fn roots(profile: &Profile) -> Vec<Root> {
    let sources = profile.sources.iter().filter(|s| s.path.is_dir());
    let root = |s: &Source| Root {
        path: s.path.clone(),
        scope: s.scope.clone(),
    };
    sources.map(root).collect()
}

fn find_problems(
    env: &Env,
    agent: AgentId,
    servers: BTreeSet<String>,
    all: &mut [Judged],
    known: &BTreeSet<String>,
    library: &Library,
) {
    let loaded: BTreeSet<String> = all
        .iter()
        .filter(|j| j.entry.is_loaded())
        .map(|j| j.name.clone())
        .collect();
    let context = rules::Context {
        env,
        agent,
        servers,
        loaded: loaded.iter().map(String::as_str).collect(),
        known,
    };
    for judged in all.iter_mut().filter(|j| j.entry.is_loaded()) {
        let Some(id) = &judged.entry.copy else {
            continue;
        };
        let described = library.copies[id].manifest.description.is_some();
        let findings = rules::check(&context, &judged.entry, &library.facts[id], described);
        judged.entry.findings = findings;
    }
}

/// A skill in one agent, and what it competes on.
struct Judged {
    name: String,
    key: Option<String>,
    entry: Entry,
}

/// Every skill in this agent's folders, after names are compared.
fn judge_all(agent: AgentId, profile: &Profile, library: &mut Library) -> Vec<Judged> {
    let mut out = Vec::new();
    for source in &profile.sources {
        let mut found = Vec::new();
        let walk = Walk {
            agent,
            source,
            searches_inside_skills: profile.searches_inside_skills,
        };
        walk.folder(&source.path, 0, false, library, &mut found);
        out.extend(
            found
                .into_iter()
                .map(|hit| judge(profile, source, hit, library)),
        );
    }
    settle_names(profile.collision, &mut out);
    out
}

fn judge(profile: &Profile, source: &Source, hit: Hit, library: &Library) -> Judged {
    let folder = file_name(&hit.path);
    let call = |name: &str| match &source.scope {
        Scope::Plugin(plugin) => format!("{plugin}{}{name}", profile.plugin_separator),
        _ => name.to_string(),
    };
    let entry = |name: &str, copy: Option<&SkillCopy>, load: Load, automatic: bool| Entry {
        call_name: call(name),
        path: hit.path.clone(),
        copy: copy.map(|c| c.id.clone()),
        scope: source.scope.clone(),
        automatic: automatic && load == Load::Loaded,
        load,
        findings: Vec::new(),
        locked: copy.and_then(|c| locked(c, &source.scope, &hit.path)),
    };
    let (id, hidden) = match &hit.state {
        HitState::Broken(target) => {
            let target = target.clone();
            let load = Load::Off(OffReason::BrokenLink { target });
            let entry = entry(&folder, None, load, false);
            return Judged {
                name: folder,
                key: None,
                entry,
            };
        }
        HitState::Hidden(id) => (id, true),
        HitState::Visible(id) => (id, false),
    };
    let copy = &library.copies[id];
    let name = match &copy.manifest.name {
        Some(name) if !profile.named_by_folder => name.clone(),
        _ => folder,
    };
    let candidate = Candidate {
        name: &name,
        call_name: &call(&name),
        path: &hit.path,
        scope: &source.scope,
        copy: id,
        manifest: &copy.manifest,
    };
    let off = if hidden {
        Some(OffReason::HiddenFolder)
    } else {
        (profile.off)(&candidate)
    };
    let key = (profile.same_skill)(&candidate);
    let automatic = (profile.automatic)(&candidate);
    let load = off.map_or(Load::Loaded, Load::Off);
    let entry = entry(&name, Some(copy), load, automatic);
    Judged { name, key, entry }
}

/// The owner decides, because one agent's plugin or account folder can be another's user folder. A
/// link to a skill of someone else can go, unless an installer made it.
fn locked(copy: &SkillCopy, scope: &Scope, path: &Path) -> Option<String> {
    if let Owner::Installer(name) = &copy.owner {
        return Some(format!("{name} would put it back"));
    }
    if *scope == Scope::User && path.is_symlink() {
        return None;
    }
    match (&copy.owner, scope) {
        (Owner::Plugin(name), _) | (_, Scope::Plugin(name)) => {
            Some(format!("It is part of the plugin {name}"))
        }
        (Owner::Agent(agent), _) => Some(format!("It comes with {}", agent.name())),
        (_, Scope::Bundled) => Some("It comes with the agent".into()),
        (Owner::Account, _) | (_, Scope::Account) => {
            Some("It comes from your claude.ai account".into())
        }
        (Owner::SkillsCli, _) => {
            let name = file_name(path);
            Some(format!("Remove it with `npx skills remove {name} -g`"))
        }
        _ => None,
    }
}

/// Turns off the losers among skills with the same key.
fn settle_names(rule: Collision, all: &mut [Judged]) {
    let mut winners: HashMap<String, usize> = HashMap::new();
    for i in 0..all.len() {
        let Some(key) = all[i].key.clone().filter(|_| all[i].entry.is_loaded()) else {
            continue;
        };
        let Some(&earlier) = winners.get(&key) else {
            winners.insert(key, i);
            continue;
        };
        let (winner, loser) = match rule {
            Collision::FirstWins => (earlier, i),
            Collision::LastWins => (i, earlier),
        };
        winners.insert(key, winner);
        let by = all[winner].entry.path.clone();
        let loser = &mut all[loser].entry;
        loser.load = Load::Off(OffReason::Shadowed { by });
        loser.automatic = false;
    }
}

struct Hit {
    path: PathBuf,
    state: HitState,
}

/// Holds the resolved folder, or for a broken link the place it points to.
enum HitState {
    Visible(PathBuf),
    Hidden(PathBuf),
    Broken(PathBuf),
}

struct Walk<'a> {
    agent: AgentId,
    source: &'a Source,
    searches_inside_skills: bool,
}

impl Walk<'_> {
    fn folder(
        &self,
        dir: &Path,
        depth: usize,
        hidden: bool,
        library: &mut Library,
        out: &mut Vec<Hit>,
    ) {
        for child in library.children(dir) {
            let name = file_name(&child.path);
            if depth == 0 && self.source.skip.contains(&name.as_str()) || name == "node_modules" {
                continue;
            }
            if child.link && !self.source.follows_links {
                continue;
            }
            let hidden = hidden || name.starts_with('.') && !self.source.enters_hidden;
            if child.broken {
                let target = std::fs::read_link(&child.path).unwrap_or_default();
                out.push(Hit {
                    path: child.path,
                    state: HitState::Broken(target),
                });
                continue;
            }
            let copy = library.load(&child.path, self.agent, &self.source.scope);
            let descend = copy.is_none() || self.searches_inside_skills;
            if let Some(id) = copy {
                out.push(Hit {
                    path: child.path.clone(),
                    state: if hidden {
                        HitState::Hidden(id)
                    } else {
                        HitState::Visible(id)
                    },
                });
            }
            // Hidden folders are searched a little deeper, to say why their skills are off.
            let limit = self.source.depth + usize::from(hidden) * 2;
            if descend && depth + 1 < limit {
                self.folder(&child.path, depth + 1, hidden, library, out);
            }
        }
    }
}

#[derive(Clone)]
struct Child {
    path: PathBuf,
    link: bool,
    broken: bool,
}

/// Remembers what was read, because several agents read the same folders.
struct Library<'a> {
    skills_cli: Json,
    /// `~/.agents/skills`, resolved once. Every copy is compared with it.
    store: PathBuf,
    synced: PathBuf,
    installer: crate::installer::Managed,
    origins: Origins<'a>,
    copies: HashMap<PathBuf, SkillCopy>,
    facts: HashMap<PathBuf, rules::Facts>,
    /// From the path an agent sees to the resolved folder, or `None` without a `SKILL.md`.
    seen: HashMap<PathBuf, Option<PathBuf>>,
    folders: HashMap<PathBuf, Vec<Child>>,
    /// Skills read by several threads before the agents are compared, by their resolved folder.
    ahead: HashMap<PathBuf, Text>,
    resolved: HashMap<PathBuf, PathBuf>,
}

/// What one `SKILL.md` says, before anything is known about its owner.
struct Text {
    manifest: Manifest,
    facts: rules::Facts,
    hash: String,
}

/// `None` when the folder holds no `SKILL.md`.
fn read_text(dir: &Path) -> Option<Text> {
    let file = dir.join("SKILL.md");
    let bytes = match std::fs::read(&file) {
        Ok(bytes) => Ok(bytes),
        Err(_) if !file.exists() => return None,
        Err(e) => Err(e.to_string()),
    };
    let text = bytes
        .as_deref()
        .map(String::from_utf8_lossy)
        .unwrap_or_default();
    let manifest = match &bytes {
        Ok(_) => manifest::parse(&text),
        Err(error) => Manifest {
            error: Some(error.clone()),
            ..Manifest::default()
        },
    };
    Some(Text {
        facts: rules::read(&text, &manifest),
        hash: sha256_hex(bytes.as_deref().unwrap_or_default()),
        manifest,
    })
}

/// Gives each item to one of a few threads. The answers come back in the order of the items.
pub(crate) fn in_parallel<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let cores = std::thread::available_parallelism().map_or(4, usize::from);
    on_threads(cores.min(8).min(items.len().div_ceil(16)), items, work)
}

/// For work that waits, such as for GitHub.
pub(crate) fn at_once<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    on_threads(items.len().min(8), items, work)
}

fn on_threads<T: Sync, R: Send>(
    threads: usize,
    items: &[T],
    work: impl Fn(&T) -> R + Sync,
) -> Vec<R> {
    if threads < 2 {
        return items.iter().map(work).collect();
    }
    let next = AtomicUsize::new(0);
    let mut found: Vec<(usize, R)> = std::thread::scope(|scope| {
        let run = || {
            let mut own = Vec::new();
            loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(i) else { break own };
                own.push((i, work(item)));
            }
        };
        let all: Vec<_> = (0..threads).map(|_| scope.spawn(run)).collect();
        all.into_iter()
            .flat_map(|t| t.join().expect("reading a skill does not panic"))
            .collect()
    });
    found.sort_unstable_by_key(|(i, _)| *i);
    found.into_iter().map(|(_, r)| r).collect()
}

impl<'a> Library<'a> {
    fn new(env: &'a Env) -> Self {
        let store = env.home.join(".agents/skills");
        Library {
            store: store.canonicalize().unwrap_or(store),
            synced: env.home.join(".claude/skills/synced"),
            installer: crate::installer::Managed::new(env),
            skills_cli: env.json(&env.home.join(".agents/.skill-lock.json")),
            origins: Origins::new(env),
            copies: HashMap::new(),
            facts: HashMap::new(),
            seen: HashMap::new(),
            folders: HashMap::new(),
            ahead: HashMap::new(),
            resolved: HashMap::new(),
        }
    }

    /// Reading is most of the time of a scan, and the order of the files does not matter for it.
    /// Deeper folders are rare and are read when the walk reaches them.
    fn read_ahead<'s>(&mut self, sources: impl Iterator<Item = &'s Source>) {
        let roots: BTreeSet<&Path> = sources.map(|s| s.path.as_path()).collect();
        let children = roots.into_iter().flat_map(|root| self.children(root));
        let paths: Vec<PathBuf> = children.filter(|c| !c.broken).map(|c| c.path).collect();
        let resolved = in_parallel(&paths, |path| path.canonicalize().ok());
        for (path, id) in paths.into_iter().zip(resolved) {
            if let Some(id) = id {
                self.resolved.insert(path, id);
            }
        }
        // Two agents often have a link to one folder.
        let ids: BTreeSet<&PathBuf> = self.resolved.values().collect();
        let ids: Vec<PathBuf> = ids.into_iter().cloned().collect();
        let texts = in_parallel(&ids, |id| read_text(id));
        let found = ids.into_iter().zip(texts);
        self.ahead = found.filter_map(|(id, text)| Some((id, text?))).collect();
    }

    /// Folders and links in `dir`, sorted by name.
    fn children(&mut self, dir: &Path) -> Vec<Child> {
        if let Some(children) = self.folders.get(dir) {
            return children.clone();
        }
        let mut children: Vec<Child> = std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let kind = e.file_type().ok()?;
                let path = e.path();
                let target = kind.is_symlink().then(|| std::fs::metadata(&path));
                match target {
                    None if kind.is_dir() => Some((false, false)),
                    None => None,
                    Some(Ok(m)) if m.is_dir() => Some((true, false)),
                    Some(Ok(_)) => None,
                    Some(Err(_)) => Some((true, true)),
                }
                .map(|(link, broken)| Child { path, link, broken })
            })
            .collect();
        children.sort_by(|a, b| a.path.cmp(&b.path));
        self.folders.insert(dir.into(), children.clone());
        children
    }

    fn load(&mut self, path: &Path, agent: AgentId, scope: &Scope) -> Option<PathBuf> {
        if let Some(known) = self.seen.get(path) {
            return known.clone();
        }
        let id = self.read(path, agent, scope);
        self.seen.insert(path.into(), id.clone());
        id
    }

    fn read(&mut self, path: &Path, agent: AgentId, scope: &Scope) -> Option<PathBuf> {
        let id = match self.resolved.get(path) {
            Some(id) => id.clone(),
            None => path.canonicalize().ok()?,
        };
        if !self.copies.contains_key(&id) {
            let text = match self.ahead.remove(&id) {
                Some(text) => text,
                None => read_text(&id)?,
            };
            self.facts.insert(id.clone(), text.facts);
            let owner = self.owner(&id, agent, scope);
            let copy = SkillCopy {
                hash: text.hash,
                manifest: text.manifest,
                origin: self.origins.of(&id, &owner),
                owner,
                id: id.clone(),
            };
            self.copies.insert(id.clone(), copy);
        }
        Some(id)
    }

    fn owner(&self, dir: &Path, agent: AgentId, scope: &Scope) -> Owner {
        let in_store = dir.parent() == Some(&self.store);
        // Plugins and bundled skills keep their own owner, wherever they are stored.
        if *scope == Scope::User
            && !dir.starts_with(&self.synced)
            && let Some(name) = self.installer.skill_owner(dir)
        {
            return Owner::Installer(name.into());
        }
        match scope {
            _ if in_store && !self.skills_cli["skills"][file_name(dir)].is_null() => {
                Owner::SkillsCli
            }
            // Grok reads this folder as well, and does not know that it is the account's.
            _ if dir.starts_with(&self.synced) => Owner::Account,
            Scope::Plugin(name) => Owner::Plugin(name.clone()),
            Scope::Bundled => Owner::Agent(agent),
            Scope::Account => Owner::Account,
            Scope::User => Owner::Unknown,
        }
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn versions_find_their_helpers_and_cannot_hang() {
        let dir = tempfile::tempdir().unwrap();
        let make = |name: &str, body: &str| {
            let path = dir.path().join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        make("fixture-node", "echo tool v1.2.3");
        let env = Env::new(dir.path(), vec![dir.path().into()]);
        let limit = std::time::Duration::from_secs(5);
        let good = make("good", "exec fixture-node");
        assert_eq!(version_within(&env, &good, limit).as_deref(), Some("1.2.3"));
        let stuck = make("stuck", "exec sleep 30");
        let start = std::time::Instant::now();
        assert_eq!(
            version_within(&env, &stuck, std::time::Duration::from_millis(100)),
            None
        );
        assert!(start.elapsed().as_secs() < 10);
    }
}
