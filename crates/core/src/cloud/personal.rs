use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::ErrorKind;
use std::os::unix::fs::MetadataExt;
use std::sync::LazyLock;
use std::time::SystemTime;

use anyhow::{Context, ensure};
use regex::Regex;
use serde::{Deserialize, Serialize};

use super::{Cloud, Merge, SyncStep, Thing, Way, hash, step};
use crate::instructions::{Reach, instructions as discover};
use crate::profiles::setup;
use crate::repair::Edit;
use crate::{AgentId, Env, Scan, store};

pub(super) fn sensitive(text: &str) -> bool {
    static CREDENTIAL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r#"(?i)(?:password|passwd|secret|token|api[ _-]?key|authorization|cookie|private[ _-]?key)[\w-]*["']?\s*[:=]\s*\S"#,
            r"|\b(?:basic|bearer)\s+\S+|://[^\s/]+@|https?://\S+\?\S+=",
        )).unwrap()
    });
    setup::secret_line(text).is_some() || CREDENTIAL.is_match(text)
}

fn simple(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name.len() <= 100
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
        && !sensitive(name)
}

// A repository may name only the standard personal files in instructions/sources.rs.
// Never follow an import, a repository path or a custom directory from agent settings.
pub(super) fn allowed(name: &str) -> bool {
    match name {
        ".agents/AGENTS.md"
        | ".codex/AGENTS.md"
        | ".codex/AGENTS.override.md"
        | ".config/opencode/AGENTS.md"
        | ".fx/AGENTS.md"
        | ".gemini/AGENTS.md"
        | ".gemini/GEMINI.md"
        | ".gemini/config/AGENTS.md"
        | ".gemini/config/GEMINI.md" => true,
        _ => {
            if let Some((dir, file)) = name.split_once('/')
                && matches!(dir, ".grok" | ".claude" | ".cursor")
                && matches!(
                    file.to_ascii_lowercase().as_str(),
                    "agents.md" | "agent.md" | "claude.md" | "claude.local.md"
                )
            {
                return true;
            }
            [
                ".claude/rules/",
                ".grok/rules/",
                ".cursor/rules/",
                ".gemini/config/rules/",
            ]
            .iter()
            .any(|prefix| {
                name.strip_prefix(prefix).is_some_and(|rest| {
                    (rest.ends_with(".md")
                        || (*prefix == ".cursor/rules/" && rest.ends_with(".mdc")))
                        && rest.split('/').all(simple)
                        && (!rest.contains('/') || *prefix == ".claude/rules/")
                })
            })
        }
    }
}

pub(super) fn safe_text(text: &str) -> bool {
    text.len() <= 512 * 1024 && !text.contains('\0') && !sensitive(text)
}

pub(super) fn local(env: &Env, name: &str) -> anyhow::Result<Option<String>> {
    ensure!(
        !crate::installer::Managed::load(env).instruction(env, name),
        "managed by an installer"
    );
    let mut path = env.home.clone();
    for part in name.split('/') {
        path.push(part);
        let info = match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            result => result.context("cannot check the file")?,
        };
        ensure!(!info.is_symlink(), "a link");
        if path == env.home.join(name) {
            ensure!(info.is_file() && info.nlink() == 1, "not a personal file");
            ensure!(info.len() <= 512 * 1024, "over 512 KB");
        } else {
            ensure!(
                info.is_dir() && !path.join(".git").try_exists()?,
                "has its own repository"
            );
        }
    }
    let text = fs::read_to_string(path).context("cannot read the text")?;
    ensure!(safe_text(&text), "may contain a credential");
    Ok(Some(text))
}

pub(super) fn instructions(
    env: &Env,
    scan: &Scan,
    merge: &mut Merge,
    cloud: &mut Cloud,
    edits: &mut Vec<Edit>,
    left_out: &mut Vec<String>,
) -> anyhow::Result<()> {
    let found = discover(env, scan, None);
    let files = found
        .agents
        .iter()
        .flat_map(|a| &a.files)
        .filter(|f| f.reach == Reach::EveryProject && f.imported_by.is_none())
        .filter_map(|f| f.path.strip_prefix(&env.home).ok()?.to_str())
        .filter(|name| allowed(name))
        .map(String::from);
    let mut names: BTreeSet<_> = files
        .chain(merge.known("instruction/"))
        .chain(cloud.instructions.keys().cloned())
        .collect();
    if env.home.join(".agents/AGENTS.md").is_file() {
        names.insert(".agents/AGENTS.md".into());
    }
    let mut counts = BTreeMap::new();
    for name in &names {
        *counts.entry(name.to_ascii_lowercase()).or_insert(0) += 1;
    }
    for name in names {
        ensure!(allowed(&name), "invalid instruction path");
        if counts[&name.to_ascii_lowercase()] > 1 {
            left_out.push(format!("{name}: two paths differ only in case"));
            continue;
        }
        let mine = match local(env, &name) {
            Ok(value) => value,
            Err(why) => {
                left_out.push(format!("{name}: {why}"));
                continue;
            }
        };
        let other = cloud.instructions.get(&name);
        match merge.one(
            Thing::Instruction,
            (&name, &name),
            mine.as_ref(),
            other,
            |_, _| Vec::new(),
            |_| true,
        )? {
            Way::Up(Some(text)) => {
                cloud.instructions.insert(name, text);
            }
            Way::Up(None) => {
                cloud.instructions.remove(&name);
            }
            Way::Down(value) => {
                let path = env.home.join(&name);
                match value {
                    Some(text) => edits.extend(Edit::write(env, &path, text)?),
                    None => edits.push(Edit::remove_instruction(env, &path)?),
                }
            }
            Way::Same | Way::Conflict => {}
        }
    }
    Ok(())
}

/// A random-looking local identifier keeps hostnames and home paths out of Git.
pub(super) fn machine_id(env: &Env) -> anyhow::Result<String> {
    const ID: &str = "inventory-id.json";
    if let Some(id) = store::read::<String>(env, ID)? {
        ensure!(valid_id(&id), "invalid inventory ID");
        return Ok(id);
    }
    let id = hash(&(SystemTime::now(), std::process::id()))?[..12].to_string();
    store::write(env, ID, &id)?;
    Ok(id)
}

fn valid_id(id: &str) -> bool {
    id.len() == 12 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(deny_unknown_fields)]
pub struct Listing {
    pub agent: AgentId,
    pub name: String,
    pub on: Option<bool>,
}

pub(super) fn validate(cloud: &Cloud) -> anyhow::Result<()> {
    ensure!(
        cloud.nikothine == super::VERSION
            || (cloud.instructions.is_empty() && cloud.mcp.is_empty()),
        "the settings file needs version 2"
    );
    ensure!(
        cloud.instructions.len() <= setup::FILES
            && cloud
                .instructions
                .iter()
                .all(|(key, text)| allowed(key) && safe_text(text)),
        "unsafe instruction file on GitHub"
    );
    ensure!(
        cloud
            .mcp
            .iter()
            .all(|(id, entries)| valid_id(id) && entries.iter().all(|entry| simple(&entry.name))),
        "invalid MCP list on GitHub"
    );
    Ok(())
}

pub(super) fn inventory(
    scan: &Scan,
    id: &str,
    cloud: &mut Cloud,
    up: &mut Vec<SyncStep>,
    left_out: &mut Vec<String>,
) {
    let mut list = BTreeSet::new();
    for place in scan.servers.iter().flat_map(|s| &s.places) {
        if !simple(&place.name) {
            left_out.push("An MCP server has an unsafe name. Its list stays unchanged.".into());
            return;
        }
        list.insert(Listing {
            agent: place.agent,
            name: place.name.clone(),
            on: place.on,
        });
    }
    let old: BTreeSet<_> = cloud.mcp.get(id).into_iter().flatten().cloned().collect();
    if list == old {
        return;
    }
    for entry in old.symmetric_difference(&list) {
        let adding = list.contains(entry);
        let name = format!(
            "{} · {} ({})",
            entry.agent.name(),
            entry.name,
            match entry.on {
                Some(true) => "on",
                Some(false) => "off",
                None => "unknown",
            }
        );
        up.push(SyncStep {
            key: format!("mcp/{id}/{name}"),
            name,
            thing: Thing::Mcp,
            step: step(!adding, adding),
            parts: Vec::new(),
            undone: false,
        });
    }
    cloud.mcp.insert(id.into(), list.into_iter().collect());
}
