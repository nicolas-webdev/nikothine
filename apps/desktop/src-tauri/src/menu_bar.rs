//! The item in the menu bar. The window counts the problems, because only it knows which ones you
//! ignore, and tells the result to this file. The update item follows the last check for a newer commit.

use crate::language::{self, Language};
use std::sync::Mutex;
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
    update: MenuItem<Wry>,
    app_update: Mutex<MenuItem<Wry>>,
    manage: MenuItem<Wry>,
    again: MenuItem<Wry>,
    open: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

static UPDATE_AVAILABLE: AtomicBool = AtomicBool::new(false);

fn update_label(language: Language, available: bool) -> &'static str {
    if available {
        language.labels().update
    } else {
        language.labels().check
    }
}

pub(crate) fn set_update_available(app: &AppHandle, available: bool) {
    UPDATE_AVAILABLE.store(available, Ordering::Relaxed);
    if let Some(lines) = app.try_state::<Lines>() {
        let _ = set_update_items(&lines);
    }
}

fn set_update_items(lines: &Lines) -> tauri::Result<()> {
    let text = update_label(
        language::current(),
        UPDATE_AVAILABLE.load(Ordering::Relaxed),
    );
    // Never hold a lock across a call to the UI thread.
    let app_update = lines
        .app_update
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    for item in [&lines.update, &app_update] {
        item.set_text(text)?;
        item.set_enabled(true)?;
    }
    Ok(())
}

fn app_menu(handle: &AppHandle, language: Language) -> tauri::Result<MenuItem<Wry>> {
    let labels = language.labels();
    let pkg = handle.package_info();
    let config = handle.config();
    let about = AboutMetadata {
        name: Some(pkg.name.clone()),
        version: Some(pkg.version.to_string()),
        copyright: config.bundle.copyright.clone(),
        authors: config.bundle.publisher.clone().map(|p| vec![p]),
        credits: Some(labels.description.into()),
        ..Default::default()
    };
    let update = MenuItem::with_id(
        handle,
        "app-update",
        update_label(language, UPDATE_AVAILABLE.load(Ordering::Relaxed)),
        true,
        None::<&str>,
    )?;
    let settings = MenuItem::with_id(handle, "app-settings", labels.settings, true, Some("Cmd+,"))?;
    let line = || PredefinedMenuItem::separator(handle);
    let app_sub = Submenu::with_items(
        handle,
        pkg.name.clone(),
        true,
        &[
            &PredefinedMenuItem::about(handle, Some(labels.about), Some(about))?,
            &line()?,
            &update,
            &settings,
            &line()?,
            &PredefinedMenuItem::services(handle, Some(labels.services))?,
            &line()?,
            &PredefinedMenuItem::hide(handle, Some(labels.hide))?,
            &PredefinedMenuItem::hide_others(handle, Some(labels.hide_others))?,
            &line()?,
            &PredefinedMenuItem::quit(handle, Some(labels.quit))?,
        ],
    )?;
    let file = Submenu::with_items(
        handle,
        labels.file,
        true,
        &[&PredefinedMenuItem::close_window(
            handle,
            Some(labels.close),
        )?],
    )?;
    let edit = Submenu::with_items(
        handle,
        labels.edit,
        true,
        &[
            &PredefinedMenuItem::undo(handle, Some(labels.undo))?,
            &PredefinedMenuItem::redo(handle, Some(labels.redo))?,
            &line()?,
            &PredefinedMenuItem::cut(handle, Some(labels.cut))?,
            &PredefinedMenuItem::copy(handle, Some(labels.copy))?,
            &PredefinedMenuItem::paste(handle, Some(labels.paste))?,
            &PredefinedMenuItem::select_all(handle, Some(labels.select_all))?,
        ],
    )?;
    let view = Submenu::with_items(
        handle,
        labels.view,
        true,
        &[&PredefinedMenuItem::fullscreen(
            handle,
            Some(labels.fullscreen),
        )?],
    )?;
    let window = Submenu::with_items(
        handle,
        labels.window,
        true,
        &[
            &PredefinedMenuItem::minimize(handle, Some(labels.minimize))?,
            &PredefinedMenuItem::maximize(handle, Some(labels.zoom))?,
            &line()?,
            &PredefinedMenuItem::close_window(handle, Some(labels.close))?,
        ],
    )?;
    let help = Submenu::new(handle, labels.help, true)?;
    for (page, label) in crate::about::help(language) {
        help.append(&MenuItem::with_id(
            handle,
            format!("help:{page}"),
            label,
            true,
            None::<&str>,
        )?)?;
    }
    let menu = Menu::with_items(handle, &[&app_sub, &file, &edit, &view, &window, &help])?;
    handle.set_menu(menu)?;
    Ok(update)
}

pub fn build(app: &App) -> tauri::Result<()> {
    let item = |id: &str, text: &str, on: bool| MenuItem::with_id(app, id, text, on, None::<&str>);
    let labels = language::current().labels();
    let problems = item("problems", labels.reading, true)?;
    let profiles = Submenu::new(app, labels.profiles, true)?;
    let manage = item("profiles", labels.manage, true)?;
    profiles.append(&manage)?;
    let again = item("again", labels.again, true)?;
    let open_item = item("open", labels.open, true)?;
    let quit = item("quit", labels.quit, true)?;
    let read = item("read", labels.unread, false)?;
    let update = item("update", labels.check, true)?;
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
            &again,
            &open_item,
            &line()?,
            &quit,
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
    let app_update = app_menu(app.handle(), language::current())?;
    app.manage(Lines {
        profiles,
        problems,
        read,
        update,
        app_update: Mutex::new(app_update),
        manage,
        again,
        open: open_item,
        quit,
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

/// The webview resolves "system" and its local preference on each load.
/// Rebuild the application menu, keeping the tray and user profile items.
#[tauri::command]
pub fn set_language(
    app: AppHandle,
    lines: State<'_, Lines>,
    language: Language,
) -> Result<(), String> {
    if language == language::current() {
        return Ok(());
    }
    let change = || -> tauri::Result<()> {
        let labels = language.labels();
        let update = app_menu(&app, language)?;
        let previous = std::mem::replace(
            &mut *lines.app_update.lock().unwrap_or_else(|e| e.into_inner()),
            update,
        );
        drop(previous);
        lines.manage.set_text(labels.manage)?;
        lines.profiles.set_text(labels.profiles)?;
        lines.again.set_text(labels.again)?;
        lines.open.set_text(labels.open)?;
        lines.quit.set_text(labels.quit)?;
        lines.problems.set_text(labels.reading)?;
        lines.read.set_text(labels.unread)?;
        language::select(language);
        set_update_items(&lines)
    };
    change().map_err(|e| e.to_string())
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
    let labels = language::current().labels();
    let dialog = app.dialog().message(message).title(labels.profiles);
    let (send, answer) = tokio::sync::oneshot::channel();
    let dialog = if apply {
        dialog.buttons(MessageDialogButtons::OkCancelCustom(
            if more { labels.next } else { labels.apply }.into(),
            labels.cancel.into(),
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
        assert_eq!(update_label(Language::Ja, false), "アップデートを確認…");
        assert_eq!(update_label(Language::Ja, true), "アップデートがあります…");
        assert_eq!(update_label(Language::En, false), "Check for updates…");
        assert_eq!(update_label(Language::En, true), "Update available…");
    }
}
