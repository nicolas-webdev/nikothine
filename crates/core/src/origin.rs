//! Where a skill came from. Every answer is a record on this Mac: a lock file, a registry of plugins,
//! the manifest of the account or a clone. The formats come from the files of the real agents.

use std::collections::{BTreeMap, HashMap};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

use crate::env::Env;
use crate::model::{Origin, Owner};
use crate::repair::{self, Edit, Receipt, What};
use crate::store;

/// Where a plugin names its own repository.
const ABOUT: [&str; 6] = [
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
    ".antigravity-plugin/plugin.json",
    ".gemini-plugin/plugin.json",
    "plugin.json",
    "package.json",
];

pub struct Origins<'a> {
    env: &'a Env,
    home: PathBuf,
    files: HashMap<PathBuf, Json>,
    /// The Git settings of a folder, or `None` when it is no clone. Skills share their parents.
    clones: HashMap<PathBuf, Option<String>>,
    /// What nikothine itself installed, read when the first copy of your own turns up.
    installed: Option<Installed>,
}

impl<'a> Origins<'a> {
    pub fn new(env: &'a Env) -> Self {
        Origins {
            env,
            home: env.home.canonicalize().unwrap_or(env.home.clone()),
            files: HashMap::new(),
            clones: HashMap::new(),
            installed: None,
        }
    }

    fn file(&mut self, path: PathBuf) -> &Json {
        let env = self.env;
        self.files.entry(path).or_insert_with_key(|p| env.json(p))
    }

    /// `dir` is the resolved folder of the skill.
    pub fn of(&mut self, dir: &Path, owner: &Owner) -> Origin {
        match owner {
            Owner::SkillsCli => {
                let lock = self.file(self.env.home.join(".agents/.skill-lock.json"));
                let entry = &lock["skills"][name(dir)];
                let url = entry["sourceUrl"].as_str().or(entry["source"].as_str());
                Origin {
                    repo: url.and_then(repo),
                    ..Origin::default()
                }
            }
            Owner::Plugin(_) => self.plugin(dir),
            Owner::Account => {
                let root = self.home.join(".claude/skills/synced");
                let Some(account) = below(dir, &root, 1) else {
                    return Origin::default();
                };
                let manifest = self.file(account.join("manifest.json"));
                let mut skills = manifest["skills"].as_array().into_iter().flatten();
                let skill = skills.find(|s| s["name"] == name(dir));
                Origin {
                    maker: skill.and_then(|s| text(&s["source"])),
                    ..Origin::default()
                }
            }
            Owner::Unknown => {
                let repo = self.clone_of(dir);
                let installed_from = match repo {
                    Some(_) => None,
                    None => {
                        let (env, home) = (self.env, &self.home);
                        let known = self
                            .installed
                            .get_or_insert_with(|| Installed::read(env, home));
                        known.of(dir)
                    }
                };
                Origin {
                    repo,
                    installed_from,
                    ..Origin::default()
                }
            }
            Owner::Installer(_) | Owner::Agent(_) => Origin::default(),
        }
    }

    fn plugin(&mut self, dir: &Path) -> Origin {
        let mut out = Origin::default();
        let mut root = None;
        for agent in [".claude", ".codex"] {
            let cache = self.home.join(agent).join("plugins/cache");
            if let Some(version) = below(dir, &cache, 3) {
                out.marketplace = below(dir, &cache, 1).map(|m| name(&m));
                root = Some(version);
            }
        }
        let synced = self.home.join(".claude/plugins/synced");
        if let (Some(account), Some(plugin)) = (below(dir, &synced, 1), below(dir, &synced, 2)) {
            let folder = name(&plugin);
            // An update gets a new folder, such as `<id>~g2`.
            let id = folder.split('~').next().unwrap_or_default().to_string();
            let manifest = self.file(account.join("manifest.json"));
            let mut plugins = manifest["plugins"].as_array().into_iter().flatten();
            let found = plugins.find(|p| p["name"] == id.as_str());
            out.marketplace = found.and_then(|p| text(&p["marketplaceName"]));
            root = Some(plugin);
        }
        let grok = self.home.join(".grok/installed-plugins");
        if let Some(plugin) = below(dir, &grok, 1) {
            let registry = self.file(grok.join("registry.json"));
            let url = &registry["repos"][name(&plugin)]["kind"]["url"];
            out.repo = url.as_str().and_then(repo);
            root = Some(plugin);
        }
        if let Some(plugin) = below(dir, &self.home.join(".gemini/config/plugins"), 1) {
            root = Some(plugin);
        }
        let modules = dir.ancestors().find(|a| a.ends_with("node_modules"));
        if let Some(modules) = modules.filter(|m| m.starts_with(&self.home)) {
            let scoped = below(dir, modules, 1).is_some_and(|m| name(&m).starts_with('@'));
            if let Some(module) = below(dir, modules, if scoped { 2 } else { 1 }) {
                let key = module.strip_prefix(modules).unwrap_or(&module);
                let key = format!("node_modules/{}", key.display());
                let lock = self.file(modules.with_file_name("package-lock.json"));
                let from = lock["packages"][key]["resolved"].as_str();
                out.repo = from.filter(|url| url.starts_with("git")).and_then(repo);
                root = Some(module);
            }
        }
        if let (None, Some(root)) = (&out.repo, root) {
            out.repo = ABOUT.iter().find_map(|about| {
                let said = &self.file(root.join(about))["repository"];
                said.as_str().or(said["url"].as_str()).and_then(repo)
            });
            out.claimed = out.repo.is_some();
        }
        out
    }

    /// The repository of the nearest clone around a folder. The home folder itself does not count.
    fn clone_of(&mut self, dir: &Path) -> Option<String> {
        let Origins { home, clones, .. } = self;
        let inside = |a: &&Path| *a != home.as_path() && a.starts_with(&*home);
        let config = dir.ancestors().take_while(inside).find_map(|a| {
            let read = || std::fs::read_to_string(a.join(".git/config")).ok();
            clones.entry(a.into()).or_insert_with(read).clone()
        })?;
        let (_, origin) = config.split_once("[remote \"origin\"]")?;
        let mut lines = origin.lines().skip(1).map(str::trim);
        let url = lines
            .by_ref()
            .take_while(|l| !l.starts_with('['))
            .find_map(|l| l.strip_prefix("url")?.trim_start().strip_prefix('='))?;
        repo(url.trim())
    }
}

const SOURCES: &str = "skill-sources.json";

/// One change of nikothine that put a skill from GitHub in a folder. The record holds only while
/// that change is not undone.
#[derive(Clone, Serialize, Deserialize)]
struct Source {
    change: String,
    repo: String,
}

/// By the folder's path from the home folder.
type Sources = BTreeMap<PathBuf, Vec<Source>>;

fn sources(env: &Env) -> anyhow::Result<Sources> {
    Ok(store::read(env, SOURCES)?.unwrap_or_default())
}

fn resolved(env: &Env, path: &Path) -> PathBuf {
    let path = path.canonicalize().unwrap_or(path.to_path_buf());
    let home = env.home.canonicalize().unwrap_or(env.home.clone());
    let inside = path.strip_prefix(&home).or(path.strip_prefix(&env.home));
    inside.map_or(path.clone(), Path::to_path_buf)
}

/// The repository of each folder, as far as the changes that still stand tell.
fn standing(env: &Env, all: &Sources) -> HashMap<PathBuf, String> {
    let mut out = HashMap::new();
    if all.is_empty() {
        return out;
    }
    let history = repair::history(env).unwrap_or_default();
    let mut decided = std::collections::HashSet::new();
    for receipt in history.iter().filter(|r| !r.undone) {
        for file in &receipt.files {
            let inside = file.path.strip_prefix(&env.home).ok();
            let at = match inside {
                Some(at) => at.to_path_buf(),
                None => resolved(env, &file.path),
            };
            let Some(records) = all.get(&at) else {
                continue;
            };
            if decided.contains(&at) {
                continue;
            }
            if let Some(record) = records.iter().find(|r| r.change == receipt.id) {
                out.insert(at.clone(), record.repo.clone());
                decided.insert(at);
            } else if file.created() {
                // Something else was put there later.
                decided.insert(at);
            }
        }
    }
    out
}

/// Remembers where the skills in `folders` came from. `None` forgets an earlier source.
pub(crate) fn record(
    env: &Env,
    receipt: &Receipt,
    folders: &[(PathBuf, Option<String>)],
) -> anyhow::Result<()> {
    let known = sources(env)?;
    let wanted: Vec<_> = folders
        .iter()
        .map(|(path, repo)| (resolved(env, path), repo))
        .filter(|(at, repo)| repo.is_some() || known.contains_key(at))
        .collect();
    if wanted.is_empty() {
        return Ok(());
    }
    let _lock = store::lock(env)?;
    let mut all = sources(env)?;
    for (at, repo) in wanted {
        all.entry(at).or_default().push(Source {
            change: receipt.id.clone(),
            repo: repo.clone().unwrap_or_default(),
        });
    }
    store::write(env, SOURCES, &all)
}

/// A copy or a moved folder keeps the source of the folder it came from.
pub(crate) fn carry(env: &Env, receipt: &Receipt, edits: &[Edit]) {
    let moves: Vec<(&Path, &Path)> = edits
        .iter()
        .filter_map(|e| match &e.what {
            What::NewFolder { from, .. } | What::SwapForCopy { from } if from.is_absolute() => {
                Some((from.as_path(), e.path.as_path()))
            }
            What::MoveFolder { to } => Some((e.path.as_path(), to.as_path())),
            _ => None,
        })
        .collect();
    if moves.is_empty() {
        return;
    }
    let Ok(all) = sources(env) else { return };
    if all.is_empty() {
        return;
    }
    let now = standing(env, &all);
    let folders: Vec<_> = moves
        .into_iter()
        .map(|(from, to)| {
            let repo = now.get(&resolved(env, from)).filter(|r| !r.is_empty());
            (to.to_path_buf(), repo.cloned())
        })
        .collect();
    let _ = record(env, receipt, &folders);
}

struct Installed {
    home: PathBuf,
    folders: HashMap<PathBuf, String>,
    /// Skills from GitHub in the Library, for copies installed before sources were recorded.
    kept: HashMap<String, (String, crate::cloud::library::Edition)>,
}

impl Installed {
    fn read(env: &Env, home: &Path) -> Self {
        let all = sources(env).unwrap_or_default();
        Installed {
            home: home.to_path_buf(),
            folders: standing(env, &all),
            kept: crate::cloud::library::upstream_skills(env),
        }
    }

    fn of(&self, dir: &Path) -> Option<String> {
        let at = dir.strip_prefix(&self.home).unwrap_or(dir);
        if let Some(repo) = self.folders.get(at) {
            return (!repo.is_empty()).then(|| repo.clone());
        }
        let (repo, edition) = self.kept.get(&name(dir))?;
        crate::cloud::library::holds(dir, edition).then(|| repo.clone())
    }
}

fn name(path: &Path) -> String {
    let name = path.file_name().unwrap_or(OsStr::new(""));
    name.to_string_lossy().into_owned()
}

fn text(value: &Json) -> Option<String> {
    value.as_str().map(String::from)
}

/// The folder `levels` below `root` on the way to `dir`.
fn below(dir: &Path, root: &Path, levels: usize) -> Option<PathBuf> {
    let rest: Vec<_> = dir.strip_prefix(root).ok()?.components().collect();
    let way = rest.get(..levels)?;
    Some(way.iter().fold(root.to_path_buf(), |path, c| path.join(c)))
}

/// `owner/name` on GitHub, and `host/path` elsewhere. A password in the address is left out.
fn repo(url: &str) -> Option<String> {
    let url = url.split(['#', '?']).next()?;
    let url = url.strip_prefix("git+").unwrap_or(url);
    let url = match url.strip_prefix("github:") {
        Some(short) => format!("github.com/{short}"),
        None => match url.split_once("://") {
            Some(("file", _)) => return None,
            Some((_, rest)) => rest.to_string(),
            None if url.contains('@') => url.replacen(':', "/", 1),
            None if url.starts_with(['/', '.', '~']) => return None,
            None => format!("github.com/{url}"),
        },
    };
    let (host, path) = url.split_once('/')?;
    let host = host.rsplit('@').next()?;
    let path = path.trim_end_matches('/');
    let mut parts = path.split('/').filter(|p| !p.is_empty());
    if host != "github.com" {
        return Some(format!("{host}/{}", path.trim_end_matches(".git")));
    }
    let (owner, name) = (parts.next()?, parts.next()?);
    Some(format!("{owner}/{}", name.trim_end_matches(".git")))
}

#[cfg(test)]
mod tests {
    use super::repo;

    #[test]
    fn an_address_becomes_a_short_name_without_its_password() {
        for (url, short) in [
            ("https://github.com/a/b.git", Some("a/b")),
            ("https://github.com/a/b/tree/main/plugins/c", Some("a/b")),
            ("git+ssh://git@github.com/a/b.git#0f3", Some("a/b")),
            ("git@github.com:a/b.git", Some("a/b")),
            ("https://me:secret@github.com/a/b", Some("a/b")),
            (
                "https://me:secret@git.example.com/a/b.git",
                Some("git.example.com/a/b"),
            ),
            ("github:a/b", Some("a/b")),
            ("a/b", Some("a/b")),
            ("/Users/me/b", None),
            ("file:///Users/me/b", None),
            ("b", None),
        ] {
            assert_eq!(repo(url).as_deref(), short, "{url}");
        }
    }
}
