//! Updates nikothine on this Mac from signed releases or its source repository. The webview only
//! hands back the commit of the last check or the id of the last rollback preview.
//! It never names a source, path or command.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use nikothine_core::machine::self_update::{
    self, Check, Current, Installed, Rollback, RolledBack, Stage,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, State as Managed};

#[derive(Default)]
pub struct SelfUpdate {
    inner: Mutex<Inner>,
    stop: AtomicBool,
}

#[derive(Default)]
struct Inner {
    current: Option<Current>,
    reviewed: Option<Check>,
    stage: Option<Stage>,
    running: bool,
    /// The replaced bundle that waits to be reopened.
    reopen: Option<String>,
    /// The notes of the last release seen, from its signed manifest.
    notes: Option<String>,
}

#[derive(Serialize)]
pub struct Status {
    current: Current,
    check: Option<Check>,
    stage: Option<Stage>,
    rollback: Option<Rollback>,
    reopen: bool,
}

impl SelfUpdate {
    fn held(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ends a build in progress when the app quits.
    pub fn end(&self) {
        self.stop.store(true, Ordering::Relaxed);
        for _ in 0..30 {
            if !self.held().running {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

impl Inner {
    fn idle(&self) -> Result<(), String> {
        if self.running {
            Err("An update is already running.".into())
        } else if self.reopen.is_some() {
            Err("Reopen nikothine to finish the last update first.".into())
        } else {
            Ok(())
        }
    }

    /// Consumes the reviewed check, so one review starts one update.
    fn begin(&mut self, commit: &str, force: bool) -> Result<(), String> {
        self.idle()?;
        let check = self
            .reviewed
            .as_ref()
            .filter(|c| c.latest == commit && c.installable())
            .ok_or("Check for updates again before installing.")?;
        if !check.guards.is_empty() && !force {
            return Err(format!(
                "{} Confirm that you want to replace it.",
                check.guards.join(" ")
            ));
        }
        let released = check.release.is_some();
        if check.skipped && !force {
            return Err(if released {
                "Confirm that you want to install this version again."
            } else {
                "Confirm that you want to install this commit again."
            }
            .into());
        }
        self.reviewed = None;
        self.running = true;
        self.stage = Some(if released {
            Stage::Download
        } else {
            Stage::Fetch
        });
        Ok(())
    }

    /// Records a finished update. Returns whether to reopen at once: a warning
    /// about skipped helpers stays on screen until the user reopens.
    fn finish(&mut self, result: &Result<Installed, String>) -> bool {
        self.running = false;
        self.current = None;
        let Ok(done) = result else {
            self.stage = None;
            return false;
        };
        if done.restart {
            self.reopen = Some(done.app.clone());
        }
        done.restart && done.helpers_skipped.is_none()
    }
}

/// Quits normally and opens the bundle at `path` once this process is gone.
/// Tauri's own restart opens in the background while the old process still runs.
pub(crate) fn relaunch(app: AppHandle, path: String, after: Duration) {
    static ONCE: OnceLock<()> = OnceLock::new();
    if ONCE.set(()).is_err() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(after).await;
        match self_update::relaunch_after_exit(&path) {
            Ok(()) => app.exit(0),
            Err(_) => app.request_restart(),
        }
    });
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| "The update stopped.".to_string())?
}

#[tauri::command]
pub async fn self_update_status(update: Managed<'_, SelfUpdate>) -> Result<Status, String> {
    let known = update.held().current.clone();
    let current = match known {
        Some(current) => current,
        None => blocking(self_update::current).await?,
    };
    // Reading backups hashes every build, so it waits while an update runs.
    let quiet = update.held().idle().is_ok();
    let rollback = if quiet {
        blocking(self_update::rollback_preview).await.ok().flatten()
    } else {
        None
    };
    let mut inner = update.held();
    inner.current = Some(current.clone());
    Ok(Status {
        current,
        check: inner.reviewed.clone(),
        stage: inner.stage,
        rollback,
        reopen: inner.reopen.is_some(),
    })
}

#[tauri::command]
pub async fn self_update_check(
    app: AppHandle,
    update: Managed<'_, SelfUpdate>,
) -> Result<Check, String> {
    update.held().idle()?;
    let current = blocking(self_update::current).await?;
    update.held().current = Some(current);
    let check = blocking(self_update::check).await?;
    {
        let mut inner = update.held();
        inner.idle()?;
        inner.notes = check.release.as_ref().map(|r| r.notes_url.clone());
        inner.reviewed = Some(check.clone());
        inner.stage = None;
    }
    crate::menu_bar::set_update_available(&app, check.offered());
    Ok(check)
}

#[tauri::command]
pub async fn self_update_install(
    app: AppHandle,
    update: Managed<'_, SelfUpdate>,
    commit: String,
    force: bool,
) -> Result<Installed, String> {
    update.held().begin(&commit, force)?;
    let handle = app.clone();
    let result = blocking(move || {
        let update = handle.state::<SelfUpdate>();
        self_update::install(&commit, force, Some(&update.stop), &|stage| {
            update.held().stage = Some(stage);
        })
    })
    .await;
    let now = update.held().finish(&result);
    let done = result?;
    crate::menu_bar::set_update_available(&app, false);
    if now {
        relaunch(app, done.app.clone(), Duration::from_millis(800));
    }
    Ok(done)
}

#[tauri::command]
pub async fn self_update_rollback(
    app: AppHandle,
    update: Managed<'_, SelfUpdate>,
    id: String,
) -> Result<RolledBack, String> {
    {
        let mut inner = update.held();
        inner.idle()?;
        inner.running = true;
        inner.reviewed = None;
        inner.stage = None;
    }
    let result = blocking(move || self_update::roll_back(&id)).await;
    {
        let mut inner = update.held();
        inner.running = false;
        inner.current = None;
        if let Ok(done) = &result
            && done.restart
        {
            inner.reopen = Some(done.app.clone());
        }
    }
    let done = result?;
    crate::menu_bar::set_update_available(&app, false);
    if done.restart {
        relaunch(app, done.app.clone(), Duration::from_millis(800));
    }
    Ok(done)
}

/// Reopens the app after an update that waited to show a warning.
#[tauri::command]
pub async fn self_update_restart(
    app: AppHandle,
    update: Managed<'_, SelfUpdate>,
) -> Result<(), String> {
    let path = update
        .held()
        .reopen
        .clone()
        .ok_or("There is no update to reopen for.")?;
    relaunch(app, path, Duration::from_millis(100));
    Ok(())
}

/// Opens the notes of the release that the last check found.
#[tauri::command]
pub async fn self_update_notes(update: Managed<'_, SelfUpdate>) -> Result<(), String> {
    let url = update
        .held()
        .notes
        .clone()
        .filter(|url| url.starts_with("https://"))
        .ok_or("Check for updates again to see the release notes.")?;
    let opened = std::process::Command::new("/usr/bin/open")
        .arg(&url)
        .status();
    if opened.is_ok_and(|s| s.success()) {
        Ok(())
    } else {
        Err(format!(
            "Could not open the release notes. Visit {url} in your browser."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nikothine_core::machine::self_update::State;

    fn reviewed(state: State, guards: &[&str]) -> Inner {
        Inner {
            reviewed: Some(Check {
                state,
                current: None,
                dirty: false,
                latest: "a".repeat(40),
                repository: "https://example.com/r".into(),
                branch: "main".into(),
                guards: guards.iter().map(|g| g.to_string()).collect(),
                skipped: false,
                helpers: vec![],
                release: None,
            }),
            ..Inner::default()
        }
    }

    #[test]
    fn only_the_reviewed_commit_installs_once() {
        let commit = "a".repeat(40);
        assert!(Inner::default().begin(&commit, true).is_err());
        assert!(reviewed(State::Ahead, &[]).begin(&commit, true).is_err());
        assert!(reviewed(State::UpToDate, &[]).begin(&commit, true).is_err());
        let mut inner = reviewed(State::Available, &[]);
        assert!(inner.begin(&"b".repeat(40), false).is_err());
        inner.begin(&commit, false).unwrap();
        assert!(inner.begin(&commit, false).is_err());
        inner.running = false;
        assert!(inner.begin(&commit, false).is_err());
    }

    #[test]
    fn a_signed_update_starts_by_downloading() {
        let mut inner = reviewed(State::Available, &[]);
        inner.reviewed.as_mut().unwrap().release = Some(self_update::Release {
            version: "1.1.0".into(),
            date: "2027-01-01T00:00:00Z".into(),
            notes_url: "https://github.com/o/r/releases/tag/v1.1.0".into(),
            size: 1,
            adds_cli: None,
        });
        inner.begin(&"a".repeat(40), false).unwrap();
        assert_eq!(inner.stage, Some(Stage::Download));
    }

    #[test]
    fn guarded_builds_need_force() {
        let commit = "a".repeat(40);
        let mut inner = reviewed(State::Available, &["Dirty."]);
        assert!(inner.begin(&commit, false).is_err());
        inner.begin(&commit, true).unwrap();
    }

    #[test]
    fn skipped_commits_and_late_helpers() {
        let commit = "a".repeat(40);
        let mut inner = reviewed(State::Available, &[]);
        inner.reviewed.as_mut().unwrap().skipped = true;
        assert!(inner.begin(&commit, false).is_err());
        inner.begin(&commit, true).unwrap();

        let mut inner = reviewed(State::UpToDate, &[]);
        inner.reviewed.as_mut().unwrap().helpers = vec!["linux-aarch64".into()];
        inner.begin(&commit, false).unwrap();
    }

    #[test]
    fn reopening_waits_for_a_warning() {
        let mut done = Installed {
            commit: "a".repeat(40),
            version: "0.2.0".into(),
            app: "/Applications/nikothine.app".into(),
            cli: "/cli".into(),
            app_updated: true,
            cli_updated: true,
            helpers_updated: vec![],
            helpers_skipped: None,
            restart: true,
            log: String::new(),
        };
        let mut inner = Inner::default();
        assert!(inner.finish(&Ok(done.clone())));
        assert!(inner.idle().is_err());

        done.helpers_skipped = Some("Skipped.".into());
        let mut inner = Inner::default();
        assert!(!inner.finish(&Ok(done.clone())));
        assert_eq!(inner.reopen.as_deref(), Some(done.app.as_str()));

        done.restart = false;
        let mut inner = Inner::default();
        assert!(!inner.finish(&Ok(done)));
        assert!(inner.idle().is_ok());
        inner.stage = Some(Stage::Fetch);
        assert!(!inner.finish(&Err("no".into())));
        assert_eq!(inner.stage, None);
    }
}
