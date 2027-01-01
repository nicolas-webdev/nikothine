//! The commands for the gateway that shares connectors between agents.

use std::fmt::Write as _;
use std::process::ExitCode;
use std::time::Duration;

use clap::Subcommand;
use nikothine_core::gateway::{
    self, GatewayAccess, GatewayConnection, GatewayConnectorStatus as Health, GatewaySetup,
    GatewayStatus, Opening, Owner,
};
use nikothine_core::repair::Preview;
use nikothine_core::{AgentId, Env};

use crate::{Name, done, edits_text, print};

#[derive(Subcommand)]
pub enum Command {
    /// Show how to host your own gateway
    ///
    /// Prints the guide for Docker or your own server and the link for a one-click deploy on
    /// Vercel. Then connect with `nikothine gateway connect <url>`.
    Deploy {
        /// Also open the one-click deploy page in the browser
        #[arg(long)]
        cloud: bool,
    },
    /// Connect this machine to your gateway. You approve it in the browser
    Connect {
        /// The address of your own gateway, such as https://gateway.example.com
        ///
        /// `https://` can be left out, and a path such as /mcp is ignored. The address itself
        /// can be left out when this machine was connected before or holds the owner key of
        /// one gateway.
        url: Option<String>,
        /// What the dashboard calls this machine. Without this, its host name
        #[arg(long, value_name = "MACHINE")]
        name: Option<String>,
        /// Do not open the browser
        #[arg(long)]
        no_open: bool,
    },
    /// Open the dashboard of your gateway, signed in when an owner key is saved
    ///
    /// Without a saved owner key you sign in there with your gateway password. With one, on a
    /// Mac you confirm with Touch ID or your password, and on Linux this prints the link.
    Login {
        /// The gateway. Without this, the connected one or the only one with a saved key
        url: Option<String>,
        /// Print the link instead of opening the browser
        #[arg(long)]
        no_open: bool,
    },
    /// Keep or remove the owner key that signs you in to the dashboard
    ///
    /// Optional. Gateways set up with GATEWAY_PASSWORD need no owner key.
    #[command(subcommand)]
    Owner(OwnerCommand),
    /// Show the connectors and what each agent may use
    Status {
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// Ask for access for one more agent, or again for one that lost it
    ///
    /// You approve it in the dashboard. This machine stays connected.
    #[command(visible_alias = "restore")]
    Add {
        agent: Name,
        /// Do not open the browser
        #[arg(long)]
        no_open: bool,
        /// Ask and return. `nikothine gateway status` picks up the access later
        #[arg(long)]
        no_wait: bool,
    },
    /// Revoke this machine's access at the gateway and forget it here
    ///
    /// The entries in agents stay. `nikothine gateway uninstall` removes them.
    Disconnect {
        /// Only forget the access here, for a gateway that is gone
        #[arg(long)]
        local: bool,
    },
    /// Add the shared connectors to agents as the MCP server `nikothine`
    ///
    /// Without --apply this only shows what would change.
    Install {
        /// The agents. Without a name, every installed agent that has access
        agents: Vec<Name>,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the preview as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Remove the MCP server `nikothine` from agents
    ///
    /// Without --apply this only shows what would change. Other servers of that name stay.
    Uninstall {
        /// The agents. Without a name, every agent that has it
        agents: Vec<Name>,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the preview as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Serve the shared connectors over stdio. Agents start this themselves
    Serve {
        #[arg(long)]
        agent: Name,
    },
}

#[derive(Subcommand)]
pub enum OwnerCommand {
    /// Save the owner key (GATEWAY_ADMIN_PASSWORD) of one gateway
    ///
    /// The key is read from standard input, never from an argument. On a Mac it goes into the
    /// login Keychain, elsewhere into a file that only you can read. A gateway that has only
    /// GATEWAY_PASSWORD needs no key.
    Save {
        /// The address of the gateway. The key is sent only there
        url: String,
    },
    /// Remove a saved owner key from this machine
    Forget {
        /// The gateway. Without this, the only one with a saved key
        url: Option<String>,
    },
}

fn say(text: &str) -> anyhow::Result<ExitCode> {
    print(text)?;
    Ok(ExitCode::SUCCESS)
}

fn open(no_open: bool, opening: impl FnOnce() -> anyhow::Result<Opening>) -> anyhow::Result<()> {
    if cfg!(target_os = "macos") && !no_open {
        let Opening { url, trouble } = opening()?;
        if let Some(why) = trouble {
            eprintln!("Opening the page without signing in: {why}");
        }
        gateway::browse(&url);
    }
    Ok(())
}

/// Both ways to host a gateway. Only `cloud` opens a browser, and only the fixed deploy page.
fn deploy(cloud: bool, browse: impl FnOnce(&str) -> bool) -> (String, bool) {
    let hint = if cloud {
        ""
    } else {
        " (`--cloud` opens it in your browser)"
    };
    let text = format!(
        "Host your own gateway in one of two ways. Either way you choose a password of at least 12 characters to sign in with.\n\nWith Docker or Node.js on your own server:\n{}\n\nWith a one-click deploy on Vercel{hint}:\n{}\n\nThen connect this machine with `nikothine gateway connect <url>`.\nRather not host anything? Zapier MCP is a ready-made alternative under Shared connectors in the nikothine app.",
        gateway::DOCS_URL,
        gateway::DEPLOY_URL
    );
    (text, !cloud || browse(gateway::DEPLOY_URL))
}

fn show(env: &Env, preview: &Preview, json: bool) -> anyhow::Result<ExitCode> {
    if json {
        return say(&serde_json::to_string_pretty(preview)?);
    }
    let mut out = format!("{}\n", preview.title);
    for note in &preview.notes {
        let _ = writeln!(out, "  {note}");
    }
    edits_text(&mut out, &preview.edits, false, env);
    out.push_str("Add --apply to make the change.\n");
    say(&out)
}

/// The status, after fetching access that the owner approved meanwhile.
fn settled(env: &Env) -> anyhow::Result<GatewayStatus> {
    let status = gateway::status(env)?;
    let GatewayStatus::Connected(now) = &status else {
        return Ok(status);
    };
    if now.claimable_agents.is_empty() {
        return Ok(status);
    }
    for &agent in &now.claimable_agents {
        if let Err(error) = gateway::claim(env, agent) {
            eprintln!("Could not fetch the access of {}: {error:#}", agent.name());
        }
    }
    gateway::status(env)
}

pub fn run(env: &Env, command: Command) -> anyhow::Result<ExitCode> {
    match command {
        Command::Serve { agent } => {
            gateway::serve(
                env,
                agent.into(),
                std::io::stdin().lock(),
                std::io::stdout(),
            )?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Deploy { cloud } => {
            let (text, fine) = deploy(cloud, gateway::browse);
            print(&text)?;
            if !fine {
                eprintln!("Could not open the browser. Open the deploy link above yourself.");
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Connect { url, name, no_open } => {
            let url = gateway::address(env, url.as_deref())?;
            let pairing = gateway::start(env, &url, name.as_deref())?;
            let shown = pairing.shown();
            print(&format!(
                "Approve this machine in your browser.\n  Code: {}\n  Open: {}\nWaiting for approval…",
                shown.code, shown.verify_url
            ))?;
            open(no_open, || Owner::here(env).open_pairing(&pairing))?;
            pairing.wait(env)?;
            let mut out = format!("Connected to {}\n", shown.url);
            if let GatewayStatus::Connected(now) = gateway::status(env)? {
                out = connected(&now);
            }
            out.push_str("\n`nikothine gateway install` shows how to add it to your agents.");
            say(&out)
        }
        Command::Login { url, no_open } => {
            let link = match Owner::here(env).login(url.as_deref())? {
                gateway::Login::SignedIn(link) => link,
                gateway::Login::Plain { url: page, stale } => {
                    if let Some(origin) = stale {
                        eprintln!(
                            "{origin} has no owner key. `nikothine gateway owner forget {origin}` removes the old one from this machine."
                        );
                    }
                    let how = "Sign in there with your gateway password.";
                    if cfg!(target_os = "macos") && !no_open && gateway::browse(&page) {
                        return say(&format!("Opened {page} in your browser. {how}"));
                    }
                    return say(&format!("Open {page} in your browser. {how}"));
                }
            };
            if no_open {
                return say(link.expose());
            }
            if gateway::browse_private(link.expose()) {
                return say(&format!(
                    "Opened the dashboard of {} in your browser.",
                    link.origin
                ));
            }
            say(&format!(
                "Open this link in your browser within {} seconds. It works once.\n{}",
                link.expires_in,
                link.expose()
            ))
        }
        Command::Owner(OwnerCommand::Save { url }) => {
            // A wrong address should fail before anyone types a key.
            let url = gateway::checked_address(&url)?;
            let key = gateway::read_hidden(&format!("Owner key for {url}: "))?;
            let saved = Owner::here(env).save(&url, &key)?;
            let mut out = format!("Saved the owner key for {}.", saved.origin);
            match saved.unchecked {
                Some(why) => {
                    let _ = write!(out, "\nIt was not checked: {}.", why.trim_end_matches('.'));
                }
                None => out.push_str("\n`nikothine gateway login` opens the dashboard."),
            }
            say(&out)
        }
        Command::Owner(OwnerCommand::Forget { url }) => {
            let origin = Owner::here(env).forget(url.as_deref())?;
            say(&format!(
                "Removed the owner key for {origin} from this machine. The key itself stays valid at the gateway."
            ))
        }
        Command::Status { json } => {
            let status = settled(env)?;
            let fine = matches!(
                status,
                GatewayStatus::Connected(_) | GatewayStatus::Disconnected
            );
            if json {
                print(&serde_json::to_string_pretty(&status)?)?;
            } else {
                print(&match &status {
                    GatewayStatus::Disconnected => match Owner::here(env).usual() {
                        Some(url) => format!(
                            "Not connected. `nikothine gateway connect` connects this machine to {url}\n`nikothine gateway deploy` shows how to host a new one."
                        ),
                        None => format!(
                            "Not connected. `nikothine gateway connect <url>` connects this machine to your gateway.\nNo gateway yet? `nikothine gateway deploy` shows how to host your own.\nGuide: {}",
                            gateway::DOCS_URL
                        ),
                    },
                    GatewayStatus::Connected(now) => {
                        let mut out = connected(now);
                        if Owner::here(env).has(&now.url) {
                            out.push_str(
                                "\n`nikothine gateway login` opens the dashboard signed in.\n",
                            );
                        }
                        out
                    }
                    GatewayStatus::Revoked { url, machine } => format!(
                        "{url} revoked the access of {machine}.\nConnect again with `{}`",
                        gateway::connect_command(url)
                    ),
                    GatewayStatus::Unreachable {
                        url,
                        machine,
                        reason,
                    } => format!(
                        "{machine} is connected to {url}, but it does not answer.\n{reason}"
                    ),
                })?;
            }
            Ok(if fine {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Command::Add {
            agent,
            no_open,
            no_wait,
        } => {
            let agent = AgentId::from(agent);
            let (name, id) = (agent.name(), agent.command());
            let later = format!(
                "Once you approve it, `nikothine gateway status` picks up the access of {name}."
            );
            match gateway::request_access(env, agent)? {
                GatewayAccess::Approved => {}
                GatewayAccess::Pending { approvals_url } => {
                    print(&format!(
                        "Approve access for {name} in your browser.\n  Open: {approvals_url}"
                    ))?;
                    open(no_open, || Owner::here(env).open_connected(&approvals_url))?;
                    if no_wait {
                        return say(&later);
                    }
                    print("Waiting for approval…")?;
                    let (every, most) = (Duration::from_secs(3), Duration::from_secs(600));
                    if !gateway::wait_for_access(env, agent, every, most)? {
                        print(&format!("No decision yet. {later}"))?;
                        return Ok(ExitCode::FAILURE);
                    }
                }
                GatewayAccess::Denied => {
                    anyhow::bail!("Access for {name} was denied in the dashboard")
                }
                GatewayAccess::None => {
                    anyhow::bail!("The request for {name} expired. Try again")
                }
            }
            let mut out = format!("{name} has access to the gateway on this machine.");
            if let GatewayStatus::Connected(now) = gateway::status(env)?
                && now
                    .agents
                    .iter()
                    .any(|a| a.agent == agent && a.setup == GatewaySetup::Missing)
            {
                let _ = write!(
                    out,
                    "\n`nikothine gateway install {id}` shows how to add it to {name}."
                );
            }
            say(&out)
        }
        Command::Disconnect { local } => {
            gateway::disconnect(env, local)?;
            let mut out = String::from(if local {
                "Forgot the gateway on this machine. Revoke the machine in the dashboard too."
            } else {
                "Disconnected. The gateway no longer accepts this machine."
            });
            let left: Vec<_> = gateway::installed(env).iter().map(|a| a.name()).collect();
            let left = match left.as_slice() {
                [all @ .., last] if !all.is_empty() => format!("{} and {last}", all.join(", ")),
                _ => left.concat(),
            };
            if !left.is_empty() {
                let _ = write!(
                    out,
                    "\nThe `{}` server is still in {}. `nikothine gateway uninstall` shows how to remove it.",
                    gateway::SERVER,
                    left
                );
            }
            say(&out)
        }
        Command::Install {
            agents,
            apply,
            json,
        } => {
            let agents: Vec<AgentId> = agents.into_iter().map(AgentId::from).collect();
            let preview = gateway::preview_install(env, &agents)?;
            if apply {
                return done(&gateway::install(env, &agents, &preview.stamp)?);
            }
            show(env, &preview, json)
        }
        Command::Uninstall {
            agents,
            apply,
            json,
        } => {
            let agents: Vec<AgentId> = agents.into_iter().map(AgentId::from).collect();
            let preview = gateway::preview_uninstall(env, &agents)?;
            if apply {
                return done(&gateway::uninstall(env, &agents, &preview.stamp)?);
            }
            show(env, &preview, json)
        }
    }
}

fn tools(count: Option<u32>) -> String {
    match count {
        Some(1) => "1 tool".into(),
        Some(n) => format!("{n} tools"),
        None => "tools unknown".into(),
    }
}

fn connected(now: &GatewayConnection) -> String {
    let mut out = format!("{} is connected to {}\n", now.machine, now.url);
    let _ = writeln!(out, "Dashboard: {}", now.dashboard_url);
    if now.pending_approvals > 0 {
        let _ = writeln!(
            out,
            "Approvals waiting in the dashboard: {} ({})",
            now.pending_approvals, now.approvals_url
        );
    }
    out.push_str("\nConnectors\n");
    if now.connectors.is_empty() {
        out.push_str("  None yet. Add them in the dashboard\n");
    }
    for c in &now.connectors {
        let state = match c.status {
            Health::Connected => "connected",
            Health::NeedsAuth => "needs sign-in",
            Health::Error => "error",
            Health::Disabled => "off",
            Health::Unknown => "unknown",
        };
        let _ = writeln!(out, "  {}: {state}, {}", c.name, tools(c.tools));
    }
    out.push_str("\nAgents\n");
    if now.agents.is_empty() && now.pending_agents.is_empty() {
        out.push_str("  None\n");
    }
    for a in &now.agents {
        let setup = match a.setup {
            GatewaySetup::Added => "added",
            GatewaySetup::Off => "added but turned off in the agent",
            GatewaySetup::Missing => "not added",
            GatewaySetup::Absent => "not installed here",
            GatewaySetup::NoAccess => "no access on this machine",
        };
        let mut off = if a.enabled { "" } else { ", access revoked" }.to_owned();
        if now.pending_agents.contains(&a.agent) {
            off.push_str(", waiting for approval");
        }
        let _ = writeln!(
            out,
            "  {}: {}, {}{off}, {setup}",
            a.agent.command(),
            a.profile.as_deref().unwrap_or("no profile"),
            tools(a.tools)
        );
    }
    let listed = |id: &AgentId| now.agents.iter().any(|a| a.agent == *id);
    for id in now.pending_agents.iter().filter(|id| !listed(id)) {
        let _ = writeln!(out, "  {}: waiting for approval", id.command());
    }
    for id in &now.claimable_agents {
        let _ = writeln!(out, "  {}: approved, not fetched yet", id.command());
    }
    let lacking = now.agents.len() < AgentId::ALL.len()
        || now
            .agents
            .iter()
            .any(|a| !a.enabled || a.setup == GatewaySetup::NoAccess);
    if now.can_add && lacking {
        out.push_str(
            "\n`nikothine gateway add <agent>` asks for access for another agent or restores it.\n",
        );
    }
    out
}

/// For the browser version of the app.
pub fn rpc(env: &Env, method: &str) -> anyhow::Result<ExitCode> {
    let input = std::io::stdin().lock();
    let answer = match method {
        "gateway" => gateway::command(env, serde_json::from_reader(input)?)?,
        "gateway_page" => {
            let url: String = serde_json::from_reader(input)?;
            gateway::page(env, &url)?.into()
        }
        _ => anyhow::bail!("there is no method {method}"),
    };
    say(&answer.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deploy_opens_the_browser_only_when_asked() {
        let (text, fine) = deploy(false, |_| panic!("nothing opens by default"));
        assert!(fine && text.contains("--cloud"));
        for link in [gateway::DOCS_URL, gateway::DEPLOY_URL] {
            assert!(text.lines().any(|l| l == link), "{text}");
        }
        let mut opened = Vec::new();
        let (_, fine) = deploy(true, |url| {
            opened.push(url.to_owned());
            true
        });
        assert!(fine);
        assert_eq!(opened, [gateway::DEPLOY_URL]);
        assert!(!deploy(true, |_| false).1);
    }
}
