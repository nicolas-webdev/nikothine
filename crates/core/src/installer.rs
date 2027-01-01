//! Files that another tool manages, so that nikothine leaves them alone.
//!
//! Files in the stores of Nix, Guix and Homebrew are recognized by where they really are.
//! Anything else is opt-in through `managed.json` in nikothine's data folder. Ordinary dotfile
//! setups, such as links made by GNU Stow or copies made by chezmoi, stay editable.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Deserialize;

use crate::{Env, store};

const FILE: &str = "managed.json";
const TOOL: &str = "the installer";

/// Folders that only a package manager writes to.
const STORES: &[(&str, &str)] = &[
    ("/nix/store", "Nix"),
    ("/gnu/store", "Guix"),
    ("/opt/homebrew/Cellar", "Homebrew"),
    ("/opt/homebrew/Caskroom", "Homebrew"),
    ("/usr/local/Cellar", "Homebrew"),
    ("/usr/local/Caskroom", "Homebrew"),
    ("/home/linuxbrew/.linuxbrew/Cellar", "Homebrew"),
];

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    /// Files and folders. Absolute, starting with `~/`, or relative to the home folder.
    paths: Vec<String>,
    /// Names of skills, wherever they are and even before they are installed.
    skills: Vec<String>,
    /// A file that the other tool leaves in each skill folder it installs.
    marker: Option<String>,
}

impl Config {
    fn parse(text: &str) -> Result<Self, String> {
        let config: Config = serde_json::from_str(text).map_err(|e| match e.classify() {
            serde_json::error::Category::Data => format!(
                "unknown field or wrong value at line {} column {}. It takes `paths`, `skills` and `marker`",
                e.line(),
                e.column()
            ),
            _ => format!("invalid JSON at line {} column {}", e.line(), e.column()),
        })?;
        if config.paths.iter().any(|p| !usable(p)) {
            return Err("each path must name a file or folder, without `..`".into());
        }
        if config
            .skills
            .iter()
            .chain(&config.marker)
            .any(|n| !plain(n))
        {
            return Err("`skills` and `marker` take plain names, not paths".into());
        }
        if config
            .marker
            .as_ref()
            .is_some_and(|m| m.eq_ignore_ascii_case("SKILL.md"))
        {
            return Err("`marker` cannot be SKILL.md".into());
        }
        Ok(config)
    }

    /// `None` when the file exists but cannot be used.
    fn load(env: &Env) -> Option<Self> {
        match fs::read_to_string(store::folder(env).join(FILE)) {
            Ok(text) if text.trim().is_empty() => Some(Config::default()),
            Ok(text) => Config::parse(&text).ok(),
            Err(e) => (e.kind() == std::io::ErrorKind::NotFound).then(Config::default),
        }
    }
}

fn usable(path: &str) -> bool {
    let path = Path::new(path.strip_prefix("~/").unwrap_or(path));
    path != Path::new("~")
        && path.components().any(|c| matches!(c, Component::Normal(_)))
        && !path.components().any(|c| c == Component::ParentDir)
}

fn plain(name: &str) -> bool {
    !name.trim().is_empty() && !name.contains('/') && name != "." && name != ".."
}

/// The path with every link resolved that exists so far.
fn resolved(path: &Path) -> PathBuf {
    for above in path.ancestors() {
        if let Ok(real) = above.canonicalize() {
            let rest = path.strip_prefix(above).unwrap_or(Path::new(""));
            return if rest.as_os_str().is_empty() {
                real
            } else {
                real.join(rest)
            };
        }
    }
    path.to_path_buf()
}

fn store_of(path: &Path) -> Option<&'static str> {
    STORES
        .iter()
        .find(|(dir, _)| path.starts_with(dir))
        .map(|(_, name)| *name)
}

/// What other tools manage on this machine. Read once and asked about many files.
pub struct Managed {
    /// As written and as resolved.
    paths: Vec<PathBuf>,
    skills: BTreeSet<String>,
    marker: Option<String>,
    broken: bool,
}

impl Managed {
    /// Reports a broken file as a problem of the scan.
    pub fn new(env: &Env) -> Self {
        let config = env.read(&store::folder(env).join(FILE), Config::parse);
        Self::from(env, Some(config.unwrap_or_default()))
    }

    pub fn load(env: &Env) -> Self {
        Self::from(env, Config::load(env))
    }

    fn from(env: &Env, config: Option<Config>) -> Self {
        let broken = config.is_none();
        let config = config.unwrap_or_default();
        let mut paths = Vec::new();
        for path in &config.paths {
            let path: PathBuf = env.expand(path).components().collect();
            // The place of a listed link, and where it leads.
            for form in [crate::repair::place(&path), resolved(&path), path] {
                if !paths.contains(&form) {
                    paths.push(form);
                }
            }
        }
        Managed {
            paths,
            skills: config.skills.iter().map(|s| s.to_lowercase()).collect(),
            marker: config.marker,
            broken,
        }
    }

    fn listed(&self, path: &Path) -> bool {
        self.paths.iter().any(|dir| {
            path.starts_with(dir)
                || (cfg!(target_os = "macos")
                    && Path::new(&path.to_string_lossy().to_lowercase())
                        .starts_with(dir.to_string_lossy().to_lowercase()))
        })
    }

    /// Who manages this file or folder.
    pub fn owner(&self, path: &Path) -> Option<&'static str> {
        if self.listed(path) {
            return Some(TOOL);
        }
        store_of(path)
    }

    /// Who manages this skill folder.
    pub fn skill_owner(&self, dir: &Path) -> Option<&'static str> {
        let named = dir
            .file_name()
            .is_some_and(|n| self.skills.contains(&n.to_string_lossy().to_lowercase()));
        let marked = self.marker.as_ref().is_some_and(|m| dir.join(m).is_file());
        if named || marked {
            return Some(TOOL);
        }
        self.owner(dir)
    }

    /// Whether the name is taken. Every name is while the list cannot be read.
    pub fn reserves(&self, name: &str) -> bool {
        self.broken || self.skills.contains(&name.to_lowercase())
    }

    /// Whether sync must leave this instruction file alone.
    pub fn instruction(&self, env: &Env, name: &str) -> bool {
        let path = env.home.join(name);
        self.broken || self.owner(&path).is_some() || self.owner(&resolved(&path)).is_some()
    }

    pub fn marker(&self) -> Option<&str> {
        self.marker.as_deref()
    }
}

/// Refuses an edit to what another tool manages, and every edit while the list cannot be read.
pub fn check(env: &Env, path: &Path) -> anyhow::Result<()> {
    let managed = Managed::load(env);
    anyhow::ensure!(
        !managed.broken,
        "{} cannot be read, so nikothine changes nothing until it is fixed",
        env.short(&store::folder(env).join(FILE))
    );
    let owner = managed.owner(path).or_else(|| {
        // A link at the path itself may still be removed.
        let real = resolved(path.parent()?).join(path.file_name()?);
        (real != path).then(|| managed.owner(&real)).flatten()
    });
    match owner {
        Some(owner) => anyhow::bail!(
            "{} belongs to {owner}. Edit its source instead",
            path.display()
        ),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home(config: Option<&str>) -> (tempfile::TempDir, Env) {
        let dir = tempfile::tempdir().unwrap();
        let env = Env::new(dir.path(), Vec::new());
        if let Some(config) = config {
            fs::create_dir_all(store::folder(&env)).unwrap();
            fs::write(store::folder(&env).join(FILE), config).unwrap();
        }
        (dir, env)
    }

    #[test]
    fn ordinary_dotfiles_stay_editable() {
        let (_dir, env) = home(None);
        let dotfiles = env.home.join("dotfiles/codex");
        fs::create_dir_all(&dotfiles).unwrap();
        fs::write(dotfiles.join("AGENTS.md"), "mine").unwrap();
        std::os::unix::fs::symlink(&dotfiles, env.home.join(".codex")).unwrap();
        let skill = env.home.join(".agents/skills/notes");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join(".installed-hash"), "").unwrap();
        let managed = Managed::load(&env);
        assert!(check(&env, &dotfiles.join("AGENTS.md")).is_ok());
        assert!(!managed.instruction(&env, ".codex/AGENTS.md"));
        assert!(!managed.reserves("notes"));
        assert_eq!(managed.skill_owner(&skill), None);
    }

    #[test]
    fn package_stores_are_recognized() {
        let (_dir, env) = home(None);
        let managed = Managed::load(&env);
        let nix = Path::new("/nix/store/abc-home-manager-files/.agents/skills/x");
        assert_eq!(managed.skill_owner(nix), Some("Nix"));
        assert!(check(&env, nix).unwrap_err().to_string().contains("Nix"));
        let brew = Path::new("/opt/homebrew/Cellar/tool/1.0/skill");
        assert_eq!(managed.owner(brew), Some("Homebrew"));
        assert_eq!(managed.owner(Path::new("/nix/stored/x")), None);
    }

    #[test]
    fn listed_paths_skills_and_markers_count() {
        let (_dir, env) = home(Some(
            r#"{"paths":["~/kit","~/.fx/AGENTS.md"],"skills":["Deploy"],"marker":".kit"}"#,
        ));
        let managed = Managed::load(&env);
        assert_eq!(managed.owner(&env.home.join("kit/a")), Some(TOOL));
        assert_eq!(managed.owner(&env.home.join("kitchen")), None);
        assert!(managed.instruction(&env, ".fx/AGENTS.md"));
        assert!(!managed.instruction(&env, ".codex/AGENTS.md"));
        assert!(check(&env, &env.home.join(".fx/AGENTS.md")).is_err());
        assert!(managed.reserves("deploy"));
        assert_eq!(managed.skill_owner(&env.home.join("s/deploy")), Some(TOOL));
        let marked = env.home.join("s/other");
        fs::create_dir_all(&marked).unwrap();
        assert_eq!(managed.skill_owner(&marked), None);
        fs::write(marked.join(".kit"), "").unwrap();
        assert_eq!(managed.skill_owner(&marked), Some(TOOL));
    }

    #[test]
    fn a_listed_link_covers_its_target() {
        let (_dir, env) = home(Some(r#"{"paths":["~/.codex/AGENTS.md"]}"#));
        fs::create_dir_all(env.home.join(".codex")).unwrap();
        let target = env.home.join("rules.md");
        fs::write(&target, "").unwrap();
        std::os::unix::fs::symlink(&target, env.home.join(".codex/AGENTS.md")).unwrap();
        assert!(check(&env, &target.canonicalize().unwrap()).is_err());
    }

    #[test]
    fn a_broken_config_is_reported_and_stops_edits() {
        for bad in [
            r#"{"root":["kit"]}"#,
            r#"{"paths":["~"]}"#,
            r#"{"paths":["/"]}"#,
            r#"{"marker":"../x"}"#,
            r#"{"marker":"SKILL.md"}"#,
            "{",
        ] {
            let (_dir, env) = home(Some(bad));
            assert_eq!(Managed::new(&env).owner(&env.home.join("kit")), None);
            assert_eq!(env.take_problems().len(), 1, "{bad}");
            assert!(check(&env, &env.home.join("a")).is_err());
            let managed = Managed::load(&env);
            assert!(managed.instruction(&env, ".fx/AGENTS.md"));
            assert!(managed.reserves("a"));
        }
    }
}
