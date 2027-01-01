//! Changes that someone else proposed, such as an agent you asked. They get the same preview, check
//! and undo as every other change.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};

use super::change::{self, Edit, Label, Receipt, undo};
use super::control::{loads, switch_file, switch_text};
use super::read;
use crate::env::Env;
use crate::instructions::Instructions;
use crate::model::{AgentId, Owner, Scan, SkillCopy, Switch};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "do", rename_all = "snake_case")]
pub enum Step {
    /// Replaces text that stands in the file exactly once.
    Replace {
        path: PathBuf,
        find: String,
        replace: String,
    },
    Switch {
        skill: String,
        agent: AgentId,
        on: bool,
    },
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Plan {
    /// The steps that nikothine can make.
    pub steps: Vec<Step>,
    /// Why it cannot make the others.
    pub refused: Vec<String>,
    pub edits: Vec<Edit>,
    pub stamp: String,
}

/// The skill whose `SKILL.md` this is.
pub(crate) fn copy_at<'a>(scan: &'a Scan, path: &Path) -> Option<&'a SkillCopy> {
    let mut copies = scan.copies.iter();
    copies.find(|c| c.id.join("SKILL.md") == path)
}

/// `Err` says who else writes the file, or that nikothine does not know it.
pub(crate) fn editable(
    scan: &Scan,
    instructions: &Instructions,
    path: &Path,
) -> anyhow::Result<()> {
    let mut files = instructions.agents.iter().flat_map(|a| &a.files);
    let file = files.find(|f| f.target == path);
    let owner = match (copy_at(scan, path), file) {
        (Some(copy), _) => &copy.owner,
        (None, Some(file)) => {
            if let Some(source) = &file.copy_of {
                bail!("it is a copy of {}, so change that", source.display());
            }
            &file.owner
        }
        (None, None) => bail!("it is not a skill or an instruction file of an agent"),
    };
    match owner {
        Owner::Unknown => Ok(()),
        Owner::Installer(name) => bail!("{name} would put the old text back"),
        Owner::Plugin(name) => bail!("an update of the plugin {name} would undo it"),
        Owner::SkillsCli => bail!("`npx skills update` would undo it"),
        Owner::Agent(agent) => bail!("it comes with {}", agent.name()),
        Owner::Account => bail!("it comes from your claude.ai account"),
    }
}

/// What the steps would change. A step that cannot be made is left out, with the reason.
///
/// Each file is compared with its old text once, at the end, because a profile can switch a
/// thousand skills in one file.
pub fn plan(env: &Env, scan: &Scan, instructions: &Instructions, steps: &[Step]) -> Plan {
    let mut texts: BTreeMap<PathBuf, String> = BTreeMap::new();
    let made: Vec<anyhow::Result<PathBuf>> = steps
        .iter()
        .map(|step| make(env, scan, instructions, step, &mut texts))
        .collect();
    let mut edits = Vec::new();
    let mut failed: BTreeMap<PathBuf, String> = BTreeMap::new();
    for (path, text) in texts {
        match Edit::write(env, &path, text) {
            Ok(Some(mut edit)) => {
                // Multi-skill switches edit settings in one pass. Preserve
                // line previews only for the proposed text replacements.
                if env.over_ssh
                    && steps.iter().zip(&made).any(|(step, result)| {
                        matches!(step, Step::Switch { .. })
                            && result.as_ref().is_ok_and(|file| *file == path)
                    })
                {
                    edit.lines.clear();
                }
                edits.push(edit);
            }
            Ok(None) => {}
            Err(error) => {
                failed.insert(path, format!("{error:#}"));
            }
        }
    }
    let mut out = Plan {
        steps: Vec::new(),
        refused: Vec::new(),
        stamp: change::stamp(&edits),
        edits,
    };
    for (step, made) in steps.iter().zip(made) {
        let error = match made {
            Ok(path) => failed.get(&path).cloned(),
            Err(error) => Some(format!("{error:#}")),
        };
        match error {
            None => out.steps.push(step.clone()),
            Some(error) => out.refused.push(format!("{}: {error}", name(env, step))),
        }
    }
    out
}

/// Makes one step in `texts`, which holds the files that earlier steps changed. Returns the file.
pub(super) fn make(
    env: &Env,
    scan: &Scan,
    instructions: &Instructions,
    step: &Step,
    texts: &mut BTreeMap<PathBuf, String>,
) -> anyhow::Result<PathBuf> {
    let path = match step {
        Step::Replace { path, .. } => env.expand(&path.to_string_lossy()),
        Step::Switch { agent, .. } => switch_file(env, *agent)?,
    };
    let path = path.canonicalize().unwrap_or(path);
    let read_now;
    let old = match texts.get(&path) {
        Some(text) => text,
        None => {
            read_now = read(&path)?;
            &read_now
        }
    };
    let new = match step {
        Step::Replace { find, replace, .. } => {
            editable(scan, instructions, &path)?;
            ensure!(!find.is_empty(), "it does not say which text to replace");
            let found = old.matches(find.as_str()).count();
            ensure!(found > 0, "the text to replace is not in the file");
            ensure!(found == 1, "the text to replace is there {found} times");
            old.replacen(find.as_str(), replace, 1)
        }
        Step::Switch { skill, agent, on } => {
            let skill = scan.skills.iter().find(|s| s.name == *skill);
            let skill = skill.with_context(|| format!("no agent on {} has it", env.machine()))?;
            switch_text(env, skill, *agent, *on, old)?
        }
    };
    texts.insert(path.clone(), new);
    Ok(path)
}

fn name(env: &Env, step: &Step) -> String {
    match step {
        Step::Replace { path, .. } => {
            format!("Change {}", env.short(&env.expand(&path.to_string_lossy())))
        }
        Step::Switch { skill, agent, on } => {
            let state = if *on { "on" } else { "off" };
            format!("Turn {state} {skill} in {}", agent.name())
        }
    }
}

/// Makes the steps of a plan you saw.
pub fn accept(
    env: &Env,
    problem: &str,
    title: &str,
    steps: &[Step],
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let scan = crate::scan(env);
    let instructions = crate::instructions::instructions(env, &scan, None);
    let plan = plan(env, &scan, &instructions, steps);
    ensure!(
        plan.refused.is_empty(),
        "the files have changed since the preview"
    );
    let label = Label {
        fix: problem,
        title,
        skill: None,
    };
    carry_out(env, label, &scan, &plan, stamp)
}

/// Makes a plan that was built from `before`. When a skill cannot be read afterwards, or a switch
/// did not do what was asked, everything is put back.
pub(crate) fn carry_out(
    env: &Env,
    label: Label,
    before: &Scan,
    plan: &Plan,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    ensure!(
        plan.stamp == stamp,
        "the files have changed since the preview"
    );
    let receipt = change::apply(env, label, &plan.edits)?;
    let after = crate::scan(env);
    if let Err(error) = check(before, &after, plan) {
        undo(env, &receipt.id).context("the change did not work, and could not be put back")?;
        return Err(error.context("nothing was changed"));
    }
    Ok(receipt)
}

fn check(before: &Scan, after: &Scan, plan: &Plan) -> anyhow::Result<()> {
    for step in &plan.steps {
        let Step::Switch { skill, agent, on } = step else {
            continue;
        };
        // A skill can stay off for another reason, so only its switch counts here.
        let works = match on {
            true => !is_switched_off(after, skill, *agent),
            false => !loads(after, skill, *agent),
        };
        let state = if *on { "has it turned off" } else { "loads it" };
        ensure!(works, "{skill}: {} still {state}", agent.name());
    }
    for edit in &plan.edits {
        let Some(old) = copy_at(before, &edit.path) else {
            continue;
        };
        let new = copy_at(after, &edit.path).context("a skill is gone after the change")?;
        let name = old.manifest.name.as_deref().unwrap_or("the skill");
        ensure!(
            new.manifest.error.is_none() || old.manifest.error.is_some(),
            "the header of {name} could not be read after the change"
        );
        ensure!(
            new.manifest.name == old.manifest.name || old.manifest.error.is_some(),
            "the change gives {name} another name"
        );
    }
    Ok(())
}

fn is_switched_off(scan: &Scan, skill: &str, agent: AgentId) -> bool {
    let skill = scan.skills.iter().find(|s| s.name == skill);
    let mut cells = skill.into_iter().flat_map(|s| &s.cells);
    cells.any(|c| c.agent == agent && c.switch == Switch::Off)
}
