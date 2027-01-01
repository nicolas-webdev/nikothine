//! This machine's side of the nikothine gateway, which holds the owner's connectors for every
//! agent. `apps/gateway/CONTRACT.md` describes the protocol. Tokens never leave this module.

mod access;
mod bridge;
mod caller;
mod credentials;
mod hidden;
mod http;
#[cfg(target_os = "macos")]
mod keychain;
mod net;
mod owner;
mod presence;
mod window;

use std::collections::{BTreeMap, BTreeSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub use access::{GatewayAccess, claim, request_access, wait_for_access};
pub use bridge::{Limits, serve, serve_with};
pub use hidden::read_hidden;
// Release downloads need the same name lookup on musl.
pub(crate) use net::agent as http_agent;
pub use owner::{Login, Opening, Owner, OwnerStore, Presence, Saved, SignIn, address};
pub use window::{GatewayCommand, browse, browse_private, command, open_page, page, page_to_open};

use crate::repair::{self, Preview, Receipt};
use crate::{AgentId, Env, scan};
use credentials::{Credentials, Secret};
use http::{Client, Failure, Origin, clean};

/// The name of the bridge in the settings of each agent.
pub const SERVER: &str = "nikothine";

/// How to set up a gateway. There is no shared one, so nikothine has no built-in address.
pub const DOCS_URL: &str = "https://nicolas-webdev.github.io/nikothine/docs/gateway";

/// The one-click cloud deploy of a gateway. The window opens exactly this address.
pub const DEPLOY_URL: &str = concat!(
    "https://vercel.com/new/clone?repository-url=",
    "https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&",
    "project-name=nikothine-gateway&",
    "repository-name=nikothine-gateway&",
    "stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&",
    "env=GATEWAY_PASSWORD&",
    "envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.",
    "%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&",
    "demo-title=nikothine%20gateway",
);

/// The origin of a gateway that a person typed or pasted, in its usual spelling.
pub fn checked_address(url: &str) -> anyhow::Result<String> {
    Ok(Origin::typed(url)?.to_string())
}

/// The command that connects to the gateway at `url`.
pub fn connect_command(url: &str) -> String {
    format!("nikothine gateway connect {url}")
}

/// The gateway names agents by their command.
pub fn agent_named(id: &str) -> Option<AgentId> {
    AgentId::ALL.into_iter().find(|a| a.command() == id)
}

const NOT_CONNECTED: &str =
    "This machine is not connected to a gateway. Run `nikothine gateway connect <url>`";

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum GatewayStatus {
    Disconnected,
    Connected(GatewayConnection),
    Revoked {
        url: String,
        machine: String,
    },
    Unreachable {
        url: String,
        machine: String,
        reason: String,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct GatewayConnection {
    pub url: String,
    pub machine_id: String,
    pub machine: String,
    pub dashboard_url: String,
    pub approvals_url: String,
    pub pending_approvals: u32,
    pub agents: Vec<GatewayAgent>,
    pub connectors: Vec<GatewayConnector>,
    /// Whether one agent can get access without connecting again. Gateways before 0.2 cannot.
    pub can_add: bool,
    /// Agents waiting for the owner to approve their access.
    pub pending_agents: Vec<AgentId>,
    /// Agents whose access is approved and not yet fetched with `claim`.
    pub claimable_agents: Vec<AgentId>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct GatewayAgent {
    pub agent: AgentId,
    pub profile: Option<String>,
    pub enabled: bool,
    pub tools: Option<u32>,
    pub setup: GatewaySetup,
}

/// Whether the agent on this machine starts the bridge.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum GatewaySetup {
    Added,
    /// Added, and turned off in the agent's own settings.
    Off,
    /// Can be added.
    Missing,
    /// The agent is not installed here.
    Absent,
    /// This machine got no access for the agent when it was connected.
    NoAccess,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct GatewayConnector {
    pub id: String,
    pub name: String,
    pub status: GatewayConnectorStatus,
    pub tools: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum GatewayConnectorStatus {
    Connected,
    NeedsAuth,
    Error,
    Disabled,
    Unknown,
}

#[derive(Deserialize)]
struct Machine {
    machine: Named,
    #[serde(default)]
    dashboard_url: String,
    #[serde(default)]
    pending_approvals: u32,
    #[serde(default)]
    agents: Vec<MachineAgent>,
    #[serde(default)]
    connectors: Vec<GatewayConnectorWire>,
    #[serde(default)]
    approvals_url: Option<String>,
    #[serde(default)]
    pending_agents: Option<Vec<String>>,
    #[serde(default)]
    claimable_agents: Option<Vec<String>>,
}

fn known(ids: &Option<Vec<String>>) -> Vec<AgentId> {
    let ids: BTreeSet<AgentId> = ids
        .iter()
        .flatten()
        .filter_map(|id| agent_named(id))
        .collect();
    ids.into_iter().collect()
}

impl Machine {
    fn can_add(&self) -> bool {
        self.approvals_url.is_some()
            || self.pending_agents.is_some()
            || self.claimable_agents.is_some()
    }

    fn pending(&self) -> Vec<AgentId> {
        known(&self.pending_agents)
    }

    fn claimable(&self) -> Vec<AgentId> {
        known(&self.claimable_agents)
    }
}

/// The origins whose pages belong to one gateway.
struct Pages {
    called: Origin,
    dashboard: Option<Origin>,
}

impl Pages {
    fn of(saved: &Credentials) -> anyhow::Result<Pages> {
        Pages::new(&saved.origin, saved.dashboard.as_deref())
    }

    fn new(called: &str, dashboard: Option<&str>) -> anyhow::Result<Pages> {
        let called = Origin::parse(called)?;
        let dashboard = dashboard.and_then(|d| called.dashboard(d).ok().flatten());
        Ok(Pages { called, dashboard })
    }

    fn page(&self, text: &str) -> Option<String> {
        self.called
            .page(text)
            .or_else(|| self.dashboard.as_ref()?.page(text))
    }

    fn at(&self, path: &str) -> String {
        self.dashboard.as_ref().unwrap_or(&self.called).at(path)
    }

    fn approvals(&self, given: Option<&str>) -> String {
        given
            .and_then(|url| self.page(url))
            .unwrap_or_else(|| self.at("/approvals"))
    }
}

#[derive(Deserialize)]
struct Named {
    id: String,
    name: String,
}

#[derive(Deserialize)]
struct MachineAgent {
    agent: String,
    #[serde(default)]
    profile: Option<String>,
    enabled: bool,
    #[serde(default)]
    tools: Option<u32>,
}

#[derive(Deserialize)]
struct GatewayConnectorWire {
    id: String,
    name: String,
    status: Value,
    #[serde(default)]
    tools: Option<u32>,
}

fn client(saved: &Credentials) -> anyhow::Result<Client> {
    Ok(Client::new(Origin::parse(&saved.origin)?))
}

fn machine(saved: &Credentials) -> anyhow::Result<Result<Machine, Failure>> {
    Ok(client(saved)?.api("/api/machine", Some(&saved.machine_token), None))
}

pub fn status(env: &Env) -> anyhow::Result<GatewayStatus> {
    let Some(saved) = credentials::load(env)? else {
        return Ok(GatewayStatus::Disconnected);
    };
    let client = client(&saved)?;
    let pages = Pages::of(&saved)?;
    let url = client.origin().to_string();
    let found: Machine = match client.api("/api/machine", Some(&saved.machine_token), None) {
        Ok(found) => found,
        Err(Failure::Revoked) => {
            return Ok(GatewayStatus::Revoked {
                url,
                machine: saved.machine_name,
            });
        }
        Err(failure) => {
            return Ok(GatewayStatus::Unreachable {
                url,
                machine: saved.machine_name,
                reason: failure.to_string(),
            });
        }
    };
    let can_add = found.can_add();
    let pending_agents = found.pending();
    let claimable_agents = found.claimable();
    let approvals_url = pages.approvals(found.approvals_url.as_deref());
    let mut agents: Vec<GatewayAgent> = found
        .agents
        .into_iter()
        .filter_map(|a| {
            let agent = agent_named(&a.agent)?;
            Some(GatewayAgent {
                agent,
                profile: a.profile.map(|p| clean(&p, 100)),
                enabled: a.enabled,
                tools: a.tools,
                setup: if saved.agents.contains_key(&agent) {
                    repair::gateway_setup(env, agent)
                } else {
                    GatewaySetup::NoAccess
                },
            })
        })
        .collect();
    agents.sort_by_key(|a| a.agent);
    agents.dedup_by_key(|a| a.agent);
    Ok(GatewayStatus::Connected(GatewayConnection {
        url,
        machine_id: clean(&found.machine.id, 100),
        machine: clean(&found.machine.name, 100),
        dashboard_url: pages
            .page(&found.dashboard_url)
            .unwrap_or_else(|| pages.at("/")),
        approvals_url,
        pending_approvals: found.pending_approvals,
        agents,
        can_add,
        pending_agents,
        claimable_agents,
        connectors: found
            .connectors
            .into_iter()
            .map(|c| GatewayConnector {
                id: clean(&c.id, 100),
                name: clean(&c.name, 100),
                status: serde_json::from_value(c.status).unwrap_or(GatewayConnectorStatus::Unknown),
                tools: c.tools,
            })
            .collect(),
    }))
}

/// What the person sees while a pairing waits for approval.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct GatewayPairing {
    pub url: String,
    pub code: String,
    pub verify_url: String,
    /// Seconds until the code expires.
    pub expires_in: u32,
    /// Seconds between two questions to the gateway.
    pub interval: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum GatewayPoll {
    Pending,
    Approved,
    Denied,
    Expired,
}

#[derive(Serialize, Deserialize)]
pub struct Pairing {
    shown: GatewayPairing,
    #[serde(default)]
    dashboard: Option<String>,
    machine: String,
    pairing_id: String,
    poll_secret: Secret,
    /// Seconds since 1970.
    until: u64,
}

#[derive(Deserialize)]
struct Started {
    pairing_id: String,
    poll_secret: Secret,
    code: String,
    verify_url: String,
    #[serde(default)]
    dashboard_origin: Option<String>,
    expires_in: u32,
    interval: u32,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Polled {
    Pending,
    Denied,
    Expired,
    Approved {
        machine_id: String,
        machine_token: Secret,
        #[serde(default)]
        agents: BTreeMap<String, Secret>,
    },
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

fn default_name() -> String {
    let host = sysinfo::System::host_name().unwrap_or_default();
    let name = clean(host.trim_end_matches(".local"), 64);
    if name.is_empty() {
        "nikothine".into()
    } else {
        name
    }
}

/// Asks the gateway to let this machine in. A connection that still works is never replaced.
pub fn start(env: &Env, url: &str, name: Option<&str>) -> anyhow::Result<Pairing> {
    start_with(env, &Owner::here(env), url, name)
}

/// `start` with the given owner keys.
pub fn start_with(
    env: &Env,
    owner: &Owner,
    url: &str,
    name: Option<&str>,
) -> anyhow::Result<Pairing> {
    let origin = Origin::typed(url)?;
    let machine_name = match name.map(str::trim) {
        Some(name) => {
            ensure!(
                (1..=64).contains(&name.chars().count()) && !name.chars().any(char::is_control),
                "The name of the machine needs 1 to 64 characters"
            );
            name.to_owned()
        }
        None => default_name(),
    };
    if let Some(saved) = credentials::load(env)? {
        ensure!(
            matches!(machine(&saved)?, Err(Failure::Revoked)),
            "This machine is already connected to {}. Run `nikothine gateway disconnect` first",
            saved.origin
        );
    }
    let platform = if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    };
    let body = json!({ "machine": machine_name, "platform": platform });
    let started: Started = Client::new(origin.clone()).api("/api/pair/start", None, Some(&body))?;
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-';
    ensure!(
        started.poll_secret.valid()
            && !started.pairing_id.is_empty()
            && started.pairing_id.len() <= 512
            && (1..=32).contains(&started.code.len())
            && started.code.chars().all(plain),
        Failure::Unexpected(200)
    );
    const ELSEWHERE: &str =
        "The gateway gave an approval page on another address. Check the address you entered";
    let dashboard = match &started.dashboard_origin {
        Some(text) => origin.dashboard(text).context(ELSEWHERE)?,
        None => None,
    };
    let pages = Pages {
        called: origin.clone(),
        dashboard,
    };
    let verify_url = pages.page(&started.verify_url).context(ELSEWHERE)?;
    // Before anyone sees the code.
    owner.confirm(&pages)?;
    let expires_in = started.expires_in.clamp(1, 3600);
    Ok(Pairing {
        shown: GatewayPairing {
            url: origin.to_string(),
            code: started.code,
            verify_url,
            expires_in,
            interval: started.interval.clamp(1, 30),
        },
        dashboard: pages.dashboard.map(|d| d.to_string()),
        machine: machine_name,
        pairing_id: started.pairing_id,
        poll_secret: started.poll_secret,
        until: now() + u64::from(expires_in),
    })
}

impl Pairing {
    pub fn shown(&self) -> &GatewayPairing {
        &self.shown
    }

    fn pages(&self) -> Option<Pages> {
        Pages::new(&self.shown.url, self.dashboard.as_deref()).ok()
    }

    fn left(&self) -> u64 {
        self.until.saturating_sub(now())
    }

    /// Asks once. After approval the tokens are saved.
    pub fn poll(&self, env: &Env) -> anyhow::Result<GatewayPoll> {
        self.poll_with(env, &Owner::here(env))
    }

    /// `poll` with the given owner keys.
    pub fn poll_with(&self, env: &Env, owner: &Owner) -> anyhow::Result<GatewayPoll> {
        if self.left() == 0 {
            return Ok(GatewayPoll::Expired);
        }
        // An owner key can have been saved since the pairing began.
        owner.check(&Pages::new(&self.shown.url, self.dashboard.as_deref())?)?;
        let client = Client::new(Origin::parse(&self.shown.url)?);
        let body =
            json!({ "pairing_id": self.pairing_id, "poll_secret": self.poll_secret.expose() });
        let polled: Polled = match client.api("/api/pair/poll", None, Some(&body)) {
            Ok(polled) => polled,
            // A short outage does not end the pairing.
            Err(Failure::Unreachable(_) | Failure::Timeout) => return Ok(GatewayPoll::Pending),
            Err(Failure::Refused { status, .. }) if status == 429 || status >= 500 => {
                return Ok(GatewayPoll::Pending);
            }
            Err(Failure::Refused { status, message }) => {
                return Err(Failure::Refused {
                    status,
                    message: message.map(|m| m.replace(self.poll_secret.expose(), "…")),
                }
                .into());
            }
            Err(failure) => return Err(failure.into()),
        };
        let (machine_id, machine_token, agents) = match polled {
            Polled::Pending => return Ok(GatewayPoll::Pending),
            Polled::Denied => return Ok(GatewayPoll::Denied),
            Polled::Expired => return Ok(GatewayPoll::Expired),
            Polled::Approved {
                machine_id,
                machine_token,
                agents,
            } => (machine_id, machine_token, agents),
        };
        ensure!(
            machine_token.valid() && agents.values().all(Secret::valid),
            Failure::Unexpected(200)
        );
        let saved = Credentials {
            origin: self.shown.url.clone(),
            dashboard: self.dashboard.clone(),
            machine_id: clean(&machine_id, 100),
            machine_name: self.machine.clone(),
            machine_token,
            agents: agents
                .into_iter()
                .filter_map(|(id, token)| Some((agent_named(&id)?, token)))
                .collect(),
        };
        let kept = (|| {
            let _lock = credentials::lock(env)?;
            // Another nikothine can have connected meanwhile.
            if let Some(other) = credentials::load(env)? {
                ensure!(
                    matches!(machine(&other)?, Err(Failure::Revoked)),
                    "This machine was connected to {} in the meantime",
                    other.origin
                );
            }
            credentials::save(env, &saved)?;
            owner::remember(env, owner, &saved);
            Ok(())
        })();
        if let Err(error) = kept {
            // Tokens that nobody keeps should not stay valid.
            let _ = revoke(&saved);
            return Err(error);
        }
        Ok(GatewayPoll::Approved)
    }

    /// Waits until the owner decides or the code expires.
    pub fn wait(&self, env: &Env) -> anyhow::Result<()> {
        let end = Instant::now() + Duration::from_secs(self.left() + 1);
        loop {
            match self.poll(env)? {
                GatewayPoll::Approved => return Ok(()),
                GatewayPoll::Denied => bail!("The connection was denied in the dashboard"),
                GatewayPoll::Pending if Instant::now() <= end => {
                    std::thread::sleep(Duration::from_secs(self.shown.interval.into()));
                }
                GatewayPoll::Expired | GatewayPoll::Pending => bail!(
                    "The code expired. Run `{}` again",
                    connect_command(&self.shown.url)
                ),
            }
        }
    }
}

fn revoke(saved: &Credentials) -> anyhow::Result<Result<(), Failure>> {
    #[derive(Deserialize)]
    struct Revoked {
        revoked: bool,
    }
    let answer: Result<Revoked, Failure> = client(saved)?.api(
        "/api/machine/revoke",
        Some(&saved.machine_token),
        Some(&json!({})),
    );
    Ok(match answer {
        Ok(Revoked { revoked: true }) | Err(Failure::Revoked) => Ok(()),
        Ok(_) => Err(Failure::Unexpected(200)),
        Err(failure) => Err(failure),
    })
}

/// Revokes this machine at the gateway, then forgets its tokens. `local` only forgets them.
pub fn disconnect(env: &Env, local: bool) -> anyhow::Result<()> {
    let saved = credentials::load(env)?.context(NOT_CONNECTED)?;
    if !local && let Err(failure) = revoke(&saved)? {
        bail!(
            "{failure}. This machine stays connected. To forget it here anyway, run `nikothine gateway disconnect --local` and revoke it in the dashboard"
        );
    }
    let _lock = credentials::lock(env)?;
    if credentials::load(env)?.is_some_and(|now| now.machine_token == saved.machine_token) {
        // Connections made before 1.0 left no note yet.
        owner::remember(env, &Owner::here(env), &saved);
        credentials::forget(env)?;
    }
    Ok(())
}

fn granted(env: &Env) -> anyhow::Result<(String, BTreeSet<AgentId>)> {
    let saved = credentials::load(env)?.context(NOT_CONNECTED)?;
    Ok((saved.origin, saved.agents.into_keys().collect()))
}

/// Without agents, every installed agent that has access and lacks the bridge.
pub fn preview_install(env: &Env, agents: &[AgentId]) -> anyhow::Result<Preview> {
    let (origin, granted) = granted(env)?;
    repair::preview_gateway(env, &scan(env), agents, &granted, &origin)
}

pub fn install(env: &Env, agents: &[AgentId], stamp: &str) -> anyhow::Result<Receipt> {
    let (origin, granted) = granted(env)?;
    repair::add_gateway(env, agents, &granted, &origin, stamp)
}

/// Agents whose settings hold the bridge. Works without a connection.
pub fn installed(env: &Env) -> Vec<AgentId> {
    repair::gateway_installed(env)
}

/// Without agents, every agent that has the bridge. Other servers named `nikothine` stay.
pub fn preview_uninstall(env: &Env, agents: &[AgentId]) -> anyhow::Result<Preview> {
    repair::preview_gateway_removal(env, agents)
}

pub fn uninstall(env: &Env, agents: &[AgentId], stamp: &str) -> anyhow::Result<Receipt> {
    repair::remove_gateway(env, agents, stamp)
}
