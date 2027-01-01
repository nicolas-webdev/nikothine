//! One reviewed change for a destination. Compose skill and MCP switches
//! against the same text so they cannot overwrite one another.
use std::collections::{BTreeMap, BTreeSet};

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};

use super::{Edit, Label, Preview, Receipt, ServerAction, Step, change, proposal, read, server};
use crate::cloud::library::{self, Delivery, Presence};
use crate::{Env, Scan, Switch, scan};

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Environment {
    pub skills: Vec<Step>,
    pub servers: Vec<ServerAction>,
    pub copies: Vec<Delivery>,
}

impl Environment {
    pub fn preview(&self, env: &Env, before: &Scan) -> anyhow::Result<Preview> {
        ensure!(
            before.problems.is_empty(),
            "Refresh after resolving the incomplete scan"
        );
        let mut texts = BTreeMap::new();
        let mut notes = Vec::new();
        let mut seen = BTreeSet::new();
        let files = crate::instructions::instructions(env, before, None);
        for step in &self.skills {
            let Step::Switch { agent, skill, on } = step else {
                anyhow::bail!("Only skill switches are supported")
            };
            ensure!(seen.insert((agent, skill)), "Duplicate skill switch");
            proposal::make(env, before, &files, step, &mut texts)?;
            notes.push(format!(
                "{} · {} · turn {}",
                agent.name(),
                skill,
                if *on { "on" } else { "off" }
            ));
        }
        if !self.servers.is_empty() {
            // Validate each registration, path and supported flag with the same
            // checks as an individual MCP review, before composing the edits.
            let reviewed = server::preview_servers(env, before, &self.servers)?;
            for action in &self.servers {
                ensure!(action.expected.is_some(), "Choose a verified registration");
                let path = action.path.canonicalize()?;
                let text = match texts.remove(&path) {
                    Some(text) => text,
                    None => read(&path)?,
                };
                texts.insert(path, server::switched(&text, action)?);
                notes.push(format!(
                    "{} · {} · turn {}",
                    action.agent.name(),
                    action.name,
                    if action.enabled { "on" } else { "off" }
                ));
            }
            notes.extend(reviewed.notes);
        }
        let mut edits = vec![];
        for (path, text) in texts {
            let mut edit = Edit::write(env, &path, text)?.context("No setting changed")?;
            edit.lines.clear();
            edits.push(edit);
        }
        for copy in &self.copies {
            let delivery = copy.preview(env)?;
            notes.push(delivery.title);
            notes.extend(delivery.notes);
            edits.extend(delivery.edits);
        }
        ensure!(!edits.is_empty(), "No changes selected");
        let mut paths = BTreeSet::new();
        ensure!(
            edits.iter().all(|edit| paths.insert(&edit.path)),
            "Two changes target the same file"
        );
        let stamp = crate::hash::sha256_hex(&serde_json::to_vec(&(
            change::stamp(&edits),
            &self.skills,
            &self.servers,
        ))?);
        Ok(Preview {
            title: "Sync setup".into(),
            notes,
            edits,
            stamp,
        })
    }

    pub fn apply(&self, env: &Env, stamp: &str) -> anyhow::Result<Receipt> {
        let plan = self.preview(env, &scan(env))?;
        ensure!(plan.stamp == stamp, "The setup changed. Review it again.");
        let receipt = change::apply(
            env,
            Label {
                fix: "environment",
                title: &plan.title,
                skill: None,
            },
            &plan.edits,
        )?;
        let after = scan(env);
        let ok=self.skills.iter().all(|step| match step{
            Step::Switch{skill,agent,on}=>after.skills.iter().find(|s| s.name==*skill)
                .and_then(|s|s.cells.iter().find(|c|c.agent==*agent))
                .is_some_and(|c|matches!((&c.switch,*on),(Switch::On,true)|(Switch::Off,false))),
            _=>false
        }) && self.servers.iter().all(|action|server::current(&after,action).is_some_and(|(on,_)|on==action.enabled))
        && self.copies.iter().all(|copy|matches!(&library::check(env,&[copy.placement()])[..], [Presence::Present{digest}] if copy.document.digest().as_ref().ok()==Some(digest)));
        if !ok {
            change::undo(env, &receipt.id)
                .context("Could not verify or restore the previous setup")?;
            anyhow::bail!("Verification failed and the setup was restored");
        }
        for copy in &self.copies {
            copy.remember(env, &receipt, &plan.edits);
        }
        Ok(receipt)
    }
}
