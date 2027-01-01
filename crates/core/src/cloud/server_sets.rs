//! Manual exchange in a separate file, so an ordinary settings sync (including
//! older clients) cannot erase sets. Only the user-selected set is uploaded.
use std::collections::BTreeSet;

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};

use super::{github, personal, repo};
use crate::{AgentId, Env};

const FILE: &str = "server-sets.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Choice {
    agent: AgentId,
    name: String,
    identity: String,
    on: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Set {
    name: String,
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Upload {
    version: String,
    set: Set,
}

#[derive(Serialize)]
pub struct Snapshot {
    version: String,
    sets: Vec<Set>,
}

// Never accept transport details, arbitrary environment data, or paths.
fn label(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && name.len() <= 400
        && name.chars().count() <= 100
        && !name.chars().any(char::is_control)
        && !name.contains(['/', '\\', ':', '=', '?', '@'])
        && !personal::sensitive(name)
}

fn validate(sets: &[Set]) -> anyhow::Result<()> {
    let mut names = BTreeSet::new();
    for set in sets {
        ensure!(
            label(&set.name)
                && !set.name.eq_ignore_ascii_case("current switches")
                && names.insert(set.name.to_lowercase())
                && !set.choices.is_empty(),
            "Use unique set names with no credentials or paths."
        );
        let mut seen = BTreeSet::new();
        for choice in &set.choices {
            ensure!(
                label(&choice.name)
                    && seen.insert((choice.agent, &choice.name))
                    && choice.identity.len() == 64
                    && choice
                        .identity
                        .bytes()
                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()),
                "A server switch has an invalid name or fingerprint, or appears twice."
            );
        }
    }
    Ok(())
}

pub fn exchange(
    env: &Env,
    repository: &str,
    upload: Option<Upload>,
) -> anyhow::Result<Option<Snapshot>> {
    ensure!(
        repo(env)? == repository
            && format!("{}/nikothine-settings", github::login(env)?) == repository,
        "Your GitHub connection changed. Reconnect and compare again."
    );
    let remote = github::read_private(env, repository, FILE)?;
    let mut sets: Vec<Set> = serde_json::from_str(remote.text.as_deref().unwrap_or("[]"))
        .context("Could not read the saved sets on GitHub. Nothing changed.")?;
    validate(&sets)?;
    let Some(upload) = upload else {
        return Ok(Some(Snapshot {
            version: remote.version,
            sets,
        }));
    };
    ensure!(
        remote.version == upload.version,
        "The sets on GitHub changed. Compare again."
    );
    sets.retain(|other| other.name.to_lowercase() != upload.set.name.to_lowercase());
    sets.push(upload.set);
    validate(&sets)?;
    let contents = serde_json::to_string_pretty(&sets)?;
    ensure!(
        contents.len() <= 1_000_000,
        "The combined server sets exceed 1 MB."
    );
    github::write_private(
        env,
        repository,
        FILE,
        &remote.version,
        &contents,
        "Save an MCP server set",
    )?;
    Ok(None)
}

/// Only the desktop can attach user-selected server sets. Bind the original
/// setup bytes to a fresh export, then require the exact metadata-only suffix
/// produced by attachServerSets. Reject unknown keys and duplicate JSON fields.
pub fn reviewed_export(base: &str, reviewed: &str) -> bool {
    if base == reviewed {
        return true;
    }
    if reviewed.len() > crate::profiles::setup::LARGEST {
        return false;
    }
    let Some(prefix) = base.strip_suffix("\n}\n") else {
        return false;
    };
    let Some(raw) = reviewed
        .strip_prefix(prefix)
        .and_then(|text| text.strip_prefix(",\n  \"server_sets\": "))
        .and_then(|text| text.strip_suffix("\n}\n"))
    else {
        return false;
    };
    if raw.len() > 1_000_000 {
        return false;
    }
    let Ok(sets) = serde_json::from_str::<Vec<Set>>(raw) else {
        return false;
    };
    !sets.is_empty()
        && validate(&sets).is_ok()
        && serde_json::to_string(&sets).is_ok_and(|text| text == raw)
}

#[cfg(test)]
mod tests {
    use super::reviewed_export;

    #[test]
    fn only_the_reviewed_profile_and_exact_optional_set_fields_can_be_saved() {
        let source = "{\n  \"nikothine\": 1\n}\n";
        let out = format!(
            "{{\n  \"nikothine\": 1,\n  \"server_sets\": [{{\"name\":\"Writing\",\"choices\":[{{\"agent\":\"codex\",\"name\":\"docs\",\"identity\":\"{}\",\"on\":true}}]}}]\n}}\n",
            "a".repeat(64)
        );
        assert!(reviewed_export(source, source));
        assert!(reviewed_export(source, &out));
        assert!(!reviewed_export(source, &out.replace(": 1", ": 2")));
        assert!(!reviewed_export(
            source,
            &out.replace("true", "true,\"cmd\":\"extra\"")
        ));
        assert!(!reviewed_export(
            source,
            &out.replace("docs", "https://example.com")
        ));
    }
}
