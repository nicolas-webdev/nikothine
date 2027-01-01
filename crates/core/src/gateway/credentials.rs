//! The tokens of this machine, in a file that only its user can read.
//!
//! Owner keys are kept apart, see `owner.rs`.
//!
//! Why a file and not the macOS Keychain: nikothine is ad hoc signed, so every rebuild has a new
//! signature. The Keychain then asks again whether this program may read the item. Agents start
//! `nikothine gateway serve` without a window or a person at hand, and that prompt would stall or
//! break them. A 0600 file in a 0700 folder also works the same way on Linux. The tokens can be
//! revoked one machine at a time in the dashboard, and none of them can approve or administer.
//!
//! On Linux the folder is `~/.local/state/nikothine/gateway`. `XDG_STATE_HOME` is left out on
//! purpose: agents start the bridge with a reduced environment, and the bridge must find what
//! the shell saved.

use std::collections::BTreeMap;
use std::fmt;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use anyhow::{Context, anyhow, bail, ensure};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::{AgentId, Env};

const FILE: &str = "credentials.json";
const LARGEST: u64 = 256 << 10;

/// A token. It has no `Display`, and `Debug` hides it.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Secret(String);

impl Secret {
    pub fn new(text: &str) -> Secret {
        Secret(text.into())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }

    /// Visible ASCII only, so that it fits in a header.
    pub fn valid(&self) -> bool {
        !self.0.is_empty() && self.0.len() <= 4096 && self.0.bytes().all(|b| b.is_ascii_graphic())
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Secret(hidden)")
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Credentials {
    pub origin: String,
    /// Where the dashboard is, when the gateway named another origin at pairing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dashboard: Option<String>,
    pub machine_id: String,
    pub machine_name: String,
    pub machine_token: Secret,
    pub agents: BTreeMap<AgentId, Secret>,
}

impl Credentials {
    /// The origin of the dashboard.
    pub fn dashboard(&self) -> &str {
        self.dashboard.as_deref().unwrap_or(&self.origin)
    }
}

pub fn folder(env: &Env) -> PathBuf {
    let old = crate::store::folder(env).join("gateway");
    if cfg!(target_os = "macos") {
        return old;
    }
    linux_folder(&env.home, old)
}

/// nikothine 0.1 used the macOS folder on Linux too. A connection made there stays in use.
fn linux_folder(home: &Path, old: PathBuf) -> PathBuf {
    let new = home.join(".local/state/nikothine/gateway");
    let has = |dir: &Path| {
        [FILE, "owner-keys.json"]
            .iter()
            .any(|name| fs::symlink_metadata(dir.join(name)).is_ok())
    };
    if !has(&new) && has(&old) { old } else { new }
}

/// Hold it from reading to writing, so that no other nikothine writes in between.
pub fn lock(env: &Env) -> anyhow::Result<fs::File> {
    if cfg!(target_os = "macos") {
        return crate::store::lock(env);
    }
    let dir = private_folder(env)?;
    let lock = fs::File::open(&dir)?;
    lock.lock()?;
    Ok(lock)
}

fn mine(about: &fs::Metadata) -> bool {
    about.uid() == rustix::process::geteuid().as_raw()
}

/// Makes the folder, or takes away the rights of others on one that exists.
fn private_folder(env: &Env) -> anyhow::Result<PathBuf> {
    let dir = folder(env);
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)
        .with_context(|| format!("Could not make {}", env.short(&dir)))?;
    let about = fs::symlink_metadata(&dir)?;
    ensure!(
        about.is_dir() && mine(&about),
        "{} is not a folder of yours",
        env.short(&dir)
    );
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
    Ok(dir)
}

pub fn read<T: DeserializeOwned>(env: &Env, name: &str) -> anyhow::Result<Option<T>> {
    let dir = folder(env);
    let path = dir.join(name);
    let shown = || env.short(&path);
    match fs::symlink_metadata(&dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e).with_context(|| format!("Could not read {}", shown())),
        Ok(about) => ensure!(
            about.is_dir() && mine(&about),
            "{} is not a folder of yours",
            env.short(&dir)
        ),
    }
    let opened = fs::OpenOptions::new()
        .read(true)
        .custom_flags((rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK).bits() as i32)
        .open(&path);
    let file = match opened {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        other => other.with_context(|| format!("Could not read {}", shown()))?,
    };
    let about = file.metadata()?;
    ensure!(
        about.is_file() && mine(&about),
        "{} is not a file of yours",
        shown()
    );
    if about.mode() & 0o077 != 0 {
        bail!(
            "Other users can read {}. Revoke this machine in the dashboard, delete that file and connect again",
            shown()
        );
    }
    let mut bytes = Vec::new();
    file.take(LARGEST).read_to_end(&mut bytes)?;
    // The error of the parser can quote the file.
    serde_json::from_slice(&bytes).map(Some).map_err(|_| {
        anyhow!(
            "{} is damaged. Delete it and connect again with `nikothine gateway connect <url>`",
            shown()
        )
    })
}

pub fn write(env: &Env, name: &str, value: &impl Serialize) -> anyhow::Result<()> {
    let dir = private_folder(env)?;
    let path = dir.join(name);
    let part = dir.join(format!(".{name}.{}.part", std::process::id()));
    let _ = fs::remove_file(&part);
    let done = put(&part, &path, value);
    if done.is_err() {
        let _ = fs::remove_file(&part);
    }
    done.with_context(|| format!("Could not write {}", env.short(&path)))
}

fn put(part: &Path, path: &Path, value: &impl Serialize) -> anyhow::Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(part)?;
    file.set_permissions(fs::Permissions::from_mode(0o600))?;
    file.write_all(&serde_json::to_vec_pretty(value)?)?;
    file.sync_all()?;
    fs::rename(part, path)?;
    Ok(())
}

pub fn remove(env: &Env, name: &str) -> anyhow::Result<()> {
    let path = folder(env).join(name);
    match fs::remove_file(&path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            Err(e).with_context(|| format!("Could not remove {}", env.short(&path)))
        }
        _ => Ok(()),
    }
}

pub fn load(env: &Env) -> anyhow::Result<Option<Credentials>> {
    read(env, FILE)
}

pub fn save(env: &Env, credentials: &Credentials) -> anyhow::Result<()> {
    write(env, FILE, credentials)
}

pub fn forget(env: &Env) -> anyhow::Result<()> {
    remove(env, FILE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_keeps_tokens_in_the_state_folder() {
        let home = tempfile::tempdir().unwrap();
        let old = home
            .path()
            .join("Library/Application Support/nikothine/gateway");
        let new = home.path().join(".local/state/nikothine/gateway");
        assert_eq!(linux_folder(home.path(), old.clone()), new);
        fs::create_dir_all(&old).unwrap();
        assert_eq!(linux_folder(home.path(), old.clone()), new);
        fs::write(old.join(FILE), "{}").unwrap();
        assert_eq!(linux_folder(home.path(), old.clone()), old);
        fs::create_dir_all(&new).unwrap();
        fs::write(new.join(FILE), "{}").unwrap();
        assert_eq!(linux_folder(home.path(), old), new);
    }
}
