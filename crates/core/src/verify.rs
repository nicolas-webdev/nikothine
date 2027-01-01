//! Compares the scan with what each agent says it loads.

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use anyhow::{Context, bail};
use serde::Serialize;
use serde_json::Value as Json;

use crate::env::Env;
use crate::instructions::{InstructionFile, instructions};
use crate::model::*;

const TIMEOUT: Duration = Duration::from_secs(30);

/// What a report can prove.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Covers {
    AllSkills,
    PluginSkills,
    /// The report names plugin folders and not the skills in them.
    PluginFolders,
    /// The instruction files for every project.
    Instructions,
}

#[derive(Clone, Debug)]
pub struct Report {
    pub covers: Covers,
    /// The agent leaves out skills that only you can start.
    pub automatic_only: bool,
    pub items: Vec<Item>,
    pub instructions: Option<InstructionReport>,
}

#[derive(Clone, Debug)]
pub enum InstructionReport {
    /// Path and size of each file.
    Files(Vec<(PathBuf, usize)>),
    /// What the model gets, as one text.
    Text(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item {
    pub name: String,
    /// `None` when the report gives no path.
    pub path: Option<PathBuf>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum Check {
    /// This agent has no command that lists its skills.
    NoReport,
    Failed {
        error: String,
    },
    Compared {
        skills: Comparison,
        instructions: Option<Comparison>,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct Comparison {
    pub covers: Covers,
    pub matched: usize,
    /// Differences with a known cause, such as a skill compiled into the agent.
    pub explained: Vec<Difference>,
    pub unexplained: Vec<Difference>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Difference {
    pub name: String,
    pub path: Option<PathBuf>,
    pub what: String,
}

pub fn verify(env: &Env, scan: &Scan) -> Vec<(AgentId, Check)> {
    let files = instructions(env, scan, None);
    std::thread::scope(|threads| {
        let running: Vec<_> = scan
            .agents
            .iter()
            .map(|agent| {
                let home = env.home.as_path();
                (agent.id, threads.spawn(move || fetch(agent, home)))
            })
            .collect();
        running
            .into_iter()
            .map(|(id, thread)| {
                let check = match thread.join() {
                    Ok(Ok(Some(report))) => {
                        let ours = files.agents.iter().find(|a| a.agent == id);
                        let theirs = report.instructions.as_ref();
                        Check::Compared {
                            skills: compare(scan, id, &report),
                            instructions: ours
                                .zip(theirs)
                                .map(|(ours, theirs)| compare_instructions(&ours.files, theirs)),
                        }
                    }
                    Ok(Ok(None)) => Check::NoReport,
                    Ok(Err(e)) => Check::Failed {
                        error: format!("{e:#}"),
                    },
                    Err(_) => Check::Failed {
                        error: "the check stopped unexpectedly".into(),
                    },
                };
                (id, check)
            })
            .collect()
    })
}

type ParseReport = fn(&Json) -> anyhow::Result<Report>;

fn fetch(agent: &Agent, home: &Path) -> anyhow::Result<Option<Report>> {
    let (args, parse): (&[&str], ParseReport) = match agent.id {
        AgentId::ClaudeCode => (&["plugin", "list", "--json"], claude_report),
        AgentId::Codex => (&["debug", "prompt-input", "hello"], codex_report),
        AgentId::Grok => (&["inspect", "--json"], grok_report),
        AgentId::OpenCode => (&["api", "get", "/api/skill"], opencode_report),
        AgentId::Antigravity => (&["plugin", "list", "--json"], antigravity_report),
        AgentId::Fx => return Ok(None),
    };
    let binary = agent
        .binary
        .as_deref()
        .context("the command is not installed")?;
    let command = format!("{} {}", agent.id.command(), args.join(" "));
    let text = run(binary, args, home).with_context(|| command.clone())?;
    let json = serde_json::from_str(&text).with_context(|| format!("reading `{command}`"))?;
    parse(&json).with_context(|| command).map(Some)
}

fn run(binary: &Path, args: &[&str], cwd: &Path) -> anyhow::Result<String> {
    let mut child = Command::new(binary)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut stdout = child.stdout.take().context("no output")?;
    let (done, result) = mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let read = stdout.read_to_string(&mut text).map(|_| text);
        let _ = done.send(read);
    });
    let Ok(text) = result.recv_timeout(TIMEOUT) else {
        let _ = child.kill();
        let _ = child.wait();
        bail!("no answer after {} seconds", TIMEOUT.as_secs());
    };
    let status = child.wait()?;
    if !status.success() {
        bail!("stopped with {status}");
    }
    Ok(text?)
}

fn compare(scan: &Scan, agent: AgentId, report: &Report) -> Comparison {
    if report.covers == Covers::PluginFolders {
        return compare_plugins(scan, agent, report);
    }
    let mut expected: BTreeMap<PathBuf, &Entry> = BTreeMap::new();
    for entry in scan.entries(agent).filter(|e| e.is_loaded()) {
        let plugin = matches!(entry.scope, Scope::Plugin(_));
        if plugin || report.covers == Covers::AllSkills {
            expected.insert(entry.copy.clone().unwrap_or(entry.path.clone()), entry);
        }
    }
    // Measured with OpenCode 2.6.7: a skill with a `deny` rule stays in `/api/skill`, and a session
    // does not get it.
    let is_denied = |e: &&Entry| matches!(e.load, Load::Off(OffReason::Disabled { .. }));
    let denied = scan.entries(agent).filter(is_denied);
    let denied: BTreeSet<&str> = denied.map(|e| e.call_name.as_str()).collect();
    let mut out = Comparison {
        covers: report.covers,
        matched: 0,
        explained: Vec::new(),
        unexplained: Vec::new(),
    };
    for item in &report.items {
        let built_in = item
            .path
            .as_ref()
            .is_some_and(|p| p.to_string_lossy().contains("://"));
        if built_in {
            out.explained.push(Difference {
                name: item.name.clone(),
                path: item.path.clone(),
                what: "built into the agent, so there is no file to scan".into(),
            });
            continue;
        }
        let key = match &item.path {
            Some(path) => path.canonicalize().ok(),
            None => expected
                .iter()
                .find(|(_, e)| e.call_name == item.name)
                .map(|(key, _)| key.clone()),
        };
        if agent == AgentId::OpenCode && denied.contains(&item.name.as_str()) {
            out.explained.push(Difference {
                name: item.name.clone(),
                path: item.path.clone(),
                what: "OpenCode lists it and hides it from the model".into(),
            });
            continue;
        }
        let Some(entry) = key.and_then(|key| expected.remove(&key)) else {
            out.unexplained.push(Difference {
                name: item.name.clone(),
                path: item.path.clone(),
                what: "the agent loads it, nikothine says it does not".into(),
            });
            continue;
        };
        let plain = match &entry.scope {
            Scope::Plugin(plugin) => entry.call_name.get(plugin.len() + 1..),
            _ => None,
        };
        if entry.call_name == item.name || plain == Some(&item.name) {
            out.matched += 1;
        } else {
            out.unexplained.push(Difference {
                name: item.name.clone(),
                path: item.path.clone(),
                what: format!("nikothine calls it {}", entry.call_name),
            });
        }
    }
    for entry in expected.into_values() {
        let difference = |what: &str| Difference {
            name: entry.call_name.clone(),
            path: Some(entry.path.clone()),
            what: what.into(),
        };
        if report.automatic_only && !entry.automatic {
            let what = "only you can start it, so the agent leaves it off its list";
            out.explained.push(difference(what));
        } else {
            let what = "nikothine says it loads, the agent does not list it";
            out.unexplained.push(difference(what));
        }
    }
    out
}

fn compare_plugins(scan: &Scan, agent: AgentId, report: &Report) -> Comparison {
    let roots = scan
        .agents
        .iter()
        .filter(|a| a.id == agent)
        .flat_map(|a| &a.roots);
    let mut expected: BTreeMap<PathBuf, String> = roots
        .filter_map(|root| match &root.scope {
            Scope::Plugin(name) => Some((root.path.parent()?.to_path_buf(), name.clone())),
            _ => None,
        })
        .collect();
    let mut out = Comparison {
        covers: report.covers,
        matched: 0,
        explained: Vec::new(),
        unexplained: Vec::new(),
    };
    for item in &report.items {
        // Claude Code plugin list --json can report an enabled
        // @synced plugin with an empty installPath. Only accept a unique account copy.
        let known = if item.path.is_none() {
            let mut candidates = expected.iter().filter(|(path, name)| {
                **name == item.name
                    && path
                        .ancestors()
                        .any(|p| p.ends_with(".claude/plugins/synced"))
            });
            let first = candidates.next().map(|(path, _)| path.clone());
            if candidates.next().is_none() {
                first.and_then(|path| expected.remove(&path))
            } else {
                None
            }
        } else {
            item.path.as_ref().and_then(|p| expected.remove(p))
        };
        let has_skills = item
            .path
            .as_ref()
            .is_some_and(|p| p.join("skills").is_dir());
        if known.is_some_and(|name| name == item.name) {
            out.matched += 1;
        } else if has_skills {
            out.unexplained.push(Difference {
                name: item.name.clone(),
                path: item.path.clone(),
                what: "the agent has this plugin on, nikothine does not".into(),
            });
        }
    }
    out.unexplained
        .extend(expected.into_iter().map(|(path, name)| Difference {
            name,
            path: Some(path),
            what: "nikothine has this plugin on, the agent does not".into(),
        }));
    out
}

fn compare_instructions(ours: &[InstructionFile], theirs: &InstructionReport) -> Comparison {
    let mut out = Comparison {
        covers: Covers::Instructions,
        matched: 0,
        explained: Vec::new(),
        unexplained: Vec::new(),
    };
    let ours: Vec<&InstructionFile> = ours.iter().filter(|f| f.load == Load::Loaded).collect();
    let difference = |path: &Path, what: &str| Difference {
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path: Some(path.to_path_buf()),
        what: what.into(),
    };
    match theirs {
        InstructionReport::Files(files) => {
            // Grok writes `Agents.md` for `AGENTS.md` on a disk that ignores case.
            let key = |p: &Path| p.to_string_lossy().to_lowercase();
            for file in &ours {
                match files.iter().find(|(p, _)| key(p) == key(&file.path)) {
                    Some((_, bytes)) if *bytes == file.bytes => out.matched += 1,
                    Some(_) => {
                        let what = "the agent reports another size";
                        out.unexplained.push(difference(&file.path, what));
                    }
                    None => {
                        let what = "nikothine says the agent reads it, the agent does not list it";
                        out.unexplained.push(difference(&file.path, what));
                    }
                }
            }
            for (path, _) in files {
                if !ours.iter().any(|f| key(&f.path) == key(path)) {
                    let what = "the agent reads it, nikothine says it does not";
                    out.unexplained.push(difference(path, what));
                }
            }
        }
        InstructionReport::Text(text) => {
            let mut rest = text.clone();
            for file in &ours {
                let body = file.text.trim();
                if rest.contains(body) {
                    rest = rest.replacen(body, "", 1);
                    out.matched += 1;
                } else {
                    let what = "its text is not in what the agent gives its model";
                    out.unexplained.push(difference(&file.path, what));
                }
            }
            if !rest.replace("--- project-doc ---", "").trim().is_empty() {
                out.unexplained.push(Difference {
                    name: "more text".into(),
                    path: None,
                    what: "the agent gives its model text from no file nikothine knows".into(),
                });
            }
        }
    }
    out
}

fn claude_report(json: &Json) -> anyhow::Result<Report> {
    let plugins = json.as_array().context("expected a list of plugins")?;
    let items = plugins
        .iter()
        .filter(|p| p["enabled"] == true)
        .filter_map(|p| {
            Some(Item {
                name: p["id"].as_str()?.split('@').next()?.to_string(),
                path: match p["installPath"].as_str()? {
                    "" if p["id"].as_str()?.ends_with("@synced") => None,
                    path => Some(path.into()),
                },
            })
        })
        .collect();
    Ok(Report {
        covers: Covers::PluginFolders,
        automatic_only: false,
        items,
        instructions: None,
    })
}

/// The list is part of the prompt: roots as "- `r1` = `/path`", then "- name: (file: r1/x/SKILL.md)".
/// A description may stand between the name and the bracket.
fn codex_report(json: &Json) -> anyhow::Result<Report> {
    let mut texts = Vec::new();
    collect_texts(json, &mut texts);
    let text = texts
        .into_iter()
        .find(|t| t.contains("### Skill roots"))
        .context("the prompt has no list of skills")?;
    let mut roots = BTreeMap::new();
    let mut items = Vec::new();
    for line in text.lines().filter_map(|l| l.strip_prefix("- ")) {
        if let Some((key, path)) = line.split_once("` = `") {
            roots.insert(key.trim_start_matches('`'), path.trim_end_matches('`'));
        } else if let Some((head, file)) = line.rsplit_once("(file: ") {
            let Some((root, rest)) = file.trim_end_matches(')').split_once('/') else {
                continue;
            };
            let root = roots
                .get(root)
                .with_context(|| format!("unknown root {root}"))?;
            let name = head.split(": ").next().unwrap_or(head);
            items.push(Item {
                name: name.trim_end_matches([':', ' ']).to_string(),
                path: skill_folder(&Path::new(root).join(rest)),
            });
        }
    }
    let mut report = not_empty(items, true)?;
    let mut texts = Vec::new();
    collect_texts(json, &mut texts);
    let given = texts.iter().find_map(|t| {
        let rest = t.strip_prefix("# AGENTS.md instructions")?;
        rest.split_once("<INSTRUCTIONS>")?
            .1
            .rsplit_once("</INSTRUCTIONS>")
    });
    let given = given.map(|(text, _)| text.to_string()).unwrap_or_default();
    report.instructions = Some(InstructionReport::Text(given));
    Ok(report)
}

fn grok_report(json: &Json) -> anyhow::Result<Report> {
    let skills = json["skills"]
        .as_array()
        .context("the report has no skills")?;
    let items = skills
        .iter()
        .filter(|s| s["disabled"] != true)
        .filter_map(|s| {
            Some(Item {
                name: s["name"].as_str()?.to_string(),
                path: skill_folder(Path::new(s["source"]["path"].as_str()?)),
            })
        })
        .collect();
    let mut report = not_empty(items, false)?;
    let files = json["projectInstructions"].as_array().into_iter().flatten();
    // It also lists the files that a `compat` setting turns off.
    let files = files.filter(|f| f["compatibilityStatus"] != "disabled");
    let files = files.filter_map(|f| {
        let bytes = usize::try_from(f["sizeBytes"].as_u64()?).ok()?;
        Some((PathBuf::from(f["path"].as_str()?), bytes))
    });
    report.instructions = Some(InstructionReport::Files(files.collect()));
    Ok(report)
}

fn opencode_report(json: &Json) -> anyhow::Result<Report> {
    let skills = json["data"]
        .as_array()
        .context("the report has no skills")?;
    let items = skills
        .iter()
        .filter_map(|s| {
            Some(Item {
                name: s["id"].as_str()?.to_string(),
                path: skill_folder(Path::new(s["path"].as_str()?)),
            })
        })
        .collect();
    not_empty(items, false)
}

fn antigravity_report(json: &Json) -> anyhow::Result<Report> {
    let plugins = json.as_array().context("expected a list of plugins")?;
    let mut items = Vec::new();
    for plugin in plugins.iter().filter(|p| p["enabled"] == true) {
        let name = plugin["name"].as_str().context("a plugin has no name")?;
        for skill in plugin["skills"].as_array().into_iter().flatten() {
            items.push(Item {
                name: format!("{name}:{}", skill.as_str().unwrap_or_default()),
                path: None,
            });
        }
    }
    Ok(Report {
        covers: Covers::PluginSkills,
        automatic_only: false,
        items,
        instructions: None,
    })
}

/// OpenCode answers with an empty list while its server is still starting.
fn not_empty(items: Vec<Item>, automatic_only: bool) -> anyhow::Result<Report> {
    if items.is_empty() {
        bail!("the list of skills is empty");
    }
    Ok(Report {
        covers: Covers::AllSkills,
        automatic_only,
        items,
        instructions: None,
    })
}

fn skill_folder(file: &Path) -> Option<PathBuf> {
    file.parent().map(Path::to_path_buf)
}

fn collect_texts<'a>(json: &'a Json, out: &mut Vec<&'a str>) {
    match json {
        Json::String(s) => out.push(s),
        Json::Array(a) => a.iter().for_each(|v| collect_texts(v, out)),
        Json::Object(o) => o.values().for_each(|v| collect_texts(v, out)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn empty_synced_paths_require_one_matching_account_root() {
        let home = tempfile::tempdir().unwrap();
        let mut scan = scan_of(home.path());
        let agent = &mut scan.agents[0];
        agent.id = AgentId::ClaudeCode;
        let root = |dir: &str| crate::model::Root {
            path: home.path().join(dir),
            scope: Scope::Plugin("vercel".into()),
        };
        agent.roots = vec![root(".claude/plugins/synced/account/a/skills")];
        let check = |scan: &Scan, id: &str, path: &str| {
            let report =
                claude_report(&json!([{"enabled":true,"id":id,"installPath":path}])).unwrap();
            compare_plugins(scan, AgentId::ClaudeCode, &report).matched
        };
        assert_eq!(check(&scan, "vercel@synced", ""), 1);
        assert_eq!(check(&scan, "other@synced", ""), 0);
        assert_eq!(check(&scan, "vercel@store", ""), 0);
        assert_eq!(check(&scan, "vercel@synced", "/elsewhere"), 0);
        scan.agents[0]
            .roots
            .push(root(".claude/plugins/synced/account/b/skills"));
        assert_eq!(check(&scan, "vercel@synced", ""), 0);
    }

    fn scan_of(home: &Path) -> Scan {
        for name in ["a", "b"] {
            let dir = home.join(".codex/skills").join(name);
            std::fs::create_dir_all(&dir).unwrap();
            let text = format!("---\nname: {name}\ndescription: d\n---\n");
            std::fs::write(dir.join("SKILL.md"), text).unwrap();
        }
        crate::scan(&Env::new(home, Vec::new()))
    }

    fn prompt(home: &Path, entries: &str) -> Json {
        let root = home.join(".codex/skills");
        let text = format!(
            "### Skill roots\n- `r0` = `{}`\n### Available skills\n{entries}",
            root.display()
        );
        json!([{ "content": [{ "text": text }] }])
    }

    #[test]
    fn a_matching_report_has_no_differences() {
        let home = tempfile::tempdir().unwrap();
        let scan = scan_of(home.path());
        let list = "- a: (file: r0/a/SKILL.md)\n- b: Does b: well. (file: r0/b/SKILL.md)\n";
        let report = codex_report(&prompt(home.path(), list)).unwrap();
        let result = compare(&scan, AgentId::Codex, &report);
        assert_eq!((result.matched, result.unexplained), (2, vec![]));
    }

    #[test]
    fn missing_extra_and_renamed_skills_are_differences() {
        let home = tempfile::tempdir().unwrap();
        let scan = scan_of(home.path());
        let list = "- z: (file: r0/a/SKILL.md)\n- c: (file: r0/c/SKILL.md)\n";
        let report = codex_report(&prompt(home.path(), list)).unwrap();
        let result = compare(&scan, AgentId::Codex, &report);
        let names: Vec<_> = result.unexplained.iter().map(|d| d.name.as_str()).collect();
        assert_eq!((result.matched, names), (0, vec!["z", "c", "b"]));
    }

    #[test]
    fn an_empty_report_is_a_failure_and_not_a_match() {
        assert!(opencode_report(&json!({ "data": [] })).is_err());
        assert!(grok_report(&json!({})).is_err());
    }
}
