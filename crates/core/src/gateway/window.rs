//! What the window can ask. Answers never hold a token, and the secret of a pairing stays in
//! the private folder, so that leaving the screen does not lose a pairing in progress.

use std::process::{Command, Stdio};
use std::sync::Mutex;

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::owner::Owner;
use super::{DEPLOY_URL, DOCS_URL, GatewayPairing, GatewayPoll, Pages, Pairing, credentials};
use crate::{AgentId, Env};

const PENDING: &str = "pairing.json";
static OPENING: Mutex<()> = Mutex::new(());

#[derive(Debug, Deserialize, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum GatewayCommand {
    Status,
    /// The addresses of gateways with a saved owner key. Never a key.
    Owned,
    /// The pairing in progress, or null.
    Pairing,
    Connect {
        url: String,
    },
    Poll,
    Cancel,
    Disconnect {
        local: bool,
    },
    Preview {
        agents: Vec<AgentId>,
    },
    Install {
        agents: Vec<AgentId>,
        stamp: String,
    },
    /// Asks the owner for access for one agent.
    Request {
        agent: AgentId,
    },
    Claim {
        agent: AgentId,
    },
    /// The agents whose settings hold the bridge.
    Installed,
    PreviewUninstall,
    Uninstall {
        stamp: String,
    },
}

fn pending(env: &Env) -> Option<Pairing> {
    let pairing: Pairing = credentials::read(env, PENDING).ok().flatten()?;
    (pairing.left() > 0).then_some(pairing)
}

pub fn command(env: &Env, command: GatewayCommand) -> anyhow::Result<Value> {
    ensure!(!env.over_ssh, "Connect a gateway on the machine itself");
    Ok(match command {
        GatewayCommand::Status => serde_json::to_value(super::status(env)?)?,
        GatewayCommand::Owned => serde_json::to_value(Owner::here(env).saved()?)?,
        GatewayCommand::Pairing => {
            let shown = pending(env).map(|p| GatewayPairing {
                expires_in: p.left() as u32,
                ..p.shown
            });
            serde_json::to_value(shown)?
        }
        GatewayCommand::Connect { url } => {
            let pairing = super::start(env, &url, None)?;
            credentials::write(env, PENDING, &pairing)?;
            serde_json::to_value(pairing.shown())?
        }
        GatewayCommand::Poll => {
            let Some(pairing) = pending(env) else {
                credentials::remove(env, PENDING)?;
                return Ok(serde_json::to_value(GatewayPoll::Expired)?);
            };
            let polled = pairing.poll(env);
            let same = credentials::read::<Pairing>(env, PENDING)
                .ok()
                .flatten()
                .is_some_and(|p| p.pairing_id == pairing.pairing_id);
            if same && !matches!(polled, Ok(GatewayPoll::Pending)) {
                credentials::remove(env, PENDING)?;
            }
            serde_json::to_value(polled?)?
        }
        GatewayCommand::Cancel => {
            credentials::remove(env, PENDING)?;
            Value::Null
        }
        GatewayCommand::Disconnect { local } => {
            super::disconnect(env, local)?;
            Value::Null
        }
        GatewayCommand::Preview { agents } => {
            ensure!(!agents.is_empty(), "choose at least one agent");
            serde_json::to_value(super::preview_install(env, &agents)?)?
        }
        GatewayCommand::Install { agents, stamp } => {
            ensure!(!agents.is_empty(), "choose at least one agent");
            serde_json::to_value(super::install(env, &agents, &stamp)?)?
        }
        GatewayCommand::Request { agent } => {
            serde_json::to_value(super::request_access(env, agent)?)?
        }
        GatewayCommand::Claim { agent } => serde_json::to_value(super::claim(env, agent)?)?,
        GatewayCommand::Installed => serde_json::to_value(super::installed(env))?,
        GatewayCommand::PreviewUninstall => {
            serde_json::to_value(super::preview_uninstall(env, &[])?)?
        }
        GatewayCommand::Uninstall { stamp } => {
            serde_json::to_value(super::uninstall(env, &[], &stamp)?)?
        }
    })
}

/// The gateway that `wanted` is a page of, and the checked address.
fn find(env: &Env, owner: &Owner, wanted: &str) -> anyhow::Result<(Pages, String)> {
    let pairing = pending(env).and_then(|p| p.pages());
    let saved = credentials::load(env)
        .ok()
        .flatten()
        .and_then(|c| Pages::of(&c).ok());
    pairing
        .into_iter()
        .chain(saved)
        .find_map(|pages| {
            let page = pages.page(wanted)?;
            Some((pages, page))
        })
        .or_else(|| owner.find(wanted))
        .context("nikothine opens only pages of your gateway")
}

/// The only pages outside a gateway that open. Compared whole, so that neither another path on
/// the same host nor another repository to deploy passes.
fn fixed(wanted: &str) -> Option<&'static str> {
    [DOCS_URL, DEPLOY_URL].into_iter().find(|&f| f == wanted)
}

/// The address, only when it belongs to the gateway being paired, the connected one or one
/// with a saved owner key, or to the dashboard that gateway named. Also the guide to gateways
/// and the page that deploys one.
pub fn page(env: &Env, wanted: &str) -> anyhow::Result<String> {
    if let Some(fixed) = fixed(wanted) {
        return Ok(fixed.into());
    }
    let owner = Owner::here(env);
    let (pages, plain) = find(env, &owner, wanted)?;
    owner.check(&pages)?;
    Ok(plain)
}

/// What the browser should open for `wanted`: a sign-in link when an owner key is saved for
/// that gateway. This must not go back to the window.
pub fn page_to_open(env: &Env, owner: &Owner, wanted: &str) -> anyhow::Result<String> {
    if let Some(fixed) = fixed(wanted) {
        return Ok(fixed.into());
    }
    let (pages, plain) = find(env, owner, wanted)?;
    Ok(owner.opening(&pages, plain)?.url)
}

/// Opens a checked page in the browser.
pub fn open_page(env: &Env, wanted: &str) -> anyhow::Result<()> {
    // One prompt at a time, however often the button is pressed.
    let Ok(_one) = OPENING.try_lock() else {
        return Ok(());
    };
    let plain = page(env, wanted)?;
    let url = page_to_open(env, &Owner::here(env), wanted)?;
    let opened = if url == plain {
        browse(&url)
    } else {
        browse_private(&url)
    };
    ensure!(opened, "Could not open the browser. Visit {plain} yourself");
    Ok(())
}

/// Hands an address to the default browser.
pub fn browse(url: &str) -> bool {
    let opener = if cfg!(target_os = "macos") {
        "/usr/bin/open"
    } else {
        "xdg-open"
    };
    Command::new(opener)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// Hands a secret address to the default browser. On Linux other users can read the arguments
/// of running programs, so there it is not passed on and the caller has to show it instead.
pub fn browse_private(url: &str) -> bool {
    cfg!(target_os = "macos") && browse(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_names_the_same_fixed_pages() {
        let window = include_str!("../../../../apps/desktop/src/gateway.ts");
        for page in [DOCS_URL, DEPLOY_URL] {
            assert!(window.contains(&format!("\"{page}\"")), "{page}");
            assert_eq!(fixed(page), Some(page));
        }
    }
}
