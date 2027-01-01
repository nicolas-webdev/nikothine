use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde_json::Value as Json;

use crate::model::{AgentId, Moved, Problem};

/// Files that could not be read. A lock, because several threads can share one `Env`.
#[derive(Default)]
struct Problems(Mutex<Vec<Problem>>);

impl Problems {
    fn all(&self) -> std::sync::MutexGuard<'_, Vec<Problem>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Clone for Problems {
    fn clone(&self) -> Self {
        Problems(Mutex::new(self.all().clone()))
    }
}

/// The machine being scanned. Tests point `home` at a made-up folder and leave `bin_dirs` empty.
#[derive(Clone)]
pub struct Env {
    pub home: PathBuf,
    pub bin_dirs: Vec<PathBuf>,
    pub(crate) over_ssh: bool,
    pub(crate) moved: Vec<Moved>,
    problems: Problems,
}

impl Env {
    pub fn new(home: impl Into<PathBuf>, bin_dirs: Vec<PathBuf>) -> Self {
        Env {
            home: home.into(),
            bin_dirs,
            over_ssh: false,
            moved: Vec::new(),
            problems: Problems::default(),
        }
    }

    /// An app started from the Finder gets a short `PATH`, so the usual install folders are added.
    pub fn current() -> anyhow::Result<Self> {
        let home = std::env::home_dir().ok_or_else(|| anyhow::anyhow!("no home folder"))?;
        let mut bin_dirs: Vec<PathBuf> = std::env::var_os("PATH")
            .map(|p| {
                std::env::split_paths(&p)
                    .filter(|d| d.is_absolute())
                    .collect()
            })
            .unwrap_or_default();
        for dir in extra_bin_dirs(&home) {
            if !bin_dirs.contains(&dir) {
                bin_dirs.push(dir);
            }
        }
        let mut env = Env::new(home, bin_dirs);
        env.moved = moved(&env.home, |name| std::env::var(name).ok());
        Ok(env)
    }

    pub fn find_binary(&self, name: &str) -> Option<PathBuf> {
        self.bin_dirs
            .iter()
            .map(|d| d.join(name))
            .find(|p| p.is_file())
    }

    /// `PATH` for a command that nikothine starts: these folders, then the inherited ones.
    pub(crate) fn search_path(&self) -> Option<std::ffi::OsString> {
        let mut dirs = self.bin_dirs.clone();
        if let Some(inherited) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&inherited) {
                if dir.is_absolute() && !dirs.contains(&dir) {
                    dirs.push(dir);
                }
            }
        }
        std::env::join_paths(dirs).ok()
    }

    pub(crate) fn machine(&self) -> &'static str {
        if self.over_ssh {
            "the selected machine"
        } else {
            crate::THIS_MACHINE
        }
    }

    /// Turns `~/x` and `x` into a full path. A relative path starts at the home folder.
    pub fn expand(&self, path: &str) -> PathBuf {
        if path == "~" {
            return self.home.clone();
        }
        match path.strip_prefix("~/") {
            Some(rest) => self.home.join(rest),
            None => self.home.join(path),
        }
    }

    /// The opposite of `expand`, for text that people read.
    pub fn short(&self, path: &Path) -> String {
        match path.strip_prefix(&self.home) {
            Ok(rest) => format!("~/{}", rest.display()),
            Err(_) => path.display().to_string(),
        }
    }

    pub fn json(&self, path: &Path) -> Json {
        self.read(path, |s| {
            serde_json::from_str(s)
                .map_err(|e| format!("invalid JSON at line {} column {}", e.line(), e.column()))
        })
        .unwrap_or(Json::Null)
    }

    /// JSON with comments and trailing commas.
    pub fn jsonc(&self, path: &Path) -> Json {
        self.read(path, |s| {
            json5::from_str(s).map_err(|e| match e.position() {
                Some(at) => format!("invalid JSON at {at}"),
                None => "invalid JSON".into(),
            })
        })
        .unwrap_or(Json::Null)
    }

    pub fn toml(&self, path: &Path) -> toml::Table {
        self.read(path, |s| {
            s.parse().map_err(|e: toml::de::Error| {
                // Parser messages may quote the offending keys or values.
                let Some(span) = e.span() else {
                    return "invalid TOML".into();
                };
                let line = s.as_bytes()[..span.start]
                    .iter()
                    .filter(|&&b| b == b'\n')
                    .count()
                    + 1;
                format!("invalid TOML at line {line}")
            })
        })
        .unwrap_or_default()
    }

    pub fn take_problems(&self) -> Vec<Problem> {
        std::mem::take(&mut self.problems.all())
    }

    pub(crate) fn read<T>(
        &self,
        path: &Path,
        parse: impl Fn(&str) -> Result<T, String>,
    ) -> Option<T> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) if text.trim().is_empty() => return None,
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
            Err(e) => return self.problem(path, e.to_string()),
        };
        parse(&text).map_or_else(|e| self.problem(path, e), Some)
    }

    fn problem<T>(&self, path: &Path, message: String) -> Option<T> {
        self.problems.all().push(Problem {
            path: path.into(),
            message,
        });
        None
    }
}

/// Variables that move an agent's folder, with the default folder and the agent's part of it.
const MOVING: &[(AgentId, &str, &str, &str)] = &[
    (AgentId::ClaudeCode, "CLAUDE_CONFIG_DIR", ".claude", ""),
    (AgentId::Codex, "CODEX_HOME", ".codex", ""),
    (AgentId::Grok, "GROK_HOME", ".grok", ""),
    (AgentId::OpenCode, "XDG_CONFIG_HOME", ".config", "opencode"),
    (
        AgentId::OpenCode,
        "OPENCODE_CONFIG_DIR",
        ".config/opencode",
        "",
    ),
];

const STARTUP: &[&str] = &[
    ".zshenv",
    ".zprofile",
    ".zshrc",
    ".profile",
    ".bash_profile",
    ".bashrc",
    ".config/fish/config.fish",
];

/// nikothine reads and writes only the default folders, so it says when one was moved. An app
/// opened from the desktop often lacks the shell's variables. Then the usual startup files are
/// searched for a plain assignment. Nothing in them runs and none of their text is kept.
fn moved(home: &Path, var: impl Fn(&str) -> Option<String>) -> Vec<Moved> {
    let mut startup: Option<Vec<String>> = None;
    let mut out: Vec<Moved> = Vec::new();
    for &(agent, variable, standard, part) in MOVING {
        if out.iter().any(|m| m.agent == agent) {
            continue;
        }
        let value = var(variable).filter(|v| !v.is_empty()).or_else(|| {
            let files = startup.get_or_insert_with(|| {
                STARTUP
                    .iter()
                    .map(|f| home.join(f))
                    .filter(|f| {
                        f.metadata()
                            .is_ok_and(|m| m.is_file() && m.len() <= 1 << 20)
                    })
                    .filter_map(|f| std::fs::read_to_string(f).ok())
                    .collect()
            });
            files.iter().find_map(|text| assigned(text, variable))
        });
        let Some(value) = value else { continue };
        let default = home.join(standard);
        let chosen = ["~/", "$HOME/", "${HOME}/"]
            .iter()
            .find_map(|p| value.strip_prefix(p))
            .map_or_else(|| PathBuf::from(&value), |rest| home.join(rest));
        let same = chosen == default
            || matches!((chosen.canonicalize(), default.canonicalize()), (Ok(a), Ok(b)) if a == b);
        // A custom config root matters only when OpenCode is in use.
        let unused =
            !part.is_empty() && !chosen.join(part).is_dir() && !default.join(part).is_dir();
        if same || unused {
            continue;
        }
        out.push(Moved {
            agent,
            variable,
            standard: match agent {
                AgentId::ClaudeCode => "~/.claude",
                AgentId::Codex => "~/.codex",
                AgentId::Grok => "~/.grok",
                _ => "~/.config/opencode",
            },
        });
    }
    out
}

/// The value of `export NAME=value`, `NAME=value` or fish's `set -gx NAME value`.
fn assigned(text: &str, name: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let line = line.trim();
        let value = if let Some(rest) = line.strip_prefix("set ") {
            let mut words = rest.split_whitespace().skip_while(|w| w.starts_with('-'));
            (words.next()? == name).then(|| words.next())??
        } else {
            let line = line.strip_prefix("export ").unwrap_or(line).trim_start();
            line.strip_prefix(name)?.strip_prefix('=')?
        };
        let value = match value.chars().next()? {
            q @ ('"' | '\'') => value[1..].split(q).next()?,
            _ => value.split([' ', '\t', ';']).next()?,
        };
        (!value.is_empty()).then(|| value.to_string())
    })
}

fn extra_bin_dirs(home: &Path) -> Vec<PathBuf> {
    let mut dirs = vec![
        home.join(".local/bin"),
        home.join(".cargo/bin"),
        home.join(".opencode/bin"),
        home.join(".grok/bin"),
        home.join(".claude/local"),
        home.join("Library/pnpm/bin"),
        home.join("Library/pnpm"),
        home.join(".local/share/pnpm"),
        home.join(".bun/bin"),
        home.join(".volta/bin"),
        home.join(".npm-global/bin"),
        home.join(".local/share/mise/shims"),
        home.join(".asdf/shims"),
        home.join(".local/share/fnm/aliases/default/bin"),
        home.join("Library/Application Support/fnm/aliases/default/bin"),
        home.join("bin"),
    ];
    dirs.extend(nvm_bin_dirs(home));
    dirs.push("/opt/homebrew/bin".into());
    dirs.push("/usr/local/bin".into());
    dirs.push("/opt/local/bin".into());
    dirs.push(home.join(".nix-profile/bin"));
    dirs.push("/nix/var/nix/profiles/default/bin".into());
    dirs.push("/home/linuxbrew/.linuxbrew/bin".into());
    dirs.push("/snap/bin".into());
    dirs.push("/usr/bin".into());
    dirs.push("/bin".into());
    dirs
}

fn nvm_bin_dirs(home: &Path) -> Vec<PathBuf> {
    let root = home.join(".nvm");
    let mut versions: Vec<(String, PathBuf)> = std::fs::read_dir(root.join("versions/node"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let bin = entry.path().join("bin");
            bin.is_dir().then_some((name, bin))
        })
        .collect();
    if versions.is_empty() {
        return Vec::new();
    }
    versions.sort_by(|(a, _), (b, _)| version_key(b).cmp(&version_key(a)).then_with(|| b.cmp(a)));
    if let Some(target) = resolve_nvm_alias(&root, "default")
        && let Some(pos) = versions
            .iter()
            .position(|(name, _)| nvm_matches(name, &target))
    {
        let chosen = versions.remove(pos);
        versions.insert(0, chosen);
    }
    versions.into_iter().map(|(_, bin)| bin).collect()
}

fn resolve_nvm_alias(root: &Path, alias: &str) -> Option<String> {
    let mut current = alias.trim().to_string();
    for _ in 0..4 {
        if current.is_empty() || current.starts_with('/') || current.contains("..") {
            return None;
        }
        let next = root.join("alias").join(&current);
        if let Ok(text) = std::fs::read_to_string(&next) {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return None;
            }
            current = trimmed.to_string();
        } else {
            break;
        }
    }
    Some(current)
}

fn nvm_matches(installed: &str, target: &str) -> bool {
    if target == "node" {
        return true;
    }
    let normalized = if target.starts_with(|c: char| c.is_ascii_digit()) {
        format!("v{target}")
    } else {
        target.to_string()
    };
    installed == normalized || installed.starts_with(&format!("{normalized}."))
}

fn version_key(name: &str) -> Vec<u64> {
    name.trim_start_matches('v')
        .split(['.', '-', '+'])
        .map(|part| part.parse().unwrap_or(0))
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use tempfile::tempdir;

    use super::{Env, extra_bin_dirs, moved};

    #[test]
    fn moved_agent_folders_are_noticed() {
        let dir = tempdir().unwrap();
        let home = dir.path();
        let names = |vars: &[(&str, &str)]| -> Vec<&str> {
            let var = |n: &str| vars.iter().find(|v| v.0 == n).map(|v| v.1.to_string());
            moved(home, var).iter().map(|m| m.variable).collect()
        };
        let same = home.join(".codex/").display().to_string();
        assert!(names(&[("CODEX_HOME", &same), ("CLAUDE_CONFIG_DIR", "")]).is_empty());
        assert!(names(&[("XDG_CONFIG_HOME", "/elsewhere")]).is_empty());
        fs::create_dir_all(home.join(".config/opencode")).unwrap();
        assert_eq!(
            names(&[
                ("CODEX_HOME", "/srv/codex"),
                ("XDG_CONFIG_HOME", "/elsewhere")
            ]),
            ["CODEX_HOME", "XDG_CONFIG_HOME"]
        );
        fs::write(
            home.join(".zshrc"),
            "# export CODEX_HOME=/no\nexport CLAUDE_CONFIG_DIR=\"$HOME/.config/claude\" # mine\nXDG_CONFIG_HOME=$HOME/.config\n",
        )
        .unwrap();
        fs::create_dir_all(home.join(".config/fish")).unwrap();
        fs::write(
            home.join(".config/fish/config.fish"),
            "set -gx CODEX_HOME ~/codex\n",
        )
        .unwrap();
        assert_eq!(names(&[]), ["CLAUDE_CONFIG_DIR", "CODEX_HOME"]);
    }

    #[test]
    fn extra_bin_dirs_finds_nvm_default_pnpm_and_bun() {
        let dir = tempdir().unwrap();
        let home = dir.path();
        let v22 = home.join(".nvm/versions/node/v22.1.0/bin");
        let v26 = home.join(".nvm/versions/node/v26.15.0/bin");
        let pnpm = home.join("Library/pnpm/bin");
        let bun = home.join(".bun/bin");
        for path in [&v22, &v26, &pnpm, &bun, &home.join(".nvm/alias")] {
            fs::create_dir_all(path).unwrap();
        }
        fs::write(home.join(".nvm/alias/default"), "22\n").unwrap();
        fs::write(v22.join("shared"), "").unwrap();
        fs::write(v26.join("shared"), "").unwrap();
        fs::write(v26.join("agent-browser"), "").unwrap();
        fs::write(pnpm.join("pnpm"), "").unwrap();
        fs::write(bun.join("bun"), "").unwrap();

        let env = Env::new(home, extra_bin_dirs(home));
        assert_eq!(env.find_binary("shared"), Some(v22.join("shared")));
        assert_eq!(
            env.find_binary("agent-browser"),
            Some(v26.join("agent-browser"))
        );
        assert_eq!(env.find_binary("pnpm"), Some(pnpm.join("pnpm")));
        assert_eq!(env.find_binary("bun"), Some(bun.join("bun")));
    }
}
