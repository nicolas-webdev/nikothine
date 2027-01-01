use crate::{
    Env,
    cloud::library::{self, Placement, Presence},
    instructions::instructions,
    repair::{self, Mode, Receipt, Wanted},
    scan,
};
use anyhow::{Context, ensure};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Health {
    findings: BTreeSet<String>,
    copies: Vec<Presence>,
    incomplete: bool,
    // Additional evidence for the desktop's per-host choices. Older helpers
    // return just findings, which must never be guessed away.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(
        feature = "ts",
        ts(
            optional,
            type = "Record<string, [string, Array<[AgentId, string, string]>]>"
        )
    )]
    differences: Option<BTreeMap<String, crate::intent::Difference>>,
}

pub fn read(env: &Env, places: &[Placement]) -> anyhow::Result<Health> {
    ensure!(places.len() <= 2000, "Too many assignments in one check");
    let found = scan(env);
    let mut findings = BTreeSet::new();
    for skill in &found.skills {
        for cell in &skill.cells {
            for entry in &cell.entries {
                for finding in &entry.findings {
                    let key = serde_json::to_vec(&(
                        &skill.name,
                        cell.agent,
                        &entry.path,
                        finding.rule,
                        finding.effect,
                    ))?;
                    findings.insert(crate::hash::sha256_hex(&key));
                }
            }
        }
    }
    let rules = instructions(env, &found, None);
    for agent in &rules.agents {
        for finding in &agent.findings {
            let key = serde_json::to_vec(&(agent.agent, finding.rule, finding.effect))?;
            findings.insert(crate::hash::sha256_hex(&key));
        }
        for file in &agent.files {
            for finding in &file.findings {
                let key =
                    serde_json::to_vec(&(agent.agent, &file.path, finding.rule, finding.effect))?;
                findings.insert(crate::hash::sha256_hex(&key));
            }
        }
    }
    let mut differences = BTreeMap::new();
    for fix in repair::fixes(env, &found, &rules) {
        if fix.id != "out-of-sync" {
            findings.insert(crate::hash::sha256_hex(fix.id.as_bytes()));
            continue;
        }
        for name in &fix.skills {
            let evidence = found
                .skills
                .iter()
                .find(|s| s.name == *name)
                .and_then(|s| crate::intent::difference(&found, s, &fix));
            let key = crate::hash::sha256_hex(&serde_json::to_vec(&(&fix.id, name, &evidence))?);
            if let Some(evidence) = evidence {
                differences.insert(key.clone(), evidence);
            }
            findings.insert(key);
        }
    }
    Ok(Health {
        findings,
        differences: (!differences.is_empty()).then_some(differences),
        copies: library::check_scan(env, &found, places),
        incomplete: !found.problems.is_empty(),
    })
}

pub fn approved_repair(env: &Env, approval: &Wanted) -> anyhow::Result<Receipt> {
    ensure!(!env.over_ssh, "Automatic repair is local only");
    let found = scan(env);
    ensure!(found.problems.is_empty(), "Check unreadable settings first");
    let rules = instructions(env, &found, None);
    let fix = repair::fixes(env, &found, &rules)
        .into_iter()
        .find(|f| f.id == approval.id)
        .context("The approved repair no longer applies")?;
    ensure!(
        fix.mode == Mode::Automatic && fix.command.is_none() && !fix.edits.is_empty(),
        "This repair requires manual review"
    );
    repair::apply(env, &fix, &approval.stamp)
}
