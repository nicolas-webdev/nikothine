use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;
use std::sync::{
    Mutex,
    mpsc::{self, Receiver, RecvTimeoutError},
};
use std::time::{Duration, Instant};
use tauri::AppHandle;

#[derive(Default)]
pub struct Watch(Mutex<Option<RecommendedWatcher>>);

const FOLDERS: &[&str] = &[
    ".agents",
    ".claude",
    ".codex",
    ".grok",
    ".config/opencode",
    ".gemini",
    ".fx",
    ".cursor",
];

fn relevant(relative: &Path) -> bool {
    if relative == Path::new(".claude.json") {
        return true;
    }
    let Some(path) = FOLDERS
        .iter()
        .find_map(|dir| relative.strip_prefix(dir).ok())
    else {
        return false;
    };
    if path.as_os_str().is_empty() {
        return true;
    }
    if path.components().any(|c| {
        matches!(
            c.as_os_str().to_str(),
            Some("skills" | "rules" | "plugins" | "skill")
        )
    }) {
        return true;
    }
    path.components().count() <= 2
        && matches!(
            path.extension().and_then(|e| e.to_str()),
            Some("md" | "mdc" | "json" | "jsonc" | "toml" | "yaml" | "yml")
        )
}

fn listen(home: &Path) -> notify::Result<(RecommendedWatcher, Receiver<()>)> {
    let (tx, rx) = mpsc::sync_channel(1);
    let root = home.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if event.map_or(true, |e| {
            !e.kind.is_access()
                && e.paths
                    .iter()
                    .any(|p| p.strip_prefix(&root).is_ok_and(relevant))
        }) {
            let _ = tx.try_send(());
        }
    })?;
    watcher.watch(home, RecursiveMode::NonRecursive)?;
    for dir in FOLDERS {
        let folder = home.join(dir);
        if folder.is_dir() {
            watcher.watch(&folder, RecursiveMode::Recursive)?;
        }
    }
    Ok((watcher, rx))
}

impl Watch {
    pub fn configure(&self, app: AppHandle, enabled: bool) -> Result<(), String> {
        let mut guard = self.0.lock().map_err(|_| "Could not stop monitoring.")?;
        *guard = None;
        if !enabled {
            return Ok(());
        }
        let env = nikothine_core::Env::current().map_err(|_| "Missing home folder.")?;
        let (watcher, rx) = listen(&env.home)
            .map_err(|_| "Could not watch the agent folders. Check file permissions.")?;
        *guard = Some(watcher);
        std::thread::spawn(move || {
            let interval = Duration::from_secs(300);
            let mut next = Instant::now() + interval;
            loop {
                match rx.recv_timeout(next.saturating_duration_since(Instant::now())) {
                    Ok(()) => {
                        std::thread::sleep(Duration::from_millis(850));
                        if matches!(rx.try_recv(), Err(mpsc::TryRecvError::Disconnected)) {
                            break;
                        }
                        crate::menu_bar::tell(
                            &app,
                            "dispatchEvent(new Event('agent-files-changed'))",
                        );
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                    Err(RecvTimeoutError::Timeout) => {}
                }
                if Instant::now() >= next {
                    next = Instant::now() + interval;
                    crate::menu_bar::tell(&app, "dispatchEvent(new Event('check-remotes'))");
                }
            }
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_edits_wake_the_monitor_and_stopping_disconnects_it() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().canonicalize().unwrap();
        std::fs::create_dir(root.join(".codex")).unwrap();
        let (watcher, rx) = listen(&root).unwrap();
        std::fs::write(root.join(".codex/AGENTS.md"), "First").unwrap();
        rx.recv_timeout(Duration::from_secs(6)).unwrap();
        drop(watcher);
        std::fs::write(root.join(".codex/AGENTS.md"), "Second").unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            match rx.recv_timeout(Duration::from_millis(50)) {
                Err(RecvTimeoutError::Disconnected) => break,
                Err(RecvTimeoutError::Timeout) if Instant::now() >= deadline => {
                    panic!("the watcher did not disconnect")
                }
                Err(RecvTimeoutError::Timeout) | Ok(()) => {}
            }
        }
    }
    #[test]
    fn watches_agent_inputs_and_ignores_session_activity() {
        for path in [
            ".codex/skills/a/SKILL.md",
            ".claude.json",
            ".config/opencode/opencode.jsonc",
            ".grok/config.toml",
            ".fx/AGENTS.md",
        ] {
            assert!(relevant(Path::new(path)));
        }
        for path in [
            "Library/Application Support/nikothine/usage.sqlite",
            ".claude/projects/foo/session.jsonl",
            ".codex/sessions/2026/log.jsonl",
            ".ssh/config",
        ] {
            assert!(!relevant(Path::new(path)));
        }
    }
}
