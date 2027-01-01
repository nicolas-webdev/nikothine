use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use serde_json::Value as Json;

use super::{Collision, Profile, Source, by_name};
use crate::env::Env;
use crate::model::{OffReason, Scope};

pub fn profile(env: &Env) -> Profile {
    let root = env.home.join(".claude");
    let settings = env.json(&root.join("settings.json"));
    let mut sources = vec![Source {
        skip: &["synced"],
        ..Source::new(root.join("skills"), Scope::User)
    }];
    for account in folders(&root.join("skills/synced")) {
        sources.push(Source::new(account, Scope::Account));
    }
    let installed = installed_plugins(env);
    let names: BTreeSet<_> = installed.iter().map(|(name, _)| name.clone()).collect();
    let synced = synced_plugins(env, &settings)
        .into_iter()
        .filter(|(name, _)| !names.contains(name));
    for (name, dir) in installed.into_iter().chain(synced) {
        sources.push(Source::new(dir.join("skills"), Scope::Plugin(name)));
    }

    let overrides = settings["skillOverrides"].clone();
    let manual = overrides.clone();
    Profile {
        sources,
        collision: Collision::FirstWins,
        same_skill: by_name,
        named_by_folder: true,
        plugin_separator: ":",
        searches_inside_skills: false,
        off: Box::new(move |c| {
            (overrides[c.call_name] == "off").then(|| OffReason::Disabled {
                setting: format!("skillOverrides.{} in ~/.claude/settings.json", c.call_name),
            })
        }),
        automatic: Box::new(move |c| {
            // Without a description, Claude Code uses the first line of the text. With broken
            // frontmatter it has nothing to match against.
            let m = c.manifest;
            let allowed = m.error.is_none() && !m.disable_model_invocation;
            allowed && manual[c.call_name] != "user-invocable-only"
        }),
    }
}

/// Plugins from a marketplace that `enabledPlugins` turns on, as (name, folder).
pub fn installed_plugins(env: &Env) -> Vec<(String, PathBuf)> {
    let root = env.home.join(".claude");
    let enabled = &env.json(&root.join("settings.json"))["enabledPlugins"];
    let installed = env.json(&root.join("plugins/installed_plugins.json"));
    let plugins = installed["plugins"].as_object().into_iter().flatten();
    plugins
        .filter(|(id, _)| enabled[id.as_str()] == true)
        .filter_map(|(id, installs)| {
            let install = installs.as_array()?.iter().find(|i| i["scope"] == "user")?;
            let name = id.split('@').next()?;
            Some((name.to_string(), install["installPath"].as_str()?.into()))
        })
        .collect()
}

/// Plugins from the claude.ai account. They are on unless `enabledPlugins` says `false`.
fn synced_plugins(env: &Env, settings: &Json) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    for account in folders(&env.home.join(".claude/plugins/synced")) {
        let manifest = env.json(&account.join("manifest.json"));
        for plugin in manifest["plugins"].as_array().into_iter().flatten() {
            let Some(folder) = plugin["name"].as_str() else {
                continue;
            };
            let dir = match plugin["generation"].as_u64() {
                Some(n) => account.join(format!("{folder}~g{n}")),
                None => account.join(folder),
            };
            let about = env.json(&dir.join(".claude-plugin/plugin.json"));
            let Some(name) = about["name"].as_str() else {
                continue;
            };
            if settings["enabledPlugins"][format!("{name}@synced")] != false {
                out.push((name.to_string(), dir));
            }
        }
    }
    out
}

fn folders(path: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    out.sort();
    out
}
