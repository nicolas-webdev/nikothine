use std::path::{Path, PathBuf};

use serde_yaml_ng::Value as Yaml;

use super::{Collision, Profile, Source, by_folder_on_disk, tidy};
use crate::env::Env;
use crate::model::{Manifest, OffReason, Scope};

pub fn profile(env: &Env) -> Profile {
    let root = env.home.join(".codex");
    let config = env.toml(&root.join("config.toml"));
    let skills = config.get("skills");
    let bundled = skills
        .and_then(|s| s.get("bundled")?.get("enabled")?.as_bool())
        .unwrap_or(true);

    let mut sources = vec![
        Source {
            skip: &[".system"],
            ..Source::new(root.join("skills"), Scope::User).depth(6)
        },
        Source::new(env.home.join(".agents/skills"), Scope::User).depth(6),
    ];
    if bundled {
        sources.push(Source::new(root.join("skills/.system"), Scope::Bundled).depth(6));
    }
    let plugins = config.get("plugins").and_then(|p| p.as_table());
    for (id, settings) in plugins.into_iter().flatten() {
        let on = settings.get("enabled").and_then(|e| e.as_bool()) == Some(true);
        let Some((name, marketplace)) = id.split_once('@').filter(|_| on) else {
            continue;
        };
        let versions = root.join("plugins/cache").join(marketplace).join(name);
        let Some(dir) = newest(&versions) else {
            continue;
        };
        let about = env.json(&dir.join(".codex-plugin/plugin.json"));
        if let Some(path) = about["skills"].as_str() {
            let scope = Scope::Plugin(name.to_string());
            sources.push(Source::new(tidy(&dir.join(path)), scope).depth(6));
        }
    }

    let rules = switches(env, skills);
    Profile {
        sources,
        collision: Collision::FirstWins,
        same_skill: by_folder_on_disk,
        named_by_folder: false,
        plugin_separator: ":",
        searches_inside_skills: true,
        off: Box::new(move |c| {
            // The last matching entry wins.
            let matching = rules.iter().rfind(|(rule, _)| match rule {
                Match::Name(name) => name == c.call_name,
                Match::Path(path) => c.path.starts_with(path) || c.path.join("SKILL.md") == *path,
            });
            if let Some((_, false)) = matching {
                return Some(OffReason::Disabled {
                    setting: "[[skills.config]] in ~/.codex/config.toml".into(),
                });
            }
            needs_description(c.manifest)
        }),
        automatic: Box::new(|c| allows_implicit_use(c.path)),
    }
}

fn needs_description(m: &Manifest) -> Option<OffReason> {
    let why = match m {
        Manifest { error: Some(e), .. } => e.clone(),
        Manifest {
            description: None, ..
        } => "the frontmatter has no description".into(),
        _ => return None,
    };
    Some(OffReason::Unreadable { why })
}

enum Match {
    Name(String),
    Path(PathBuf),
}

fn switches(env: &Env, skills: Option<&toml::Value>) -> Vec<(Match, bool)> {
    let entries = skills.and_then(|s| s.get("config")?.as_array());
    entries
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let on = e.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true);
            let text = |key: &str| e.get(key).and_then(|v| v.as_str());
            let rule = match (text("name"), text("path")) {
                (Some(name), _) => Match::Name(name.to_string()),
                (None, Some(path)) => Match::Path(env.expand(path)),
                (None, None) => return None,
            };
            Some((rule, on))
        })
        .collect()
}

/// Codex reads `agents/openai.yaml` for this and ignores `disable-model-invocation`.
fn allows_implicit_use(skill: &Path) -> bool {
    std::fs::read_to_string(skill.join("agents/openai.yaml"))
        .ok()
        .and_then(|text| serde_yaml_ng::from_str::<Yaml>(&text).ok())
        .and_then(|yaml| {
            yaml.get("policy")?
                .get("allow_implicit_invocation")?
                .as_bool()
        })
        .unwrap_or(true)
}

/// Compares versions number by number, so that 26.10 is newer than 26.9.
fn newest(dir: &Path) -> Option<PathBuf> {
    let versions = std::fs::read_dir(dir).ok()?.flatten();
    versions
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .max_by_key(|p| {
            let name = p.file_name().unwrap_or_default().to_string_lossy();
            let numbers: Vec<u64> = name
                .split(|c: char| !c.is_ascii_digit())
                .filter_map(|n| n.parse().ok())
                .collect();
            numbers
        })
}
