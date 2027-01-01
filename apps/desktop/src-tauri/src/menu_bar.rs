//! The item in the menu bar. The window counts the problems, because only it knows which ones you
//! ignore, and tells the result to this file. The update item follows the last check for a newer commit.

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Deserialize;
use tauri::image::Image;
use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{App, AppHandle, Manager, State, Wry, include_image};

const ID: &str = "status";

/// The mark in the doorway, as in the window.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mark {
    Ok,
    Warn,
    Bad,
    /// Nothing is read yet, or not all of it could be. The doorway is empty.
    Unread,
}

impl Mark {
    fn image(self) -> Image<'static> {
        match self {
            Mark::Ok => include_image!("icons/menu-bar/ok.png"),
            Mark::Warn => include_image!("icons/menu-bar/warn.png"),
            Mark::Bad => include_image!("icons/menu-bar/bad.png"),
            Mark::Unread => include_image!("icons/menu-bar/unread.png"),
        }
    }
}

/// The lines of the menu that change.
pub struct Lines {
    profiles: Submenu<Wry>,
    problems: MenuItem<Wry>,
    read: MenuItem<Wry>,
    update: Vec<MenuItem<Wry>>,
}

static UPDATE_AVAILABLE: AtomicBool = AtomicBool::new(false);

fn update_label(available: bool) -> &'static str {
    if available {
        "Update available…"
    } else {
        "Check for updates…"
    }
}

pub(crate) fn set_update_available(app: &AppHandle, available: bool) {
    UPDATE_AVAILABLE.store(available, Ordering::Relaxed);
    if let Some(lines) = app.try_state::<Lines>() {
        let _ = set_update_items(&lines);
    }
}

fn set_update_items(lines: &Lines) -> tauri::Result<()> {
    let text = update_label(UPDATE_AVAILABLE.load(Ordering::Relaxed));
    for item in &lines.update {
        item.set_text(text)?;
        item.set_enabled(true)?;
    }
    Ok(())
}

fn app_menu(app: &App) -> tauri::Result<MenuItem<Wry>> {
    let handle = app.handle();
    let pkg = handle.package_info();
    let config = handle.config();
    let about = AboutMetadata {
        name: Some(pkg.name.clone()),
        version: Some(pkg.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        credits: config.bundle.short_description.clone(),
        ..Default::default()
    };
    let update = MenuItem::with_id(
        handle,
        "app-update",
        update_label(false),
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(handle, "app-settings", "Settings…", true, Some("Cmd+,"))?;
    let line = || PredefinedMenuItem::separator(handle);
    let app_sub = Submenu::with_items(
        handle,
        pkg.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(handle, None, Some(about))?,
            &line()?,
            &update,
            &settings,
            &line()?,
            &PredefinedMenuItem::services(handle, None)?,
            &line()?,
            &PredefinedMenuItem::hide(handle, None)?,
            &PredefinedMenuItem::hide_others(handle, None)?,
            &line()?,
            &PredefinedMenuItem::quit(handle, None)?,
        ],
    )?;
    let file = Submenu::with_items(
        handle,
        "File",
        true,
        &[&PredefinedMenuItem::close_window(handle, None)?],
    )?;
    let edit = Submenu::with_items(
        handle,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(handle, None)?,
            &PredefinedMenuItem::redo(handle, None)?,
            &line()?,
            &PredefinedMenuItem::cut(handle, None)?,
            &PredefinedMenuItem::copy(handle, None)?,
            &PredefinedMenuItem::paste(handle, None)?,
            &PredefinedMenuItem::select_all(handle, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        handle,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(handle, None)?],
    )?;
    let window = Submenu::with_items(
        handle,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(handle, None)?,
            &PredefinedMenuItem::maximize(handle, None)?,
            &line()?,
            &PredefinedMenuItem::close_window(handle, None)?,
        ],
    )?;
    let help = Submenu::new(handle, "Help", true)?;
    for (page, label) in crate::about::help() {
        help.append(&MenuItem::with_id(
            handle,
            format!("help:{page}"),
            label,
            true,
            None::<&str>,
        )?)?;
    }
    let menu = Menu::with_items(handle, &[&app_sub, &file, &edit, &view, &window, &help])?;
    app.set_menu(menu)?;
    Ok(update)
}

pub fn build(app: &App) -> tauri::Result<()> {
    let item = |id: &str, text: &str, on: bool| MenuItem::with_id(app, id, text, on, None::<&str>);
    let problems = item("problems", "Reading…", true)?;
    let profiles = Submenu::new(app, "Switch skill profile", true)?;
    profiles.append(&item("profiles", "Manage profiles…", true)?)?;
    let read = item("read", "Not read yet", false)?;
    let update = item("update", update_label(false), true)?;
    let line = || PredefinedMenuItem::separator(app);
    let menu = Menu::with_items(
        app,
        &[
            &problems,
            &read,
            &line()?,
            &profiles,
            &line()?,
            &update,
            &line()?,
            &item("again", "Read Again", true)?,
            &item("open", "Open nikothine", true)?,
            &line()?,
            &item("quit", "Quit nikothine", true)?,
        ],
    )?;
    TrayIconBuilder::with_id(ID)
        .icon_templated(Mark::Unread.image())
        .tooltip("nikothine")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "profiles" => {
                tell(app, "location.hash = '#/profiles'");
                open(app);
            }
            id if id.starts_with("profile:") => {
                if let Ok(detail) = serde_json::to_string(&id["profile:".len()..]) {
                    tell(app, &format!("dispatchEvent(new CustomEvent('switch-profile', {{ detail: {detail} }}))"));
                }
            }
            "update" => show_update(app),
            "again" => tell(app, "dispatchEvent(new Event('read-again'))"),
            "problems" => {
                tell(app, "location.hash = '#/repair'");
                open(app);
            }
            "open" => open(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    // A hidden web view slows its own timers, so the beat comes from here.
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(std::time::Duration::from_secs(300));
            tell(&handle, "dispatchEvent(new Event('refresh-tick'))");
        }
    });
    let app_update = app_menu(app)?;
    app.manage(Lines {
        profiles,
        problems,
        read,
        update: vec![update, app_update],
    });
    Ok(())
}

pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "app-update" => show_update(app),
        "app-settings" => {
            tell(app, "location.hash = '#/settings'");
            open(app);
        }
        id => {
            if let Some(page) = id.strip_prefix("help:") {
                let _ = crate::about::open(page);
            }
        }
    }
}

fn show_update(app: &AppHandle) {
    tell(
        app,
        "if (location.hash === '#/settings') dispatchEvent(new Event('app-update')); \
         else location.hash = '#/settings'; dispatchEvent(new Event('check-for-updates'))",
    );
    open(app);
}

pub(crate) fn tell(app: &AppHandle, script: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(script);
    }
}

/// Shows the window again after you closed it.
pub fn open(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
pub fn refresh_update_menu(lines: State<'_, Lines>) -> Result<(), String> {
    set_update_items(&lines).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn show_status(
    app: AppHandle,
    lines: State<'_, Lines>,
    mark: Mark,
    count: Option<String>,
    problems: String,
    read: String,
) -> Result<(), String> {
    let show = || -> tauri::Result<()> {
        lines.problems.set_text(&problems)?;
        lines.read.set_text(read)?;
        if let Some(tray) = app.tray_by_id(ID) {
            tray.set_icon_templated(Some(mark.image()))?;
            tray.set_title(count)?;
            tray.set_tooltip(Some(format!("nikothine: {problems}")))?;
        }
        Ok(())
    };
    show().map_err(|e| e.to_string())
}

/// Keep a cold-start URL until the window has finished first-run onboarding.
/// Its content is never interpolated into script or fetched automatically.
#[derive(Default)]
pub struct InstallLink(std::sync::Mutex<Option<String>>);

#[cfg(target_os = "macos")]
pub fn open_link(app: &AppHandle, urls: Vec<tauri::Url>) {
    if let Some(url) = urls
        .into_iter()
        .find(|url| url.scheme() == "nikothine" && url.as_str().len() <= 2048)
    {
        if let Ok(mut last) = app.state::<InstallLink>().0.lock() {
            *last = Some(url.to_string());
        }
        tell(app, "dispatchEvent(new Event('install-link'))");
        open(app);
    }
}

#[tauri::command]
pub fn take_install_link(link: State<'_, InstallLink>) -> Option<String> {
    link.0.lock().ok()?.take()
}

#[tauri::command]
pub fn set_profile_menu(
    lines: State<'_, Lines>,
    profiles: Vec<(String, String)>,
) -> Result<(), String> {
    let update = || -> tauri::Result<()> {
        let menu = &lines.profiles;
        // Preserve the final Manage profiles item.
        for _ in 1..menu.items()?.len() {
            menu.remove_at(0)?;
        }
        let app = menu.app_handle();
        for (index, (id, name)) in profiles.iter().enumerate() {
            let item = MenuItem::with_id(
                app,
                format!("profile:{id}"),
                format!("{name}…"),
                true,
                None::<&str>,
            )?;
            menu.insert(&item, index)?;
        }
        if !profiles.is_empty() {
            menu.insert(&PredefinedMenuItem::separator(app)?, profiles.len())?;
        }
        Ok(())
    };
    update().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn review_profile(
    app: AppHandle,
    message: String,
    apply: bool,
    more: bool,
) -> Result<bool, String> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    let dialog = app.dialog().message(message).title("Switch skill profile");
    let (send, answer) = tokio::sync::oneshot::channel();
    let dialog = if apply {
        dialog.buttons(MessageDialogButtons::OkCancelCustom(
            if more { "Next" } else { "Apply changes" }.into(),
            "Cancel".into(),
        ))
    } else {
        dialog
    };
    dialog.show(move |yes| {
        let _ = send.send(yes);
    });
    answer
        .await
        .map(|yes| apply && yes)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_item_offers_a_check_or_the_available_update() {
        assert_eq!(update_label(false), "Check for updates…");
        assert_eq!(update_label(true), "Update available…");
    }
}
