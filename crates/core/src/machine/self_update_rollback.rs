//! Swaps the app, CLI and Linux helpers on this Mac with their backups.
use super::super::{
    HELPER_IDS, helper_installed, install_file, part_outdated, regular_file, run_local_script,
    stamp_commit,
};
use super::*;

const MEMORY: &str = if cfg!(target_os = "macos") {
    "Library/Application Support/nikothine/update-state.json"
} else {
    ".local/share/nikothine/update-state.json"
};

/// What later checks should know about earlier updates. Only commits and fingerprints.
#[derive(Serialize, Deserialize, Default, PartialEq, Debug)]
#[serde(default)]
struct Memory {
    /// Commits the user rolled back from.
    skipped: Vec<String>,
    /// Fingerprints of the builds that the last update or rollback put in place.
    together: Vec<String>,
}

impl Memory {
    fn read(home: &Path) -> Self {
        let path = crate::store::folder_in(home).join("update-state.json");
        if !regular_file(&path) || fs::metadata(&path).is_ok_and(|m| m.len() > 65536) {
            return Self::default();
        }
        fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn write(&self, home: &Path) -> Result<(), String> {
        let path = crate::store::folder_in(home).join("update-state.json");
        let failed = || format!("Could not write ~/{MEMORY}.");
        let dir = path.parent().ok_or_else(failed)?;
        fs::create_dir_all(dir).map_err(|_| failed())?;
        let staged = super::super::unique_path(dir, "state");
        let bytes = serde_json::to_vec_pretty(self).map_err(|_| failed())?;
        let written = private_file(&staged, true)
            .and_then(|mut f| f.write_all(&bytes).map_err(|_| failed()))
            .and_then(|()| fs::rename(&staged, &path).map_err(|_| failed()));
        if written.is_err() {
            let _ = fs::remove_file(&staged);
        }
        written
    }
}

pub(in super::super) fn clean_build(exe: &Path, version: &str) -> bool {
    let build = Build::read(exe, Some(version.to_owned()));
    // Only a matching source record gives the full commit.
    !build.dirty && build.commit.as_deref().is_some_and(full_commit)
}

pub(in super::super) fn skipped(home: &Path, commit: &str) -> bool {
    Memory::read(home)
        .skipped
        .iter()
        .any(|s| same_commit(s, commit))
}

fn backup_of(live: &Path) -> PathBuf {
    live.with_file_name(".nikothine-backups").join("previous")
}

struct Slot {
    id: &'static str,
    live: PathBuf,
    backup: PathBuf,
}

impl Slot {
    fn all(env: &LocalEnv) -> Vec<Slot> {
        let slot = |id, live: PathBuf| Slot {
            id,
            backup: backup_of(&live),
            live,
        };
        if env.released && !cfg!(target_os = "macos") {
            return cli_installed_path(env)
                .map(|p| slot("cli", p))
                .into_iter()
                .collect();
        }
        let mut slots = vec![slot("app", installed_target(env))];
        slots.extend(cli_installed_path(env).map(|p| slot("cli", p)));
        slots.extend(HELPER_IDS.map(|id| slot(id, helper_installed(env, id))));
        slots
    }

    fn hash(&self, path: &Path) -> Result<Option<String>, String> {
        if self.id == "app" {
            app_hash(path)
        } else {
            file_hash(path)
        }
    }

    fn version(&self, path: &Path) -> Option<String> {
        match self.id {
            "app" => app_version(path),
            "cli" => embedded_version(path).or_else(|| cli_version(path)),
            _ => embedded_version(path),
        }
    }

    fn label(&self) -> String {
        match self.id {
            "app" => "app".into(),
            "cli" => "command-line tool".into(),
            id => format!("{} helper", id.trim_start_matches("linux-")),
        }
    }

    fn swap(&self, from: &str, to: &str, tools: Option<&Path>) -> Result<(), String> {
        if self.id == "app" {
            run_local_script(
                &self.live,
                &format!("rollback {from} {to} {to}"),
                &[],
                tools,
            )?;
        } else {
            let bytes = fs::read(&self.backup)
                .map_err(|_| format!("Could not read the backup of the {}.", self.label()))?;
            if crate::hash::sha256_hex(&bytes) != to {
                return Err(CHANGED.into());
            }
            install_file(
                &self.live,
                &self.backup,
                &bytes,
                to,
                self.id == "cli",
                &self.label(),
            )?;
        }
        if self.hash(&self.live)?.as_deref() != Some(to)
            || self.hash(&self.backup)?.as_deref() != Some(from)
        {
            return Err(format!(
                "Could not verify the {} and its backup.",
                self.label()
            ));
        }
        Ok(())
    }
}

const CHANGED: &str = "The installation or its backup changed. Review the rollback again.";

fn commit_of(version: &Option<String>) -> Option<String> {
    version.as_deref().and_then(stamp_commit).map(str::to_owned)
}

/// Notes which parts one update replaced, so a rollback undoes just those.
pub(in super::super) fn remember_update(env: &LocalEnv, plan: &Local) {
    let mut memory = Memory::read(&env.home);
    let mut changed: Vec<(String, Option<String>)> = Vec::new();
    if let Some(now) = &plan.available
        && plan.installed.as_ref() != Some(now)
    {
        changed.push((now.clone(), commit_of(&plan.available_version)));
    }
    for part in plan.cli.iter().chain(&plan.helpers) {
        if part_outdated(part)
            && let Some(now) = &part.available
        {
            changed.push((now.clone(), commit_of(&part.available_version)));
        }
    }
    if changed.is_empty() {
        return;
    }
    // Parts that catch up with the same commit join the ones updated before.
    let mut together = Vec::new();
    for slot in Slot::all(env) {
        if let Ok(Some(hash)) = slot.hash(&slot.live)
            && memory.together.contains(&hash)
            && let Some(commit) = commit_of(&slot.version(&slot.live))
            && changed.iter().any(|(_, c)| c.as_ref() == Some(&commit))
        {
            together.push(hash);
        }
    }
    memory.skipped.retain(|s| {
        !changed
            .iter()
            .any(|(_, c)| c.as_ref().is_some_and(|c| same_commit(s, c)))
    });
    together.extend(changed.into_iter().map(|(hash, _)| hash));
    memory.together = together;
    // Without this note a rollback falls back to comparing commits.
    let _ = memory.write(&env.home);
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RollbackPart {
    /// `app`, `cli` or a helper such as `linux-aarch64`.
    pub id: String,
    pub path: String,
    pub version: Option<String>,
    pub previous: Option<String>,
    pub installed: String,
    pub backup: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Rollback {
    /// Names exactly this swap.
    pub id: String,
    pub parts: Vec<RollbackPart>,
    /// The running app is the one that would be replaced.
    pub restart: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RolledBack {
    pub version: Option<String>,
    pub app: String,
    pub app_changed: bool,
    pub parts: Vec<RollbackPart>,
    pub restart: bool,
}

fn plan(env: &LocalEnv) -> Result<Vec<(Slot, RollbackPart)>, String> {
    let mut found = Vec::new();
    for slot in Slot::all(env) {
        let store = slot.live.with_file_name(".nikothine-backups");
        if !fs::symlink_metadata(&store).is_ok_and(|m| m.is_dir()) {
            continue;
        }
        let (Some(installed), Some(backup)) = (slot.hash(&slot.live)?, slot.hash(&slot.backup)?)
        else {
            continue;
        };
        if installed == backup {
            continue;
        }
        let part = RollbackPart {
            id: slot.id.into(),
            path: text(&slot.live),
            version: slot.version(&slot.live),
            previous: slot.version(&slot.backup),
            installed,
            backup,
        };
        found.push((slot, part));
    }
    let memory = Memory::read(&env.home);
    if found
        .iter()
        .any(|(_, p)| memory.together.contains(&p.installed))
    {
        found.retain(|(_, p)| memory.together.contains(&p.installed));
    } else if let Some(lead) = found.first().and_then(|(_, p)| commit_of(&p.version)) {
        // Updates made by older versions left no note. A backup from another
        // round of updates stays where it is.
        found.retain(|(_, p)| commit_of(&p.version).is_none_or(|c| c == lead));
    }
    Ok(found)
}

fn preview(env: &LocalEnv, found: &[(Slot, RollbackPart)]) -> Option<Rollback> {
    if found.is_empty() {
        return None;
    }
    let parts: Vec<_> = found.iter().map(|(_, p)| p.clone()).collect();
    let id = crate::hash::sha256_hex(&serde_json::to_vec(&parts).ok()?);
    let restart = found.iter().any(|(slot, _)| {
        slot.id == "app"
            && env
                .running_app
                .as_ref()
                .is_some_and(|r| same_path(r, &slot.live))
    });
    Some(Rollback { id, parts, restart })
}

fn own_copy(env: &LocalEnv) -> Result<(), String> {
    if env.released && cfg!(target_os = "macos") {
        signed::own_cli(env)?;
    }
    Ok(())
}

pub(super) fn preview_in(env: &LocalEnv) -> Result<Option<Rollback>, String> {
    own_copy(env)?;
    Ok(preview(env, &plan(env)?))
}

pub(super) fn roll_back_in(
    env: &LocalEnv,
    id: &str,
    tools: Option<&Path>,
) -> Result<RolledBack, String> {
    own_copy(env)?;
    let _lock = Lock::take(&env.home)?;
    let found = plan(env)?;
    let reviewed = preview(env, &found).ok_or("There is no previous build to roll back to.")?;
    if reviewed.id != id {
        return Err(CHANGED.into());
    }
    for (slot, _) in &found {
        if slot.id == "cli" && !machine_handshake(&slot.backup) {
            return Err(
                "The previous command-line tool did not start correctly. Nothing was changed."
                    .into(),
            );
        }
    }
    // The app goes last, as in an update.
    let order: Vec<_> = found.iter().rev().collect();
    for (done, (slot, part)) in order.iter().enumerate() {
        if let Err(error) = slot.swap(&part.installed, &part.backup, tools) {
            let mut lost = Vec::new();
            for (slot, part) in order[..done].iter().rev() {
                if slot.swap(&part.backup, &part.installed, tools).is_err() {
                    lost.push(slot.label());
                }
            }
            return Err(if lost.is_empty() {
                format!("The rollback failed. {error}")
            } else {
                format!(
                    "The rollback failed. {error} Check the {}: its backup is in .nikothine-backups.",
                    lost.join(", ")
                )
            });
        }
    }

    let mut memory = Memory::default();
    for (_, part) in &found {
        memory.together.push(part.backup.clone());
        // Going forward again leaves nothing to skip.
        let forward = check_upgrade(part.previous.as_deref(), part.version.as_deref()).is_err();
        if let Some(left) = commit_of(&part.version)
            && !forward
            && commit_of(&part.previous).as_ref() != Some(&left)
            && !memory.skipped.contains(&left)
        {
            memory.skipped.push(left);
        }
    }
    memory
        .write(&env.home)
        .map_err(|e| format!("Rolled back, but nikothine may offer the same update again. {e}"))?;
    Ok(RolledBack {
        version: reviewed.parts[0].previous.clone(),
        app: text(&installed_target(env)),
        app_changed: found.iter().any(|(slot, _)| slot.id == "app"),
        parts: reviewed.parts,
        restart: reviewed.restart,
    })
}

/// What a rollback would swap. `None` when there is no backup.
pub fn rollback_preview() -> Result<Option<Rollback>, String> {
    preview_in(&local_env()?)
}

/// Swaps the reviewed parts with their backups. Needs no network.
pub fn roll_back(id: &str) -> Result<RolledBack, String> {
    roll_back_in(&local_env()?, id, None)
}
