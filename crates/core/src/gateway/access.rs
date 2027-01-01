//! Access for one more agent, or again for one that lost it, without pairing again. The owner
//! approves each request in the dashboard.

use std::time::{Duration, Instant};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::credentials::{self, Credentials, Secret};
use super::http::Failure;
use super::{NOT_CONNECTED, Pages, client, connect_command, machine};
use crate::{AgentId, Env};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum GatewayAccess {
    /// The owner decides on this page.
    Pending {
        approvals_url: String,
    },
    /// This machine now holds the access.
    Approved,
    Denied,
    /// Nothing was asked, or the request is gone.
    None,
}

#[derive(Deserialize)]
struct Asked {
    status: String,
    #[serde(default)]
    approvals_url: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Claimed {
    Approved { token: Secret },
    Pending,
    Denied,
    None,
}

fn refused(saved: &Credentials, failure: Failure) -> anyhow::Error {
    match failure {
        Failure::Refused {
            status: 404 | 405, ..
        } => anyhow::anyhow!(
            "This gateway is too old to add one agent. Update it, or run `nikothine gateway disconnect` and then `{}`",
            connect_command(&saved.origin)
        ),
        other => other.into(),
    }
}

fn saved(env: &Env) -> anyhow::Result<Credentials> {
    credentials::load(env)?.context(NOT_CONNECTED)
}

/// Asks the owner for access for `agent`. A request that already waits or was approved goes on.
pub fn request_access(env: &Env, agent: AgentId) -> anyhow::Result<GatewayAccess> {
    let saved = saved(env)?;
    let pages = Pages::of(&saved)?;
    super::Owner::here(env).check_connected()?;
    let found = machine(&saved)??;
    let waiting = || GatewayAccess::Pending {
        approvals_url: pages.approvals(found.approvals_url.as_deref()),
    };
    if found.claimable().contains(&agent) {
        return claim(env, agent);
    }
    if found.pending().contains(&agent) {
        return Ok(waiting());
    }
    let active = found
        .agents
        .iter()
        .any(|a| a.agent == agent.command() && a.enabled);
    ensure!(
        !(active && saved.agents.contains_key(&agent)),
        "{} already has access on this machine",
        agent.name()
    );
    let body = json!({ "agent": agent.command() });
    let asked: Asked = client(&saved)?
        .api(
            "/api/machine/agents",
            Some(&saved.machine_token),
            Some(&body),
        )
        .map_err(|failure| match failure {
            // A newer gateway can say 404 for its own reasons.
            Failure::Refused { status: 404, .. } if found.can_add() => failure.into(),
            _ => refused(&saved, failure),
        })?;
    match asked.status.as_str() {
        "pending" => Ok(GatewayAccess::Pending {
            approvals_url: pages.approvals(
                asked
                    .approvals_url
                    .as_deref()
                    .or(found.approvals_url.as_deref()),
            ),
        }),
        "approved" => claim(env, agent),
        "denied" => Ok(GatewayAccess::Denied),
        _ => Err(Failure::Unexpected(200).into()),
    }
}

/// Fetches the access of `agent` once the owner approved it.
pub fn claim(env: &Env, agent: AgentId) -> anyhow::Result<GatewayAccess> {
    // The gateway hands the token out once, so hold the lock until it is saved.
    let _lock = credentials::lock(env)?;
    let mut saved = saved(env)?;
    let body = json!({ "agent": agent.command() });
    let claimed: Claimed = client(&saved)?
        .api(
            "/api/machine/agents/claim",
            Some(&saved.machine_token),
            Some(&body),
        )
        .map_err(|failure| refused(&saved, failure))?;
    Ok(match claimed {
        Claimed::Approved { token } => {
            ensure!(token.valid(), Failure::Unexpected(200));
            saved.agents.insert(agent, token);
            credentials::save(env, &saved)?;
            GatewayAccess::Approved
        }
        Claimed::Pending => GatewayAccess::Pending {
            approvals_url: Pages::of(&saved)?.approvals(None),
        },
        Claimed::Denied => GatewayAccess::Denied,
        Claimed::None => GatewayAccess::None,
    })
}

/// Waits for the owner's decision. Returns false when it did not come within `most`.
pub fn wait_for_access(
    env: &Env,
    agent: AgentId,
    every: Duration,
    most: Duration,
) -> anyhow::Result<bool> {
    let end = Instant::now() + most;
    let name = agent.name();
    let held = || saved(env).map(|s| s.agents.get(&agent).cloned());
    let before = held()?;
    loop {
        match claim(env, agent) {
            Ok(GatewayAccess::Approved) => return Ok(true),
            Ok(GatewayAccess::Denied) => {
                bail!("Access for {name} was denied in the dashboard")
            }
            // Another nikothine on this machine fetched it.
            Ok(GatewayAccess::None) if held()?.is_some_and(|t| Some(t) != before) => {
                return Ok(true);
            }
            Ok(GatewayAccess::None) => bail!(
                "The request for {name} expired. Run `nikothine gateway add {}` again",
                agent.command()
            ),
            Ok(GatewayAccess::Pending { .. }) => {}
            // A short outage does not end the wait.
            Err(error) => match error.downcast_ref::<Failure>() {
                Some(Failure::Unreachable(_) | Failure::Timeout) => {}
                Some(Failure::Refused { status, .. }) if *status == 429 || *status >= 500 => {}
                _ => return Err(error),
            },
        }
        if Instant::now() + every > end {
            return Ok(false);
        }
        std::thread::sleep(every);
    }
}
