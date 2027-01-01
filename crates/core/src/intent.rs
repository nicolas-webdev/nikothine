//! Local desktop choices shared with the CLI. No settings, paths, names or
//! exclusion reasons are written. SSH helpers never access this store.
use crate::{AgentId, Env, Scan, Scope, Skill, Switch, hash::sha256_hex, repair::Fix, store};
use anyhow::ensure;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const FILE: &str = "skill-intent.json";

#[derive(Deserialize, Serialize, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum State {
    On,
    Off,
    Missing,
    Apart,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
struct Seen {
    agent: AgentId,
    has: State,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    version: String,
}

#[derive(Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct Choice {
    excluded: BTreeSet<AgentId>,
    seen: Vec<Seen>,
}

#[derive(Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct Choices(BTreeMap<String, Choice>);

fn valid(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|c| c.is_ascii_hexdigit())
}

impl Choices {
    pub fn read(env: &Env) -> anyhow::Result<Self> {
        ensure!(!env.over_ssh, "Choices are local only");
        Ok(store::read(env, FILE)?.unwrap_or_default())
    }

    pub fn save(env: &Env, choices: BTreeMap<String, Choice>) -> anyhow::Result<()> {
        ensure!(!env.over_ssh, "Choices are local only");
        let mut next = Self::default();
        for (name, choice) in choices {
            ensure!(
                choice
                    .seen
                    .iter()
                    .all(|s| s.version.is_empty() || s.version.split(',').all(valid)),
                "Invalid skill fingerprint"
            );
            next.0.insert(sha256_hex(name.as_bytes()), choice);
        }
        if Self::read(env)? != next {
            let _lock = store::lock(env)?;
            store::write(env, FILE, &next)?;
        }
        Ok(())
    }

    pub fn contains(&self, name: &str) -> bool {
        self.0.contains_key(&sha256_hex(name.as_bytes()))
    }

    pub fn excludes(&self, name: &str, agent: AgentId) -> bool {
        self.0
            .get(&sha256_hex(name.as_bytes()))
            .is_some_and(|c| c.excluded.contains(&agent))
    }

    pub fn decision(&self, scan: &Scan, skill: &Skill, fix: Option<&Fix>) -> Decision {
        let Some(choice) = self.0.get(&sha256_hex(skill.name.as_bytes())) else {
            return Decision::Open;
        };
        let protected = skill.cells.iter().any(|cell| {
            choice.excluded.contains(&cell.agent)
                && cell.entries.iter().any(|e| {
                    e.scope == Scope::User
                        && e.copy.is_some()
                        && !e.path.components().any(|part| part.as_os_str() == ".trash")
                })
        });
        if !scan.problems.is_empty() && (protected || !choice.seen.is_empty()) {
            return Decision::Review;
        }
        let Some(current) = snapshot(scan, skill, fix) else {
            return Decision::Review;
        };
        let included = current
            .iter()
            .filter(|s| !choice.excluded.contains(&s.agent));
        let versions = included
            .clone()
            .flat_map(|s| s.version.split(','))
            .filter(|v| !v.is_empty())
            .collect::<BTreeSet<_>>();
        if protected && versions.len() < 2 {
            return Decision::Held;
        }
        if !choice.seen.is_empty()
            && included.clone().all(|s| {
                choice.seen.iter().any(|old| {
                    old.agent == s.agent
                        && old.has == s.has
                        && (fix.is_none() || old.version == s.version)
                })
            })
        {
            return Decision::Held;
        }
        if protected {
            Decision::Review
        } else {
            Decision::Open
        }
    }
}

/// Review remains a finding, but an all-copies repair would touch a protected folder.
#[derive(PartialEq, Eq, Debug)]
pub enum Decision {
    Open,
    Held,
    Review,
}

// Keep this in step with skillSpread and loadedCopies in sync.ts. A missing
// whole-folder fingerprint cannot establish that a kept difference is unchanged.
fn snapshot(scan: &Scan, skill: &Skill, fix: Option<&Fix>) -> Option<Vec<Seen>> {
    let ignores = |id| matches!(id, AgentId::Codex | AgentId::Antigravity | AgentId::Fx);
    let invoke_only = skill
        .cells
        .iter()
        .any(|c| !ignores(c.agent) && !c.entries.is_empty())
        && skill
            .cells
            .iter()
            .flat_map(|c| &c.entries)
            .filter_map(|e| scan.copy(e.copy.as_ref()?))
            .any(|copy| copy.manifest.disable_model_invocation);
    skill
        .cells
        .iter()
        .map(|cell| {
            let mut versions = Vec::new();
            if let Some(fix) = fix {
                for e in cell
                    .entries
                    .iter()
                    .filter(|e| e.is_loaded() && e.scope == Scope::User)
                {
                    if let Some(id) = &e.copy {
                        versions.push(fix.versions.as_ref()?.get(id)?.as_str());
                    }
                }
            }
            versions.sort_unstable();
            let has = if cell.entries.iter().any(|e| e.is_loaded()) {
                State::On
            } else if !cell.entries.is_empty() || matches!(cell.switch, Switch::Off) {
                State::Off
            } else if invoke_only && ignores(cell.agent) {
                State::Apart
            } else {
                State::Missing
            };
            Some(Seen {
                agent: cell.agent,
                has,
                version: versions.join(","),
            })
        })
        .collect()
}

pub(crate) type Difference = (String, Vec<(AgentId, String, String)>);

pub(crate) fn difference(scan: &Scan, skill: &Skill, fix: &Fix) -> Option<Difference> {
    let cells = snapshot(scan, skill, Some(fix))?
        .into_iter()
        .map(|s| {
            let state = match s.has {
                State::On => "on",
                State::Off => "off",
                State::Missing => "missing",
                State::Apart => "apart",
            };
            (s.agent, state.to_owned(), s.version)
        })
        .collect();
    Some((sha256_hex(skill.name.as_bytes()), cells))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{instructions::instructions, repair, scan};
    use std::fs;

    fn fixture() -> (tempfile::TempDir, Env) {
        let home = tempfile::tempdir().unwrap();
        let env = Env::new(home.path().canonicalize().unwrap(), vec![]);
        for agent in ["claude", "codex", "grok"] {
            let dir = env.home.join(format!(".{agent}/skills/notes"));
            fs::create_dir_all(&dir).unwrap();
            fs::write(
                dir.join("SKILL.md"),
                format!("---\nname: notes\ndescription: d\n---\n{agent}\n"),
            )
            .unwrap();
        }
        (home, env)
    }

    fn current(env: &Env) -> (Scan, Fix) {
        let found = scan(env);
        let fix = repair::fixes(env, &found, &instructions(env, &found, None))
            .into_iter()
            .find(|f| f.id == "out-of-sync")
            .unwrap();
        (found, fix)
    }

    #[test]
    fn choices_are_local_redacted_and_match_whole_folders() {
        let (_home, mut env) = fixture();
        let (found, fix) = current(&env);
        let skill = &found.skills[0];
        let choice = Choice {
            excluded: BTreeSet::new(),
            seen: snapshot(&found, skill, Some(&fix)).unwrap(),
        };
        Choices::save(&env, BTreeMap::from([("notes".to_owned(), choice)])).unwrap();
        let saved = Choices::read(&env).unwrap();
        let bytes = fs::read_to_string(crate::store::folder(&env).join(FILE)).unwrap();
        assert!(!bytes.contains("notes") && !bytes.contains('/') && !bytes.contains("description"));
        assert_eq!(saved.decision(&found, skill, Some(&fix)), Decision::Held);
        fs::write(env.home.join(".codex/skills/notes/tool.txt"), "changed").unwrap();
        let (changed, edited) = current(&env);
        assert_eq!(
            saved.decision(&changed, &changed.skills[0], Some(&edited)),
            Decision::Open
        );
        env.over_ssh = true;
        assert!(Choices::read(&env).is_err());
        assert!(Choices::save(&env, BTreeMap::new()).is_err());
    }

    #[test]
    fn remote_health_is_redacted_and_changes_when_only_a_support_file_changes() {
        let (_home, mut env) = fixture();
        env.over_ssh = true;
        let read = || {
            crate::machine::Machine::default()
                .answer(&env, crate::machine::Request::Health { places: vec![] })
                .unwrap()
        };
        let first = read();
        let text = first.to_string();
        assert!(!text.contains("notes") && !text.contains('/') && !text.contains("description"));
        let keys = first["differences"].as_object().unwrap();
        assert_eq!(keys.len(), 1);
        let (key, evidence) = keys.iter().next().unwrap();
        assert_eq!(evidence[0], sha256_hex(b"notes"));
        assert!(
            first["findings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|k| k == key)
        );
        fs::write(env.home.join(".codex/skills/notes/tool.txt"), "new").unwrap();
        let next = read();
        assert_ne!(first["findings"], next["findings"]);
    }

    #[test]
    fn excluded_agents_protect_their_copy_without_hiding_other_differences() {
        let (_home, env) = fixture();
        let (found, fix) = current(&env);
        let mut choice = Choice::default();
        choice.excluded.insert(AgentId::Codex);
        let mut saved = Choices::default();
        let key = sha256_hex(b"notes");
        saved.0.insert(key.clone(), choice);
        assert_eq!(
            saved.decision(&found, &found.skills[0], Some(&fix)),
            Decision::Review
        );
        saved
            .0
            .get_mut(&key)
            .unwrap()
            .excluded
            .insert(AgentId::Grok);
        assert_eq!(
            saved.decision(&found, &found.skills[0], Some(&fix)),
            Decision::Held
        );
        let mut uncertain = fix;
        uncertain.versions = None;
        assert_eq!(
            saved.decision(&found, &found.skills[0], Some(&uncertain)),
            Decision::Review
        );
    }
}
