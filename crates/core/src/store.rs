//! nikothine's own small files. A reader sees the old or the new one, and never half of one.

use std::fs;
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use anyhow::{Context, anyhow};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::env::Env;

const MAC: &str = "Library/Application Support/nikothine";
/// The default of `XDG_DATA_HOME`. The variable itself is left out on purpose: an SSH session
/// and a login shell can disagree about it, and both must find the same data.
const XDG: &str = ".local/share/nikothine";

/// Where nikothine keeps its data, from the home folder.
pub const DATA_DIR: &str = if cfg!(target_os = "macos") { MAC } else { XDG };

/// Where removed folders go, from the home folder.
pub const TRASH_DIR: &str = if cfg!(target_os = "macos") {
    ".Trash"
} else {
    ".local/share/Trash/files"
};

pub(crate) fn folder(env: &Env) -> PathBuf {
    folder_in(&env.home)
}

pub(crate) fn folder_in(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join(MAC)
    } else {
        xdg_folder(home)
    }
}

/// Earlier versions used the macOS folder on Linux too. It moves in one step, so that nothing
/// is half moved. While it cannot move, it stays in use where it is.
fn xdg_folder(home: &Path) -> PathBuf {
    let new = home.join(XDG);
    let old = home.join(MAC);
    if new.symlink_metadata().is_ok() || old.symlink_metadata().is_err() {
        return new;
    }
    let moved = || -> std::io::Result<()> {
        let about = fs::symlink_metadata(&old)?;
        // A relative link would point elsewhere after the move.
        if !about.is_dir() {
            return Err(std::io::ErrorKind::Unsupported.into());
        }
        let lock = fs::File::open(&old)?;
        // Waits for a writer, or for another nikothine that is moving the folder.
        lock.lock()?;
        if new.symlink_metadata().is_ok() {
            return Ok(());
        }
        fs::create_dir_all(home.join(".local/share"))?;
        fs::rename(&old, &new)
    };
    if moved().is_ok() || new.symlink_metadata().is_ok() {
        // Only empty folders go.
        let _ = fs::remove_dir(home.join("Library/Application Support"));
        let _ = fs::remove_dir(home.join("Library"));
        new
    } else {
        old
    }
}

/// `None` when there is no such file yet.
pub fn read<T: DeserializeOwned>(env: &Env, name: &str) -> anyhow::Result<Option<T>> {
    let path = folder(env).join(name);
    let bytes = match fs::read(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        other => other.with_context(|| format!("reading {}", env.short(&path)))?,
    };
    // The error of the parser can quote the file.
    serde_json::from_slice(&bytes).map(Some).map_err(|e| {
        let path = env.short(&path);
        anyhow!(
            "{path} is damaged at line {}, so it stays as it is",
            e.line()
        )
    })
}

/// Hold it from reading to writing, so that no other nikothine writes in between.
pub fn lock(env: &Env) -> anyhow::Result<fs::File> {
    let dir = folder(env);
    let mut private = fs::DirBuilder::new();
    private.mode(0o700).recursive(true).create(&dir)?;
    let lock = fs::File::open(&dir)?;
    lock.lock()?;
    Ok(lock)
}

/// Needs the lock.
pub fn write(env: &Env, name: &str, value: &impl Serialize) -> anyhow::Result<()> {
    let path = folder(env).join(name);
    let part = folder(env).join(format!(".{name}.part"));
    // A run that stopped halfway can have left it.
    let _ = fs::remove_file(&part);
    let write = || -> std::io::Result<()> {
        let mut open = fs::OpenOptions::new();
        let mut file = open.write(true).create_new(true).mode(0o600).open(&part)?;
        file.write_all(&serde_json::to_vec_pretty(value)?)?;
        file.sync_all()?;
        fs::rename(&part, &path)
    };
    write().with_context(|| format!("writing {}", env.short(&path)))
}

/// Needs the lock.
pub fn remove(env: &Env, name: &str) -> anyhow::Result<()> {
    match fs::remove_file(folder(env).join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_data_moves_out_of_the_macos_folder_once() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let (old, new) = (home.join(MAC), home.join(XDG));
        assert_eq!(xdg_folder(home), new);
        assert!(!new.exists(), "looking creates nothing");

        fs::create_dir_all(old.join("changes/1")).unwrap();
        fs::write(old.join("changes/1/receipt.json"), "{}").unwrap();
        assert_eq!(xdg_folder(home), new);
        assert!(new.join("changes/1/receipt.json").is_file());
        assert!(!home.join("Library").exists());

        // What an older version writes later is neither merged nor removed.
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("profiles.json"), "[]").unwrap();
        assert_eq!(xdg_folder(home), new);
        assert!(old.join("profiles.json").is_file());
    }

    #[test]
    fn linux_data_that_cannot_move_stays_in_use() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let old = home.join(MAC);
        fs::create_dir_all(&old).unwrap();
        fs::write(home.join(".local"), "in the way").unwrap();
        assert_eq!(xdg_folder(home), old);
    }
}
