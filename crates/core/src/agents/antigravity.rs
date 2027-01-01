use super::{Collision, Profile, Source, by_name};
use crate::env::Env;
use crate::model::{OffReason, Scope};

pub fn profile(env: &Env) -> Profile {
    let root = env.home.join(".gemini");
    let mut sources: Vec<Source> = [
        root.join("antigravity-cli/skills"),
        root.join("skills"),
        root.join("config/skills"),
        env.home.join(".agents/skills"),
    ]
    .into_iter()
    .map(|p| Source::new(p, Scope::User))
    .collect();
    let bundled = root.join("antigravity-cli/builtin/skills");
    sources.push(Source::new(bundled, Scope::Bundled));
    // Antigravity docs (plugins.md) and `agy plugin install` from GitHub:
    // native plugins put their manifest in any of these three places.
    let manifests = [
        "plugin.json",
        ".antigravity-plugin/plugin.json",
        ".gemini-plugin/plugin.json",
    ];
    // Written by `agy plugin disable` and `agy plugin enable`.
    let config = env.json(&root.join("config/config.json"));
    let plugins = std::fs::read_dir(root.join("config/plugins"));
    for dir in plugins.into_iter().flatten().flatten().map(|e| e.path()) {
        let Some(manifest) = manifests.iter().map(|m| dir.join(m)).find(|p| p.is_file()) else {
            continue;
        };
        let about = env.json(&manifest);
        if let Some(name) = about["name"].as_str() {
            if config["plugins"][name]["enabled"] == false {
                continue;
            }
            let scope = Scope::Plugin(name.to_string());
            sources.push(Source::new(dir.join("skills"), scope));
        }
    }
    // The CLI loads its own two folders whatever this list says, and the documentation names only
    // folder names and paths, so plugins are left out here.
    let always = [root.join("antigravity-cli/skills"), root.join("skills")];
    let manifest = env.json(&root.join("config/skills.json"));
    let hidden = manifest["exclude"].as_array().into_iter().flatten();
    let hidden: Vec<String> = hidden
        .filter_map(|v| v.as_str())
        .map(str::to_lowercase)
        .collect();
    Profile {
        sources,
        collision: Collision::FirstWins,
        same_skill: by_name,
        named_by_folder: false,
        plugin_separator: ":",
        searches_inside_skills: false,
        off: Box::new(move |c| {
            let folder = c.path.file_name()?.to_string_lossy().to_lowercase();
            let skipped = matches!(c.scope, Scope::Plugin(_))
                || always.iter().any(|a| c.path.starts_with(a))
                || !hidden.contains(&folder);
            (!skipped).then(|| OffReason::Disabled {
                setting: "`exclude` in ~/.gemini/config/skills.json".into(),
            })
        }),
        automatic: Box::new(|c| c.manifest.description.is_some()),
    }
}
