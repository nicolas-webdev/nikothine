//! The webview selects a machine, then names that selection on every call.
//! A late request can never fall back to this Mac or land on a new host.
pub mod gateway;
pub mod projects;

use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex};

use nikothine_core::cloud::library::{self, LibraryCommand};
use nikothine_core::cloud::server_sets;
use nikothine_core::machine::{
    Deployment, Local, Machine, Request, Updated, deploy, deploy_local as local_deploy, inspect,
    inspect_local as local_inspect,
};
use nikothine_core::profiles::setup;
use nikothine_core::{AgentId, CodingApp, Env};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{Mutex as AsyncMutex, Notify};

use crate::ssh::{Destination, Remote};
use crate::terminal::{self, Shown};

type Answer<T> = Result<T, String>;

#[derive(Default)]
pub struct Machines {
    selected: AsyncMutex<Selection>,
    switching: Notify,
    local: Arc<Mutex<Machine>>,
}

impl Machines {
    pub fn end(&self) {
        // On quit, close stdin so the other end can stop its agent, too.
        tauri::async_runtime::block_on(async {
            let _ =
                tokio::time::timeout(std::time::Duration::from_secs(5), self.select(None)).await;
        });
    }

    async fn select(&self, remote: Option<Remote>) -> Answer<u32> {
        self.switching.notify_waiters();
        let mut selected = self.selected.lock().await;
        let next = selected
            .id
            .checked_add(1)
            .ok_or("Reopen the app to switch machines.")?;
        if let Some(previous) = selected.remote.take() {
            previous.close().await;
        } else if let Ok(mut local) = self.local.lock() {
            local.end();
        }
        selected.project = None;
        selected.id = next;
        selected.reviewed_setups.clear();
        selected.shown = Shown::default();
        selected.remote = remote;
        Ok(selected.id)
    }
}

#[derive(Default)]
struct Selection {
    project: Option<projects::Choice>,
    id: u32,
    remote: Option<Remote>,
    shown: Shown,
    reviewed_setups: std::collections::BTreeMap<(String, Option<u16>), String>,
}

impl Selection {
    fn check(&self, session: u32) -> Answer<()> {
        if self.id != session {
            return Err("The selected machine has changed.".into());
        }
        Ok(())
    }

    fn local_only(&self, session: u32) -> Answer<()> {
        self.check(session)?;
        if self.remote.is_some() {
            return Err("This command is only available on this Mac.".into());
        }
        Ok(())
    }
}

#[derive(serde::Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum Failure {
    Disconnected(String),
    Request(String),
}

#[tauri::command]
pub async fn select_machine(
    machines: State<'_, Machines>,
    destination: Option<Destination>,
) -> Answer<u32> {
    // Keep the previous workspace intact until the new helper has answered.
    let remote = match destination {
        Some(destination) => Some(Remote::connect(destination).await?),
        None => None,
    };
    machines.select(remote).await
}

#[tauri::command]
pub async fn inspect_machine(destination: Destination) -> Answer<Updated> {
    tokio::task::spawn_blocking(move || inspect(&destination.host, destination.port))
        .await
        .map_err(|_| "The update stopped.".to_string())?
}

#[tauri::command]
pub async fn deploy_machine(preview: Updated, action: Deployment) -> Answer<Updated> {
    tokio::task::spawn_blocking(move || deploy(preview, action))
        .await
        .map_err(|_| "The update stopped.".to_string())?
}

#[tauri::command]
pub async fn inspect_local() -> Answer<Local> {
    tokio::task::spawn_blocking(local_inspect)
        .await
        .map_err(|_| "The update stopped.".to_string())?
}

#[tauri::command]
pub async fn deploy_local(app: AppHandle, preview: Local) -> Answer<Local> {
    let before_installed = preview.installed.clone();
    let done = tokio::task::spawn_blocking(move || local_deploy(preview))
        .await
        .map_err(|_| "The update stopped.".to_string())??;
    if done.restart && done.installed != before_installed {
        crate::self_update::relaunch(
            app,
            done.path.clone(),
            std::time::Duration::from_millis(350),
        );
    }
    Ok(done)
}

#[tauri::command]
pub async fn exchange_server_sets(
    machines: State<'_, Machines>,
    session: u32,
    repository: String,
    upload: Option<server_sets::Upload>,
) -> Answer<Option<server_sets::Snapshot>> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    tokio::task::spawn_blocking(move || {
        Env::current()
            .and_then(|env| server_sets::exchange(&env, &repository, upload))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Could not sync server sets.")?
}

#[tauri::command]
pub async fn library_source(request: LibraryCommand) -> Answer<Value> {
    tokio::task::spawn_blocking(move || {
        Env::current()
            .and_then(|env| library::command(&env, request))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Could not access the library.")?
}

/// A fleet review is separate from read-only comparisons. A confirmation
/// consumes one preview, bound to this local session and exact SSH destination.
/// The helper also regenerates the plan and checks its stamp before writing.
#[tauri::command]
pub async fn setup_peer(
    machines: State<'_, Machines>,
    session: u32,
    destination: Destination,
    request: Request,
) -> Answer<Value> {
    let mut selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let key = (destination.host.clone(), destination.port);
    match &request {
        Request::Scan | Request::PreviewEnvironment { .. } => {
            selected.reviewed_setups.remove(&key);
        }
        Request::ApplyEnvironment { stamp, .. }
            if selected.reviewed_setups.remove(&key).as_ref() == Some(stamp) => {}
        _ => return Err("Review this setup on this machine first.".into()),
    }
    let mut remote = Remote::connect(destination).await?;
    let result = async {
        let scan = remote.ask(Request::Scan).await?;
        if matches!(request, Request::Scan) {
            return Ok(scan);
        }
        let preview = matches!(request, Request::PreviewEnvironment { .. });
        let reply = remote.ask(request).await?;
        if preview {
            let stamp = reply["stamp"].as_str().ok_or("Missing setup preview.")?;
            selected.reviewed_setups.insert(key, stamp.to_owned());
        }
        Ok(reply)
    }
    .await;
    remote.close().await;
    result
}

/// A comparison peer can only supply metadata or a specifically selected
/// personal file or set of files. All writes still go through the selected session.
#[tauri::command]
pub async fn read_peer(
    machines: State<'_, Machines>,
    session: u32,
    destination: Option<Destination>,
    request: Request,
) -> Answer<Value> {
    if !matches!(
        request,
        Request::Inventory
            | Request::ShareFile { .. }
            | Request::ShareFiles { .. }
            | Request::LibraryCheck { .. }
            | Request::Health { .. }
    ) {
        return Err("This comparison is read only.".into());
    }
    machines.selected.lock().await.check(session)?;
    let result = if let Some(destination) = destination {
        let mut peer = Remote::connect(destination).await?;
        // Every peer read opens a fresh connection. Negotiate before sending a
        // batch to avoid closing the connection on older helpers.
        let reply = async {
            if request.is_batch() {
                peer.ask(Request::Scan).await?;
            }
            peer.ask(request).await
        }
        .await;
        let lost = peer.disconnected();
        peer.close().await;
        if lost {
            return Err("The comparison connection closed. Check the connection and update nikothine on that machine.".into());
        }
        reply
    } else {
        tauri::async_runtime::spawn_blocking(move || {
            Env::current()
                .and_then(|env| Machine::default().answer(&env, request))
                .map_err(|e| format!("{e:#}"))
        })
        .await
        .map_err(|_| "Could not read this Mac.")?
    };
    machines.selected.lock().await.check(session)?;
    result
}

#[tauri::command]
pub fn watch_machines(
    app: AppHandle,
    watch: State<'_, crate::monitor::Watch>,
    enabled: bool,
) -> Answer<()> {
    watch.configure(app, enabled)
}

#[tauri::command]
pub fn monitor_alert(app: AppHandle, repaired: bool) -> Answer<()> {
    let labels = crate::language::current().labels();
    let message = if repaired {
        labels.repaired
    } else {
        labels.attention
    };
    app.notification()
        .builder()
        .title("nikothine")
        .body(message)
        .show()
        .map_err(|_| labels.notification_error.into())
}

#[derive(serde::Deserialize)]
pub struct ProtectionUpdate {
    expected: std::collections::BTreeSet<String>,
    next: std::collections::BTreeSet<String>,
}

#[tauri::command]
pub async fn file_protection(
    machines: State<'_, Machines>,
    session: u32,
    update: Option<ProtectionUpdate>,
) -> Answer<Value> {
    use nikothine_core::repair::protection;
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let local = machines.local.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = local.lock().map_err(|_| "Could not lock this Mac.")?;
        let env = Env::current().map_err(|e| e.to_string())?;
        if let Some(update) = update {
            protection::save(&env, &update.expected, &update.next).map_err(|e| e.to_string())?;
        }
        let protected = protection::read(&env).map_err(|e| e.to_string())?;
        Ok(serde_json::json!({
            "settings": protection::SETTINGS,
            "instructions": protection::INSTRUCTIONS,
            "protected": protected,
        }))
    })
    .await
    .map_err(|_| "Could not check file protection.")?
}

#[tauri::command]
pub async fn save_intent(
    machines: State<'_, Machines>,
    session: u32,
    choices: std::collections::BTreeMap<String, nikothine_core::intent::Choice>,
) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    tokio::task::spawn_blocking(move || {
        Env::current()
            .and_then(|env| nikothine_core::intent::Choices::save(&env, choices))
            .map_err(|_| "Could not share skill choices with the CLI.".to_owned())
    })
    .await
    .map_err(|_| "Could not save skill choices.")?
}

#[tauri::command]
pub async fn approved_repair(
    machines: State<'_, Machines>,
    session: u32,
    approval: nikothine_core::repair::Wanted,
) -> Answer<nikothine_core::repair::Receipt> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let local = machines.local.clone();
    tokio::task::spawn_blocking(move || {
        let _guard = local.lock().map_err(|_| "Could not lock this Mac.")?;
        Env::current()
            .and_then(|env| nikothine_core::machine::approved_repair(&env, &approval))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "Could not verify the approved repair.")?
}

#[tauri::command]
pub async fn ask_machine(
    machines: State<'_, Machines>,
    session: u32,
    request: Request,
) -> Result<Value, Failure> {
    answer(&machines, session, request).await
}

async fn answer(machines: &Machines, session: u32, mut request: Request) -> Result<Value, Failure> {
    // Register before queueing so that pending reads don't delay disconnect.
    let switching = machines.switching.notified();
    tokio::pin!(switching);
    let changed = || Failure::Request("The selected machine has changed.".into());
    let mut selected = tokio::select! {
        biased;
        _ = &mut switching => return Err(changed()),
        selected = machines.selected.lock() => selected,
    };
    selected.check(session).map_err(Failure::Request)?;
    if let Some(remote) = &mut selected.remote {
        if request.local_only() {
            return Err(Failure::Request(
                "This works only on the machine itself.".into(),
            ));
        }
        // Paste and file choice both go through this boundary. The preview and
        // the import must send identical, checked text for the stamp to match.
        if let Request::PreviewImport { text, .. } | Request::ImportSetup { text, .. } =
            &mut request
        {
            *text = setup::for_transfer(text).map_err(|e| Failure::Request(e.to_string()))?;
        }
        let export = matches!(request, Request::ExportSetup { preview: false, .. });
        // Once sent, a change needs its receipt or an explicit warning. A
        // cancelled read is safe because this whole pipe is about to close.
        let result = tokio::select! {
            biased;
            _ = switching, if !request.writes() => return Err(changed()),
            result = remote.ask(request) => result,
        };
        let mut value = result.map_err(|message| {
            if remote.disconnected() {
                Failure::Disconnected(message)
            } else {
                Failure::Request(message)
            }
        })?;
        if export {
            // Validate before the webview can display or copy a remote setup.
            let bad = || Failure::Request("The machine did not return a valid setup.".into());
            let text = value["text"].as_str().ok_or_else(bad)?;
            value["text"] = Value::String(setup::for_transfer(text).map_err(|_| bad())?);
        }
        return Ok(value);
    }
    let local = machines.local.clone();
    let scanned = matches!(request, Request::Scan);
    let commands = match request {
        Request::Repairs => Some("fixes"),
        Request::ReadProposal => Some("commands"),
        _ => None,
    };
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let mut machine = local
            .lock()
            .map_err(|_| "Could not read the local workspace.")?;
        Env::current()
            .and_then(|env| machine.answer(&env, request))
            .map_err(|e| format!("{e:#}"))
    })
    .await
    .map_err(|_| Failure::Request("Could not read this Mac.".into()))?
    .map_err(Failure::Request)?;
    // Only commands in an answer from this Mac may open a local terminal.
    if scanned {
        let servers = answer["scan"]["servers"].as_array().into_iter().flatten();
        let mut shown = Vec::new();
        for server in servers {
            for (key, field) in [("add", "command"), ("places", "login")] {
                for entry in server[key].as_array().into_iter().flatten() {
                    if let Some(command) = entry[field].as_str() {
                        shown.push(command.to_owned());
                    }
                }
            }
        }
        selected.shown.add(shown.iter());
    } else if let Some(key) = commands {
        let shown: Vec<_> = answer[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| item["command"].as_str().map(str::to_owned))
            .collect();
        selected.shown.add(shown.iter());
    }
    Ok(answer)
}

const SETUP_EXTENSIONS: &[&str] = &["json"];

/// File pickers belong to this Mac. Only an explicitly chosen setup can be
/// sent for a remote import preview. No path comes from the other machine.
#[tauri::command]
pub async fn open_setup(
    app: AppHandle,
    machines: State<'_, Machines>,
    session: u32,
) -> Answer<Option<String>> {
    let selected = machines.selected.lock().await;
    selected.check(session)?;
    let remote = selected.remote.is_some();
    drop(selected);
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = app
            .dialog()
            .file()
            .add_filter(crate::language::current().labels().setup, SETUP_EXTENSIONS);
        let Some(path) = dialog.blocking_pick_file() else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        if path.metadata().map_err(|e| e.to_string())?.len() > setup::LARGEST as u64 {
            return Err("The setup exceeds 20 MB.".into());
        }
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        if remote {
            return setup::for_transfer(&text)
                .map(Some)
                .map_err(|e| e.to_string());
        }
        Ok(Some(text))
    })
    .await
    .map_err(|_| "Could not open the file chooser.".to_string())?
}

/// The selected machine prepares the export. Only the user chooses where
/// to save it, through a native dialog on this Mac.
#[tauri::command]
pub async fn export_setup(
    app: AppHandle,
    machines: State<'_, Machines>,
    session: u32,
    ids: Vec<String>,
    with_files: bool,
    reviewed: String,
) -> Result<bool, Failure> {
    let name = match ids.as_slice() {
        [one]
            if one
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)) =>
        {
            format!("{one}.nikothine.json")
        }
        _ => "profiles.nikothine.json".into(),
    };
    let result = answer(
        &machines,
        session,
        Request::ExportSetup {
            ids,
            with_files,
            preview: false,
        },
    )
    .await?;
    let selected = machines.selected.lock().await;
    selected.check(session).map_err(Failure::Request)?;
    drop(selected);
    tauri::async_runtime::spawn_blocking(move || {
        if !result["text"]
            .as_str()
            .is_some_and(|text| server_sets::reviewed_export(text, &reviewed))
        {
            return Err(Failure::Request(
                "The setup changed. Refresh the preview before saving.".into(),
            ));
        }
        let dialog = app
            .dialog()
            .file()
            .set_file_name(name)
            .add_filter(crate::language::current().labels().setup, SETUP_EXTENSIONS);
        let Some(path) = dialog.blocking_save_file() else {
            return Ok(false);
        };
        let path = path
            .into_path()
            .map_err(|e| Failure::Request(e.to_string()))?;
        std::fs::write(path, reviewed).map_err(|e| Failure::Request(e.to_string()))?;
        Ok(true)
    })
    .await
    .map_err(|_| Failure::Request("Could not open the save dialog.".into()))?
}

/// A prompt for a remote workspace must never start an agent on this Mac.
#[tauri::command]
pub async fn open_agent(
    machines: State<'_, Machines>,
    session: u32,
    agent: AgentId,
    prompt: String,
) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let env = Env::current().map_err(|e| e.to_string())?;
    let binary = env
        .find_binary(agent.command())
        .ok_or_else(|| format!("the command of {} is not installed", agent.name()))?;
    terminal::talk(agent, &binary, &prompt)
}

/// Only the two known apps can be opened, and only after a local click.
#[tauri::command]
pub async fn open_coding_app(
    machines: State<'_, Machines>,
    session: u32,
    client: CodingApp,
) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let opened = Command::new("/usr/bin/open")
        .args(["-b", client.bundle_id()])
        .status();
    if !opened.is_ok_and(|s| s.success()) {
        return Err(format!(
            "Could not open {}. Check that it is still installed.",
            client.name()
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn open_zapier(machines: State<'_, Machines>, session: u32) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.check(session)?;
    let opened = Command::new("/usr/bin/open")
        .arg("https://mcp.zapier.com/")
        .status();
    if !opened.is_ok_and(|s| s.success()) {
        return Err("Could not open Zapier. Visit https://mcp.zapier.com/ in your browser.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn open_github(machines: State<'_, Machines>, session: u32, path: String) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    if !github_path(&path) {
        return Err("Invalid GitHub path".into());
    }
    let opened = Command::new("/usr/bin/open")
        .arg(format!("https://github.com/{path}"))
        .status();
    if !opened.is_ok_and(|s| s.success()) {
        return Err("Could not open GitHub.".into());
    }
    Ok(())
}

fn github_path(path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    match parts.as_slice() {
        [_, _] => {}
        [_, _, "pull", id] if id.parse::<u64>().is_ok_and(|n| n > 0) => {}
        [_, _, "commit", id] if !id.is_empty() && id.bytes().all(|b| b.is_ascii_hexdigit()) => {}
        _ => return false,
    }
    nikothine_core::cloud::shared::valid_repo(&parts[..2].join("/"))
}

#[tauri::command]
pub async fn run_in_terminal(
    machines: State<'_, Machines>,
    session: u32,
    command: String,
) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    if let Some(script) = terminal::updates(&command) {
        return terminal::run(&script);
    }
    if command != "gh auth login --hostname github.com --web" && !selected.shown.has(&command) {
        return Err("nikothine did not show this command".into());
    }
    terminal::run(&command)
}

/// Only the native picker can supply a project root to the settings reader.
#[tauri::command]
pub async fn inspect_agents(
    app: AppHandle,
    machines: State<'_, Machines>,
    session: u32,
    project: bool,
) -> Answer<Option<crate::agent_inspection::Inspection>> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    tauri::async_runtime::spawn_blocking(move || {
        let folder = if project {
            let Some(choice) = app.dialog().file().blocking_pick_folder() else {
                return Ok(None);
            };
            Some(choice.into_path().map_err(|_| "Choose a local folder.")?)
        } else {
            None
        };
        let env = Env::current().map_err(|_| "Could not locate your home folder.")?;
        Ok(Some(crate::agent_inspection::inspect(&env, folder)))
    })
    .await
    .map_err(|_| "Could not inspect agent settings.")?
}

/// `None` when you close the dialog without a choice.
#[tauri::command]
pub async fn choose_folder(
    app: AppHandle,
    machines: State<'_, Machines>,
    session: u32,
) -> Answer<Option<PathBuf>> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog().file().blocking_pick_folder()?.into_path().ok()
    })
    .await
    .map_err(|_| "Could not open the folder chooser.".into())
}

/// Selects a file or folder in Finder. `open -R` cannot select a link whose target is gone,
/// so this opens the folder of the link.
#[tauri::command]
pub async fn show_in_finder(
    machines: State<'_, Machines>,
    session: u32,
    path: PathBuf,
) -> Answer<()> {
    let selected = machines.selected.lock().await;
    selected.local_only(session)?;
    let gone = || format!("{} is not there any more", path.display());
    if !path.is_absolute() || path.symlink_metadata().is_err() {
        return Err(gone());
    }
    let mut open = Command::new("/usr/bin/open");
    if path.exists() {
        open.arg("-R").arg(&path);
    } else {
        open.args(["-a", "Finder"])
            .arg(path.parent().ok_or_else(gone)?);
    }
    match open.status() {
        Ok(status) if status.success() => Ok(()),
        _ => Err("Finder did not answer".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copying_the_setup_needs_the_full_export_from_the_native_machine() {
        use nikothine_core::profiles::{self, Profile};
        let home = tempfile::tempdir().unwrap();
        let env = Env::new(home.path(), vec![]);
        let saved = profiles::save(
            &env,
            Profile {
                id: String::new(),
                name: "Demo".into(),
                about: String::new(),
                skills: vec!["sample".into()],
            },
        )
        .unwrap();
        let mut machine = Machine::default();
        machine.answer(&env, Request::Scan).unwrap();
        let request = |preview| Request::ExportSetup {
            ids: vec![saved.id.clone()],
            with_files: false,
            preview,
        };
        let metadata = machine.answer(&env, request(true)).unwrap();
        assert_eq!(metadata["text"], "");
        let shared = machine.answer(&env, request(false)).unwrap();
        let text = shared["text"].as_str().unwrap();
        assert!(text.contains("sample"));
        assert!(setup::for_transfer(text).is_ok());
    }

    #[test]
    fn remote_sharing_checks_both_transfer_directions() {
        tauri::async_runtime::block_on(async {
            let mut fixture = tokio::process::Command::new("/bin/sh");
            fixture.args([
                "-c",
                r#"echo nikothine/1
                read -r export
                echo '{"Ok":{"text":"{\"nikothine\":1,\"profiles\":[{\"name\":\"Demo\",\"skills\":[]}],\"extra\":\"omit\"}"}}'
                read -r import
                case "$import" in
                    *omit*) echo '{"Err":"Sent an extra field"}' ;;
                    *) echo '{"Ok":true}' ;;
                esac"#,
            ]);
            let machines = Machines::default();
            let id = machines
                .select(Some(Remote::start(fixture).await.unwrap()))
                .await
                .unwrap();
            let export = Request::ExportSetup {
                ids: vec!["demo".into()],
                with_files: false,
                preview: false,
            };
            let result = answer(&machines, id, export).await.ok().unwrap();
            let text = result["text"].as_str().unwrap();
            assert!(text.contains("Demo"));
            assert!(!text.contains("omit"));
            let import = |text: &str| Request::PreviewImport {
                text: text.into(),
                take_skills: false,
            };
            assert!(matches!(
                answer(&machines, id, import("invalid")).await,
                Err(Failure::Request(_))
            ));
            let pasted = r#"{"nikothine":1,"extra":"omit"}"#;
            assert_eq!(
                answer(&machines, id, import(pasted)).await.ok(),
                Some(Value::Bool(true))
            );
        });
    }

    #[test]
    fn github_links_only_open_repositories_commits_and_pull_requests() {
        for path in [
            "me/nikothine-settings",
            "team/agent_rules.v2/commit/12abc",
            "team/.rules/pull/42",
        ] {
            assert!(github_path(path));
        }
        for path in [
            "../settings",
            "me/..",
            "me/repo/../settings",
            "me/repo/pull/0",
            "me/repo?tab=x",
            "me/repo/commit/x",
        ] {
            assert!(!github_path(path));
        }
    }

    #[test]
    fn switching_cancels_a_stalled_read_and_never_sends_a_queued_write() {
        tauri::async_runtime::block_on(async {
            let mut fixture = tokio::process::Command::new("/bin/sh");
            fixture.args(["-c", "echo nikothine/1; read -r scan; read -r unexpected"]);
            let machines = Machines::default();
            let pipe = Remote::start(fixture).await.unwrap();
            let id = machines.select(Some(pipe)).await.unwrap();
            assert!(machines.selected.lock().await.local_only(id).is_err());
            let read = answer(&machines, id, Request::Scan);
            let write = answer(&machines, id, Request::Undo { id: "old".into() });
            let switch = machines.select(None);
            let (read, write, next) =
                tokio::time::timeout(std::time::Duration::from_secs(2), async {
                    tokio::join!(biased; read, write, switch)
                })
                .await
                .unwrap();
            assert!(matches!(read, Err(Failure::Request(_))));
            assert!(matches!(write, Err(Failure::Request(_))));
            let selected = machines.selected.lock().await;
            assert!(selected.local_only(next.unwrap()).is_ok());
            assert!(selected.check(id).is_err());
        });
    }

    #[test]
    fn switching_waits_for_an_in_flight_receipt() {
        tauri::async_runtime::block_on(async {
            let mut fixture = tokio::process::Command::new("/bin/sh");
            fixture.args([
                "-c",
                r#"echo nikothine/1; read -r op; echo '{"Ok":{"undone":true}}'"#,
            ]);
            let machines = Machines::default();
            let pipe = Remote::start(fixture).await.unwrap();
            let id = machines.select(Some(pipe)).await.unwrap();
            let write = answer(&machines, id, Request::Undo { id: "old".into() });
            let (reply, next) = tokio::join!(biased; write, machines.select(None));
            assert_eq!(reply.ok().unwrap()["undone"], true);
            assert_ne!(next.unwrap(), id);
        });
    }

    #[test]
    fn rejects_stale_requests_even_after_returning_to_this_mac() {
        let selected = Selection {
            id: 3,
            ..Selection::default()
        };
        assert!(selected.local_only(1).is_err());
        assert!(selected.check(2).is_err());
        assert!(selected.local_only(3).is_ok());
    }
}
