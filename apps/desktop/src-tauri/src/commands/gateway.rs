//! The gateway of this Mac. The window never sees a token and cannot name a command to register.

use nikothine_core::Env;
use nikothine_core::gateway::{self, GatewayCommand};
use serde_json::Value;
use tauri::State;

use super::{Answer, Machines};

#[tauri::command]
pub async fn gateway(
    machines: State<'_, Machines>,
    session: u32,
    request: GatewayCommand,
) -> Answer<Value> {
    // Network calls do not hold up switching machines.
    machines.selected.lock().await.local_only(session)?;
    let local = machines.local.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = match request {
            GatewayCommand::Install { .. } | GatewayCommand::Uninstall { .. } => {
                Some(local.lock().map_err(|_| "Could not lock this Mac.")?)
            }
            _ => None,
        };
        Env::current()
            .and_then(|env| gateway::command(&env, request))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|_| "Could not reach the gateway.")?
}

/// Only open fixed help pages, the configured gateway and its paired dashboard.
#[tauri::command]
pub async fn open_gateway(machines: State<'_, Machines>, session: u32, url: String) -> Answer<()> {
    machines.selected.lock().await.local_only(session)?;
    tokio::task::spawn_blocking(move || {
        if url == gateway::DOCS_URL {
            return crate::about::open("gateway");
        }
        Env::current()
            .and_then(|env| gateway::open_page(&env, &url))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|_| "Could not open the browser.")?
}

/// Without an installed command, agents start the app itself as the bridge.
pub fn serve_if_asked() {
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|a| a.to_string_lossy().into_owned())
        .collect();
    if args.first().map(String::as_str) != Some("gateway") {
        return;
    }
    let agent = match args.iter().map(String::as_str).collect::<Vec<_>>()[..] {
        ["gateway", "serve", "--agent", id] => gateway::agent_named(id),
        _ => None,
    };
    let Some(agent) = agent else {
        eprintln!("usage: nikothine-desktop gateway serve --agent <id>");
        std::process::exit(2);
    };
    let served = Env::current()
        .and_then(|env| gateway::serve(&env, agent, std::io::stdin().lock(), std::io::stdout()));
    std::process::exit(if served.is_ok() { 0 } else { 1 });
}
