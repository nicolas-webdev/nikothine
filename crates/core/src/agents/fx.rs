use std::path::PathBuf;

use super::{Collision, Profile, Source, by_folder_on_disk};
use crate::env::Env;
use crate::model::{OffReason, Scope};

/// Measured with fx 0.0.21 (`fx doctor skills --json`): fx reads only `~/.fx/skills` (without
/// following symlinks) and `~/.agents/skills`, not other agents' skill folders.
pub fn profile(env: &Env) -> Profile {
    let sources = vec![
        Source {
            follows_links: false,
            ..Source::new(env.home.join(".fx/skills"), Scope::User)
        },
        Source::new(env.home.join(".agents/skills"), Scope::User),
    ];
    let settings = env.json(&env.home.join(".fx/settings.json"));
    let extra = settings["skill_symlink_authorities"]
        .as_array()
        .into_iter()
        .flatten();
    let mut allowed: Vec<PathBuf> = extra
        .filter_map(|p| p.as_str())
        .map(PathBuf::from)
        .collect();
    allowed.push(env.home.clone());
    let allowed: Vec<PathBuf> = allowed
        .iter()
        .filter_map(|p| p.canonicalize().ok())
        .collect();
    Profile {
        sources,
        collision: Collision::FirstWins,
        same_skill: by_folder_on_disk,
        named_by_folder: false,
        plugin_separator: ":",
        searches_inside_skills: false,
        off: Box::new(move |c| {
            let target = c.path.canonicalize().ok()?;
            if !allowed.iter().any(|a| target.starts_with(a)) {
                return Some(OffReason::Excluded {
                    why: "fx does not follow a link that leaves your home folder".into(),
                });
            }
            let nameless = c.manifest.name.is_none() && !c.manifest.fields.is_empty();
            nameless.then(|| OffReason::Unreadable {
                why: "the frontmatter has no name".into(),
            })
        }),
        automatic: Box::new(|c| c.manifest.description.is_some()),
    }
}
