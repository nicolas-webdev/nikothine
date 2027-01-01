mod about;
mod activity;
mod agent_inspection;
mod app_data;
mod commands;
mod language;
mod menu_bar;
mod monitor;
mod self_update;
mod ssh;
mod terminal;
#[cfg(test)]
mod types;

use tauri::{Manager, RunEvent, WindowEvent};

fn main() {
    commands::gateway::serve_if_asked();
    // An installed app can serve an SSH pipe without opening a window.
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("machine")) {
        let result = nikothine_core::Env::current().and_then(|env| {
            nikothine_core::machine::serve(&env, std::io::stdin().lock(), std::io::stdout().lock())
        });
        if result.is_err() {
            std::process::exit(1);
        }
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(menu_bar::InstallLink::default())
        .manage(monitor::Watch::default())
        .manage(commands::Machines::default())
        .manage(self_update::SelfUpdate::default())
        .invoke_handler(tauri::generate_handler![
            activity::config_fingerprints,
            app_data::app_data,
            commands::file_protection,
            commands::save_intent,
            commands::exchange_server_sets,
            commands::select_machine,
            commands::ask_machine,
            commands::setup_peer,
            commands::read_peer,
            commands::inspect_machine,
            commands::deploy_machine,
            commands::inspect_local,
            commands::deploy_local,
            self_update::self_update_status,
            self_update::self_update_check,
            self_update::self_update_install,
            self_update::self_update_rollback,
            self_update::self_update_restart,
            self_update::self_update_notes,
            commands::library_source,
            commands::watch_machines,
            commands::monitor_alert,
            commands::approved_repair,
            commands::open_setup,
            commands::export_setup,
            commands::choose_folder,
            commands::projects::choose_project,
            commands::projects::preview_project,
            commands::projects::apply_project,
            commands::inspect_agents,
            commands::show_in_finder,
            commands::open_github,
            commands::open_zapier,
            commands::gateway::gateway,
            commands::gateway::open_gateway,
            commands::open_coding_app,
            about::open_about_link,
            commands::run_in_terminal,
            commands::open_agent,
            menu_bar::set_language,
            menu_bar::show_status,
            menu_bar::take_install_link,
            menu_bar::set_profile_menu,
            menu_bar::review_profile,
            menu_bar::refresh_update_menu,
        ])
        .on_menu_event(menu_bar::on_menu_event)
        .setup(|app| Ok(menu_bar::build(app)?))
        // The menu bar goes on counting, so closing the window only hides it.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start nikothine")
        .run(|app, event| match event {
            RunEvent::Exit => {
                app.state::<self_update::SelfUpdate>().end();
                app.state::<commands::Machines>().end();
            }
            // A click in the Dock. The variant exists only on macOS.
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => menu_bar::open(app),
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => menu_bar::open_link(app, urls),
            _ => {}
        });
}
