//! Read-only hints. Never follow a provider's configured path or return arbitrary settings.
use nikothine_core::Env;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Default)]
pub struct Inspection {
    folder: Option<PathBuf>,
    extras: Vec<Extra>,
    preferences: Vec<Preference>,
    providers: Vec<Provider>,
    skipped: Vec<String>,
}

#[derive(Serialize)]
struct Extra {
    name: &'static str,
    binary: bool,
    files: Vec<String>,
}

#[derive(Serialize)]
struct Preference {
    agent: &'static str,
    source: String,
    model: Option<String>,
    channel: Option<&'static str>,
}

#[derive(Serialize)]
struct Provider {
    app: &'static str,
    agent: &'static str,
    path: String,
    standard: &'static str,
}

// Every component under the selected root must be an ordinary directory or file.
fn plain(root: &Path, relative: &str) -> std::io::Result<fs::Metadata> {
    let mut path = root.to_owned();
    for part in Path::new(relative).components() {
        path.push(part);
        if path.symlink_metadata()?.is_symlink() {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
    }
    path.symlink_metadata()
}

fn settings(env: &Env, root: &Path, file: &str) -> Result<Option<Value>, ()> {
    match plain(root, file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Ok(m) if m.is_file() && m.len() <= 1024 * 1024 => (),
        _ => return Err(()),
    }
    let path = root.join(file);
    let value = if file.ends_with(".toml") {
        serde_json::to_value(env.toml(&path)).map_err(|_| ())?
    } else if file.ends_with(".jsonc") {
        env.jsonc(&path)
    } else {
        env.json(&path)
    };
    if !env.take_problems().is_empty() || !value.is_object() {
        return Err(());
    }
    Ok(Some(value))
}

fn model(value: &Value) -> Option<String> {
    if value.is_null() {
        return None;
    }
    let name = value.as_str().unwrap_or_default();
    // Custom aliases, substitutions, URLs and opaque values stay local.
    let id = match name.split_once('/') {
        None => name,
        Some((
            "openai" | "anthropic" | "google" | "xai" | "opencode" | "github-copilot"
            | "openrouter",
            id,
        )) => id,
        _ => return Some("Custom or hidden".into()),
    };
    let known = [
        "gpt-",
        "claude-",
        "sonnet",
        "opus",
        "haiku",
        "gemini-",
        "grok-",
        "composer-",
        "auto",
        "o3",
        "o4-",
        "deepseek-",
        "qwen",
        "kimi-",
    ];
    let ok = known.iter().any(|prefix| id.starts_with(prefix))
        && name.len() <= 80
        && !id.contains('/')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-./".contains(&b))
        && !name.split(['-', '_', '.', '/']).any(|part| part.len() > 20)
        && !name.contains("sk-")
        && !name.contains("ghp_");
    Some(if ok { name } else { "Custom or hidden" }.into())
}

impl Inspection {
    fn preference(&mut self, env: &Env, agent: &'static str, file: &str, project: bool) {
        let root = if project {
            let Some(root) = self.folder.as_deref() else {
                return;
            };
            root
        } else {
            &env.home
        };
        let mut source = if project {
            format!("Project/{file}")
        } else {
            format!("~/{file}")
        };
        let data = match settings(env, root, file) {
            Ok(Some(data)) => data,
            Ok(None) => return,
            Err(()) => {
                self.skipped.push(source);
                return;
            }
        };
        let selected = match agent {
            "Gemini CLI" => &data["model"]["name"],
            "grok" => &data["models"]["default"],
            "codex" if data["profile"].is_string() => {
                let profile =
                    &data["profiles"][data["profile"].as_str().unwrap_or_default()]["model"];
                if profile.is_null() {
                    &data["model"]
                } else {
                    self.preferences.push(Preference {
                        agent,
                        source: source.clone(),
                        model: model(&data["model"]),
                        channel: None,
                    });
                    source.push_str(" (selected profile)");
                    profile
                }
            }
            _ => &data["model"],
        };
        let channel = match (agent, data["autoUpdatesChannel"].as_str()) {
            ("claude_code", Some("stable")) => Some("stable"),
            ("claude_code", Some("latest")) => Some("latest"),
            _ => None,
        };
        self.preferences.push(Preference {
            agent,
            source,
            model: model(selected),
            channel,
        });
    }

    // T3 Code Settings → Providers stores config.homePath separately from the account home.
    fn t3(&mut self, env: &Env) {
        let file = ".t3/userdata/settings.json";
        let data = match settings(env, &env.home, file) {
            Ok(Some(data)) => data,
            Ok(None) => return,
            Err(()) => {
                self.skipped.push(format!("~/{file}"));
                return;
            }
        };
        let Some(instances) = data["providerInstances"].as_object() else {
            return;
        };
        for instance in instances.values().take(100) {
            let (agent, standard) = match instance["driver"].as_str() {
                Some("codex") => ("Codex", "~/.codex"),
                Some("claudeAgent") => ("Claude Code", "~/.claude"),
                _ => continue,
            };
            let Some(raw) = instance["config"]["homePath"].as_str() else {
                continue;
            };
            let raw = raw.trim();
            if raw.is_empty()
                || !(raw.starts_with("~/") || raw.starts_with('/'))
                || raw.len() > 512
                || raw.contains("..")
                || raw.contains(['?', '#', '@', ':', '=', '$'])
                || raw.chars().any(char::is_control)
            {
                continue;
            }
            self.providers.push(Provider {
                app: "t3_code",
                agent,
                path: env.short(&env.expand(raw)),
                standard,
            });
        }
    }

    // Orca's managed-home layout. Require ownership markers. Never read account files.
    fn orca(&mut self, env: &Env) {
        for parent in ["Library/Application Support/Orca", ".config/Orca"] {
            for (dir, agent, standard, marker) in [
                (
                    "codex-accounts",
                    "Codex",
                    "~/.codex",
                    "home/.orca-managed-home",
                ),
                (
                    "claude-profiles",
                    "Claude Code",
                    "~/.claude",
                    "profile.json",
                ),
            ] {
                let base = format!("{parent}/{dir}");
                if !plain(&env.home, &base).is_ok_and(|m| m.is_dir()) {
                    continue;
                }
                let Ok(entries) = fs::read_dir(env.home.join(&base)) else {
                    continue;
                };
                for entry in entries.take(100).flatten() {
                    let Ok(id) = entry.file_name().into_string() else {
                        continue;
                    };
                    if !id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
                    {
                        continue;
                    }
                    let account = format!("{base}/{id}");
                    if plain(&env.home, &format!("{account}/home")).is_ok_and(|m| m.is_dir())
                        && plain(&env.home, &format!("{account}/{marker}"))
                            .is_ok_and(|m| m.is_file())
                    {
                        self.providers.push(Provider {
                            app: "orca",
                            agent,
                            path: format!("~/{account}/home"),
                            standard,
                        });
                    }
                }
            }
        }
    }
}

pub fn inspect(env: &Env, folder: Option<PathBuf>) -> Inspection {
    let mut result = Inspection {
        folder,
        ..Default::default()
    };
    for (agent, file) in [
        ("claude_code", ".claude/settings.json"),
        ("codex", ".codex/config.toml"),
        ("grok", ".grok/config.toml"),
        ("open_code", ".config/opencode/opencode.json"),
        ("open_code", ".config/opencode/opencode.jsonc"),
        ("fx", ".fx/settings.json"),
    ] {
        result.preference(env, agent, file, false);
    }
    for (name, command, config, evidence) in [
        (
            "GitHub Copilot CLI",
            "copilot",
            ".copilot/settings.json",
            &[
                ".copilot",
                ".copilot/mcp-config.json",
                ".copilot/copilot-instructions.md",
                ".copilot/skills",
            ][..],
        ),
        // Antigravity also creates ~/.gemini. A bare directory is not Gemini CLI evidence.
        (
            "Gemini CLI",
            "gemini",
            ".gemini/settings.json",
            &[".gemini/GEMINI.md"][..],
        ),
    ] {
        let binary = env.find_binary(command).is_some();
        let files: Vec<_> = std::iter::once(config)
            .chain(evidence.iter().copied())
            .filter(|file| plain(&env.home, file).is_ok_and(|m| m.is_dir() || m.is_file()))
            .map(|file| format!("~/{file}"))
            .collect();
        if binary || !files.is_empty() {
            result.extras.push(Extra {
                name,
                binary,
                files,
            });
            result.preference(env, name, config, false);
            if name == "Gemini CLI" {
                result.preference(env, name, config, true);
            }
        }
    }
    for (agent, file) in [
        ("claude_code", ".claude/settings.json"),
        ("claude_code", ".claude/settings.local.json"),
        ("codex", ".codex/config.toml"),
        ("open_code", "opencode.json"),
        ("open_code", "opencode.jsonc"),
    ] {
        result.preference(env, agent, file, true);
    }
    result.t3(env);
    result.orca(env);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn write(root: &Path, file: &str, text: &str) {
        let path = root.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn only_fixed_fields_leave_settings_in_scope_order() {
        let home = tempdir().unwrap();
        let root = home.path();
        let project = root.join("project");
        write(
            root,
            ".claude/settings.json",
            r#"{"model":"opus","autoUpdatesChannel":"stable","env":{"TOKEN":"PRIVATE"}}"#,
        );
        write(&project, ".claude/settings.json", r#"{"model":"sonnet"}"#);
        write(
            &project,
            ".claude/settings.local.json",
            r#"{"model":"sk-PRIVATE"}"#,
        );
        write(
            root,
            ".codex/config.toml",
            "model = 'gpt-5'\nprofile = 'dev'\n[profiles.dev]\nmodel = 'gpt-5.2'",
        );
        write(root, ".gemini/config/skills.json", "{}");
        write(
            root,
            ".cursor/cli-config.json",
            r#"{"model":{"modelId":"composer-2"}}"#,
        );
        write(
            root,
            ".copilot/settings.json",
            r#"{"model":"gpt-5","token":"PRIVATE"}"#,
        );
        let env = Env::new(root, vec![]);
        let report = inspect(&env, Some(project));
        let models: Vec<_> = report
            .preferences
            .iter()
            .filter_map(|p| p.model.as_deref())
            .collect();
        assert_eq!(
            models,
            [
                "opus",
                "gpt-5",
                "gpt-5.2",
                "gpt-5",
                "sonnet",
                "Custom or hidden"
            ]
        );
        assert_eq!(report.preferences[0].channel, Some("stable"));
        assert_eq!(report.extras.len(), 1);
        assert!(!serde_json::to_string(&report).unwrap().contains("PRIVATE"));
        write(
            root,
            ".gemini/settings.json",
            r#"{"model":{"name":"gemini-3-pro"}}"#,
        );
        assert_eq!(inspect(&env, None).extras.len(), 2);
    }

    #[test]
    fn separates_config_from_accounts_and_ignores_unmarked_orca_homes() {
        let home = tempdir().unwrap();
        let root = home.path();
        write(
            root,
            ".t3/userdata/settings.json",
            r#"{"providerInstances":{"PRIVATE":{"driver":"codex","config":{"homePath":"~/.custom","accountHomePath":"PRIVATE"}}}}"#,
        );
        write(
            root,
            "Library/Application Support/Orca/codex-accounts/a/home/.orca-managed-home",
            "a",
        );
        write(
            root,
            ".config/Orca/codex-accounts/b/home/settings.json",
            "{}",
        );
        let report = inspect(&Env::new(root, vec![]), None);
        assert_eq!(report.providers.len(), 2);
        assert_eq!(report.providers[0].path, "~/.custom");
        assert!(report.providers[1].path.ends_with("/a/home"));
        assert!(!serde_json::to_string(&report).unwrap().contains("PRIVATE"));
    }

    #[cfg(unix)]
    #[test]
    fn ignores_symlinks_invalid_and_large_files() {
        let home = tempdir().unwrap();
        let root = home.path();
        write(root, "outside/settings.json", r#"{"model":"opus"}"#);
        std::os::unix::fs::symlink(root.join("outside"), root.join(".claude")).unwrap();
        write(root, ".codex/config.toml", "bad = [");
        write(root, ".fx/settings.json", &" ".repeat(1024 * 1024 + 1));
        let report = inspect(&Env::new(root, vec![]), None);
        assert_eq!(report.skipped.len(), 3);
        assert!(report.preferences.is_empty());
    }
}
