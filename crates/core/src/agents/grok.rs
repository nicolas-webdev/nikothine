use std::path::{Path, PathBuf};

use super::{Candidate, Collision, Profile, Source, claude_code, tidy};
use crate::env::Env;
use crate::model::{OffReason, Scope};

/// Grok Build leaves out these skills when they come from Claude Code's folder. Its guide says only that
/// it filters skills shipped by the vendor. The names are those missing from `grok inspect`.
const SHIPPED_WITH_CLAUDE: &[&str] = &["docx", "pdf", "pptx", "skill-creator", "xlsx"];

const NESTED: usize = 16;

pub fn profile(env: &Env) -> Profile {
    let root = env.home.join(".grok");
    let config = env.toml(&root.join("config.toml"));
    let list = |table: &str, key: &str| -> Vec<String> {
        let values = config.get(table).and_then(|t| t.get(key)?.as_array());
        let texts = values.into_iter().flatten().filter_map(|v| v.as_str());
        texts.map(String::from).collect()
    };
    let reads = |vendor: &str| {
        let cell = config
            .get("compat")
            .and_then(|c| c.get(vendor)?.get("skills")?.as_bool());
        cell.unwrap_or(true)
    };

    let user = |path: PathBuf| Source {
        enters_hidden: true,
        ..Source::new(path, Scope::User).depth(NESTED)
    };
    let mut sources = vec![
        user(root.join("skills")),
        user(env.home.join(".agents/skills")),
    ];
    for vendor in ["claude", "cursor"] {
        if reads(vendor) {
            sources.push(user(env.home.join(format!(".{vendor}/skills"))));
        }
    }
    sources.extend(list("skills", "paths").iter().map(|p| user(env.expand(p))));
    sources.push(Source::new(root.join("bundled/skills"), Scope::Bundled).depth(NESTED));
    for (name, dir) in plugins(
        env,
        &list("plugins", "enabled"),
        &list("plugins", "disabled"),
    ) {
        for path in plugin_skill_folders(env, &dir) {
            sources.push(Source::new(path, Scope::Plugin(name.clone())).depth(NESTED));
        }
    }

    let ignored: Vec<PathBuf> = list("skills", "ignore")
        .iter()
        .map(|p| env.expand(p))
        .collect();
    let disabled = list("skills", "disabled");
    let claude = env.home.join(".claude/skills");
    Profile {
        sources,
        collision: Collision::FirstWins,
        same_skill,
        named_by_folder: false,
        plugin_separator: ":",
        searches_inside_skills: true,
        off: Box::new(move |c| {
            if ignored.iter().any(|p| c.path.starts_with(p)) {
                return Some(ignored_folder());
            }
            if disabled.iter().any(|name| name == c.name) {
                return Some(OffReason::Disabled {
                    setting: "[skills] disabled in ~/.grok/config.toml".into(),
                });
            }
            let shipped = c.path.starts_with(&claude) && SHIPPED_WITH_CLAUDE.contains(&c.name);
            shipped.then(|| OffReason::Excluded {
                why: "Grok Build leaves out the skills that ship with Claude".into(),
            })
        }),
        // Without a description, Grok Build uses the first lines of the text.
        automatic: Box::new(|c| !c.manifest.disable_model_invocation),
    }
}

pub fn ignored_folder() -> OffReason {
    OffReason::Disabled {
        setting: "[skills] ignore in ~/.grok/config.toml".into(),
    }
}

/// Grok Build's guide says that skills compete by name. `grok inspect` 2.0.25 shows more detail. In a user
/// folder, a skill competes only when its name equals its folder's name. In a plugin, the folder's
/// name decides alone, so of several nested `upstream` folders only the first one loads.
fn same_skill(c: &Candidate) -> Option<String> {
    let folder = c.path.file_name()?.to_str()?;
    match c.scope {
        Scope::Plugin(plugin) => Some(format!("{plugin}:{folder}")),
        _ => (folder == c.name).then(|| folder.to_string()),
    }
}

/// Grok Build's own plugins, then the ones enabled in Claude Code. The first of a name wins.
fn plugins(env: &Env, enabled: &[String], disabled: &[String]) -> Vec<(String, PathBuf)> {
    let registry = env.json(&env.home.join(".grok/installed-plugins/registry.json"));
    let mut out: Vec<(String, PathBuf)> = Vec::new();
    for repo in registry["repos"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(_, r)| r)
    {
        let Some(base) = repo["path"].as_str().map(PathBuf::from) else {
            continue;
        };
        for (name, plugin) in repo["plugins"].as_object().into_iter().flatten() {
            if enabled.contains(name) {
                let dir = plugin["subdir"]
                    .as_str()
                    .map_or(base.clone(), |s| base.join(s));
                out.push((name.clone(), dir));
            }
        }
    }
    for (name, dir) in claude_code::installed_plugins(env) {
        if !disabled.contains(&name) && !out.iter().any(|(n, _)| *n == name) {
            out.push((name, dir));
        }
    }
    out
}

/// A plugin's manifest can name its skill folders. Without that, Grok Build reads `skills/`.
fn plugin_skill_folders(env: &Env, dir: &Path) -> Vec<PathBuf> {
    let about = env.json(&dir.join(".grok-plugin/plugin.json"));
    match &about["skills"] {
        serde_json::Value::String(path) => vec![tidy(&dir.join(path))],
        serde_json::Value::Array(paths) => {
            let paths = paths.iter().filter_map(|p| p.as_str());
            paths.map(|p| tidy(&dir.join(p))).collect()
        }
        _ => vec![dir.join("skills")],
    }
}
