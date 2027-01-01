use std::path::{Path, PathBuf};

use super::{Collision, Profile, Source, by_name};
use crate::env::Env;
use crate::model::{OffReason, Scope};

const DEPTH: usize = 6;

pub fn profile(env: &Env) -> Profile {
    let root = env.home.join(".config/opencode");
    let mut sources: Vec<Source> = [
        env.home.join(".claude/skills"),
        env.home.join(".agents/skills"),
        root.join("skills"),
    ]
    .into_iter()
    .map(|p| Source::new(p, Scope::User).depth(DEPTH))
    .collect();
    let mut plugins = Vec::new();
    let mut rules: Vec<(String, bool)> = Vec::new();
    for file in ["opencode.json", "opencode.jsonc"] {
        let config = env.jsonc(&root.join(file));
        let texts = |key: &str| -> Vec<String> {
            let values = config[key].as_array().into_iter().flatten();
            values
                .filter_map(|v| v.as_str())
                .map(String::from)
                .collect()
        };
        for path in texts("skills") {
            if !path.contains("://") {
                sources.push(Source::new(env.expand(&path), Scope::User).depth(DEPTH));
            }
        }
        plugins.extend(texts("plugins"));
        let permissions = config["permissions"].as_array().into_iter().flatten();
        rules.extend(permissions.filter_map(|rule| {
            let covers = matches!(rule["action"].as_str()?, "skill" | "*");
            let denies = rule["effect"] == "deny";
            covers.then(|| Some((rule["resource"].as_str()?.to_string(), denies)))?
        }));
    }
    for spec in plugins {
        if let Some((name, path)) = plugin_skills(env, &spec) {
            sources.push(Source::new(path, Scope::Plugin(name)));
        }
    }
    Profile {
        sources,
        collision: Collision::LastWins,
        same_skill: by_name,
        named_by_folder: true,
        plugin_separator: "-",
        searches_inside_skills: false,
        // The last matching rule wins. (https://opencode.ai/docs/skills, "Permissions")
        off: Box::new(move |c| {
            let last = rules.iter().rfind(|(what, _)| matches(what, c.call_name))?;
            last.1.then(|| OffReason::Disabled {
                setting: "`permissions` in ~/.config/opencode/opencode.json".into(),
            })
        }),
        automatic: Box::new(|c| {
            c.manifest.description.is_some() && !c.manifest.disable_model_invocation
        }),
    }
}

/// `*` stands for any text.
fn matches(pattern: &str, id: &str) -> bool {
    match pattern.split_once('*') {
        None => pattern == id,
        Some((start, rest)) => id.strip_prefix(start).is_some_and(|left| {
            (0..=left.len())
                .filter(|i| left.is_char_boundary(*i))
                .any(|i| matches(rest, &left[i..]))
        }),
    }
}

/// A plugin is a program and can register any skill under any name. This covers the common shape:
/// a `skills` folder above the plugin's entry file, with the package's name before each skill.
/// `nikothine verify` shows when a plugin does something else.
fn plugin_skills(env: &Env, spec: &str) -> Option<(String, PathBuf)> {
    let name = spec.split(['#', '?']).next()?.rsplit(['/', ':']).next()?;
    let cache = std::fs::read_dir(env.home.join(".cache/opencode/npm")).ok()?;
    let slug = cache.flatten().map(|e| e.path()).find(|p| {
        p.file_name()
            .is_some_and(|f| f.to_string_lossy().contains(name))
    })?;
    let install = newest(&slug)?;
    let modules = std::fs::read_dir(install.join("node_modules")).ok()?;
    modules
        .flatten()
        .filter(|m| m.path().is_dir())
        .find_map(|module| {
            let about = env.json(&module.path().join("package.json"));
            let entry = module.path().join(about["exports"]["./server"].as_str()?);
            let folder = entry
                .ancestors()
                .skip(1)
                .take_while(|a| a.starts_with(module.path()))
                .map(|a| a.join("skills"))
                .find(|p| p.is_dir())?;
            Some((about["name"].as_str()?.to_string(), folder))
        })
}

/// Installs are named after the time they were made.
fn newest(dir: &Path) -> Option<PathBuf> {
    let installs = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path());
    installs.max_by_key(|p| p.file_name()?.to_str()?.parse::<u64>().ok())
}
