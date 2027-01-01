//! What the desktop app remembers for you: snapshots, server sets, Library
//! choices, machines, history and settings. Each value is the text the app
//! wrote. `docs/app-data.md` describes the file.

use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, anyhow, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{Env, store};

pub const FILE: &str = "app-data.json";
const FORMAT: &str = "nikothine-app-data";
const VERSION: u32 = 1;
const LARGEST: u64 = 64 * 1024 * 1024;
/// Approval for one automatic repair. It belongs to the moment it was given.
const ONE_TIME: &str = "monitor-approval";
const ACTIVITY_LIMIT: usize = 120;

pub type Entries = BTreeMap<String, String>;

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
struct Stored {
    format: String,
    version: u32,
    /// Whether the values of the webview's localStorage were taken in.
    #[serde(default)]
    migrated: bool,
    entries: Entries,
}

impl Stored {
    fn empty() -> Self {
        Stored {
            format: FORMAT.into(),
            version: VERSION,
            migrated: false,
            entries: Entries::new(),
        }
    }
}

#[derive(Serialize, Debug)]
pub struct Snapshot {
    /// Changes whenever the file does.
    pub stamp: String,
    pub entries: Entries,
}

/// `expected` is what the writer last saw. `None` means absent.
#[derive(Deserialize, Debug, Clone)]
pub struct Change {
    pub key: String,
    pub expected: Option<String>,
    pub value: Option<String>,
}

#[derive(Serialize, Debug)]
pub struct Written {
    pub stamp: String,
    /// Keys that someone else changed first. Their values stay.
    pub conflicts: Vec<String>,
    /// Everything, when the file holds more than the writer's own changes.
    pub entries: Option<Entries>,
}

pub fn path(env: &Env) -> PathBuf {
    store::folder(env).join(FILE)
}

fn local(env: &Env) -> anyhow::Result<()> {
    ensure!(!env.over_ssh, "App data is local only");
    Ok(())
}

fn stamp_of(meta: &fs::Metadata) -> String {
    format!(
        "{}:{}:{}:{}",
        meta.ino(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.len()
    )
}

fn bytes(path: &Path, shown: &str) -> anyhow::Result<Option<(Vec<u8>, String)>> {
    let meta = match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        other => other.with_context(|| format!("reading {shown}"))?,
    };
    ensure!(meta.is_file(), "{shown} is not a regular file");
    let file = fs::File::open(path).with_context(|| format!("reading {shown}"))?;
    let meta = file.metadata()?;
    let mut all = Vec::new();
    file.take(LARGEST + 1)
        .read_to_end(&mut all)
        .with_context(|| format!("reading {shown}"))?;
    ensure!(all.len() as u64 <= LARGEST, "{shown} is too large");
    Ok(Some((all, stamp_of(&meta))))
}

fn parse(all: &[u8], shown: &str) -> anyhow::Result<Stored> {
    // The error of the parser can quote the file.
    let damaged = |e: serde_json::Error| {
        anyhow!(
            "{shown} is damaged at line {}, so it stays as it is",
            e.line()
        )
    };
    #[derive(Deserialize)]
    struct Head {
        format: String,
        version: u32,
    }
    let head: Head = serde_json::from_slice(all).map_err(damaged)?;
    ensure!(head.format == FORMAT, "{shown} is not nikothine app data");
    ensure!(
        head.version == VERSION,
        "{shown} has format {}, which this nikothine cannot read. Update nikothine",
        head.version
    );
    serde_json::from_slice(all).map_err(damaged)
}

fn load(env: &Env) -> anyhow::Result<Option<(Stored, String)>> {
    local(env)?;
    let path = path(env);
    let shown = env.short(&path);
    match bytes(&path, &shown)? {
        Some((all, stamp)) => Ok(Some((parse(&all, &shown)?, stamp))),
        None => Ok(None),
    }
}

fn lock(env: &Env) -> anyhow::Result<fs::File> {
    local(env)?;
    store::lock(env).with_context(|| format!("opening {}", env.short(&store::folder(env))))
}

/// Needs the lock.
fn save(env: &Env, stored: &Stored) -> anyhow::Result<String> {
    ensure!(
        serde_json::to_vec_pretty(stored)?.len() as u64 <= LARGEST,
        "App data is too large to save"
    );
    store::write(env, FILE, stored)?;
    Ok(stamp_of(&fs::symlink_metadata(path(env))?))
}

/// `None` when there is no file yet.
pub fn read(env: &Env) -> anyhow::Result<Option<Entries>> {
    Ok(load(env)?.map(|(stored, _)| stored.entries))
}

/// Opens the file for the app. The first time, `legacy` values from the
/// webview fill in every key that is absent. Later calls ignore them.
pub fn open(env: &Env, legacy: Entries) -> anyhow::Result<Snapshot> {
    if let Some((stored, stamp)) = load(env)?
        && stored.migrated
    {
        return Ok(Snapshot {
            stamp,
            entries: stored.entries,
        });
    }
    let _lock = lock(env)?;
    let (mut stored, stamp) = load(env)?.unwrap_or((Stored::empty(), String::new()));
    let stamp = if stored.migrated {
        stamp
    } else {
        for (key, value) in legacy {
            stored.entries.entry(key).or_insert(value);
        }
        stored.migrated = true;
        save(env, &stored)?
    };
    Ok(Snapshot {
        stamp,
        entries: stored.entries,
    })
}

fn gone(env: &Env) -> anyhow::Error {
    anyhow!(
        "{} is gone. Quit and reopen nikothine",
        env.short(&path(env))
    )
}

/// `None` while the file is still the one with this stamp.
pub fn since(env: &Env, known: &str) -> anyhow::Result<Option<Snapshot>> {
    local(env)?;
    match fs::symlink_metadata(path(env)) {
        Ok(meta) if meta.is_file() && stamp_of(&meta) == known => return Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(gone(env)),
        _ => {}
    }
    let (stored, stamp) = load(env)?.ok_or_else(|| gone(env))?;
    Ok(Some(Snapshot {
        stamp,
        entries: stored.entries,
    }))
}

/// Removes a value only if it is still this one. Of several callers, one gets `true`.
pub fn take(env: &Env, key: &str, expected: &str) -> anyhow::Result<bool> {
    let _lock = lock(env)?;
    let (mut stored, _) = load(env)?.ok_or_else(|| gone(env))?;
    if stored.entries.get(key).map(String::as_str) != Some(expected) {
        return Ok(false);
    }
    stored.entries.remove(key);
    save(env, &stored)?;
    Ok(true)
}

/// Applies changes key by key, so that other processes keep theirs.
pub fn write(env: &Env, known: &str, changes: Vec<Change>) -> anyhow::Result<Written> {
    let _lock = lock(env)?;
    let (mut stored, before) = load(env)?.ok_or_else(|| gone(env))?;
    let mut others = before != known;
    let mut changed = false;
    let mut conflicts = Vec::new();
    for Change {
        key,
        expected,
        value,
    } in changes
    {
        let now = stored.entries.get(&key).cloned();
        if now == value {
            continue;
        }
        let next = if now == expected {
            value
        } else {
            others = true;
            match settle(&key, &expected, &now, &value) {
                Some(next) => next,
                None => {
                    conflicts.push(key);
                    continue;
                }
            }
        };
        if next == now {
            continue;
        }
        changed = true;
        match next {
            Some(text) => stored.entries.insert(key, text),
            None => stored.entries.remove(&key),
        };
    }
    let stamp = if changed { save(env, &stored)? } else { before };
    Ok(Written {
        stamp,
        conflicts,
        entries: others.then_some(stored.entries),
    })
}

/// Records that the app keeps by itself. The newest one is good enough.
fn derived(key: &str) -> bool {
    matches!(
        key,
        "machine-checks-v1" | "ssh-destinations" | "last-sync" | "onboarding-dismissed"
    ) || key.starts_with("[\"setup-v1\",")
        || (key.starts_with("[\"activity-v1\",") && !key.ends_with(']'))
}

/// `None` when the other writer's value has to stay.
fn settle(
    key: &str,
    expected: &Option<String>,
    now: &Option<String>,
    value: &Option<String>,
) -> Option<Option<String>> {
    if derived(key) {
        return Some(value.clone());
    }
    if key.starts_with("[\"activity-v1\",") {
        let rows = |text: &Option<String>| -> Option<Vec<Value>> {
            serde_json::from_str(text.as_deref().unwrap_or("[]")).ok()
        };
        let (old, mut all, mine) = (rows(expected)?, rows(now)?, rows(value)?);
        let fresh: Vec<Value> = mine
            .into_iter()
            .filter(|row| !old.contains(row) && !all.contains(row))
            .collect();
        all.splice(0..0, fresh);
        let at = |row: &Value| row.get("at").and_then(Value::as_f64).unwrap_or(0.0);
        all.sort_by(|a, b| at(b).total_cmp(&at(a)));
        all.truncate(ACTIVITY_LIMIT);
        return Some(Some(serde_json::to_string(&all).ok()?));
    }
    None
}

/// The text of a backup, without one-time approvals.
pub fn export(env: &Env) -> anyhow::Result<(String, usize)> {
    let Some((mut stored, _)) = load(env)? else {
        bail!(
            "{} does not exist yet. Open the nikothine app once to create it",
            env.short(&path(env))
        );
    };
    stored.entries.remove(ONE_TIME);
    let count = stored.entries.len();
    Ok((serde_json::to_string_pretty(&stored)? + "\n", count))
}

/// Never replaces a file.
pub fn export_to(target: &Path, text: &str) -> anyhow::Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(target)
        .with_context(|| format!("creating {}", target.display()))?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Imported {
    pub added: Vec<String>,
    /// Keys with another value here. Only `replace` takes the file's value.
    pub differ: Vec<String>,
    /// Keys only this Mac has. Only `replace` removes them.
    pub removed: Vec<String>,
    pub same: usize,
    /// Where the previous data went.
    pub backup: Option<PathBuf>,
}

/// Without `replace`, only keys that are absent here are taken.
pub fn import(env: &Env, from: &Path, replace: bool, apply: bool) -> anyhow::Result<Imported> {
    local(env)?;
    let shown = from.display().to_string();
    let from = fs::canonicalize(from).with_context(|| format!("reading {shown}"))?;
    let (all, _) = bytes(&from, &shown)?.ok_or_else(|| anyhow!("{shown} is gone"))?;
    let mut incoming = parse(&all, &shown)?.entries;
    incoming.remove(ONE_TIME);
    let _lock = if apply { Some(lock(env)?) } else { None };
    let (mut stored, _) = load(env)?.unwrap_or((Stored::empty(), String::new()));
    let mut result = Imported::default();
    let mut next = if replace {
        Entries::new()
    } else {
        stored.entries.clone()
    };
    for (key, value) in incoming {
        match stored.entries.get(&key) {
            None => result.added.push(key.clone()),
            Some(here) if *here == value => result.same += 1,
            Some(_) => {
                result.differ.push(key.clone());
                if !replace {
                    continue;
                }
            }
        }
        next.insert(key, value);
    }
    if replace {
        result.removed = stored
            .entries
            .keys()
            .filter(|key| !next.contains_key(*key))
            .cloned()
            .collect();
    }
    if apply && next != stored.entries {
        if replace && !stored.entries.is_empty() {
            let at = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
            let name = format!("app-data.before-import-{at}.json");
            let mut kept = stored.clone();
            kept.entries.remove(ONE_TIME);
            store::write(env, &name, &kept)?;
            result.backup = Some(store::folder(env).join(name));
        }
        stored.entries = next;
        save(env, &stored)?;
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fixture() -> (tempfile::TempDir, Env) {
        let dir = tempfile::tempdir().unwrap();
        let env = Env::new(dir.path(), vec![]);
        (dir, env)
    }

    fn entries(pairs: &[(&str, &str)]) -> Entries {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn change(key: &str, expected: Option<&str>, value: Option<&str>) -> Change {
        Change {
            key: key.into(),
            expected: expected.map(Into::into),
            value: value.map(Into::into),
        }
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    #[test]
    fn migration_happens_once_and_keeps_every_value() {
        let (_dir, env) = fixture();
        let legacy = entries(&[
            ("named-setups-v1", "[ {\"name\":\"a\"} ]"),
            ("[\"library\",\"This Mac\",\"skill:x\",\"codex\"]", "broken"),
            ("empty", ""),
        ]);
        let first = open(&env, legacy.clone()).unwrap();
        assert_eq!(first.entries, legacy);
        assert_eq!(mode(&path(&env)), 0o600);
        let again = open(&env, legacy.clone()).unwrap();
        assert_eq!(again.entries, legacy);
        assert_eq!(again.stamp, first.stamp);
        // A removed value does not come back from the webview.
        write(&env, &first.stamp, vec![change("empty", Some(""), None)]).unwrap();
        assert!(!open(&env, legacy).unwrap().entries.contains_key("empty"));
    }

    #[test]
    fn writes_persist_and_leave_no_parts() {
        let (_dir, env) = fixture();
        assert_eq!(read(&env).unwrap(), None);
        let opened = open(&env, Entries::new()).unwrap();
        fs::set_permissions(path(&env), fs::Permissions::from_mode(0o644)).unwrap();
        let done = write(&env, &opened.stamp, vec![change("a", None, Some("1"))]).unwrap();
        assert!(done.entries.is_none() && done.conflicts.is_empty());
        assert!(since(&env, &done.stamp).unwrap().is_none());
        assert_eq!(
            since(&env, &opened.stamp).unwrap().unwrap().entries,
            entries(&[("a", "1")])
        );
        assert_eq!(mode(&path(&env)), 0o600);
        assert_eq!(fs::read_dir(store::folder(&env)).unwrap().count(), 1);
    }

    #[test]
    fn damaged_files_are_never_replaced() {
        let (dir, env) = fixture();
        open(&env, entries(&[("a", "1")])).unwrap();
        let backup = dir.path().join("backup.json");
        export_to(&backup, &export(&env).unwrap().0).unwrap();
        for text in [
            "",
            "{\"format\":",
            "{}",
            r#"{"format":"nikothine-app-data","version":1}"#,
            r#"{"format":"nikothine-app-data","version":1,"entries":{"a":5}}"#,
            r#"{"format":"nikothine-app-data","version":1,"entries":{},"more":1}"#,
            r#"{"format":"nikothine-app-data","version":2,"entries":{}}"#,
            r#"{"format":"other","version":1,"entries":{}}"#,
        ] {
            fs::write(path(&env), text).unwrap();
            assert!(open(&env, Entries::new()).is_err(), "{text}");
            assert!(write(&env, "", vec![change("a", None, Some("2"))]).is_err());
            assert!(since(&env, "").is_err());
            assert!(export(&env).is_err());
            assert!(import(&env, &backup, true, true).is_err());
            assert_eq!(fs::read_to_string(path(&env)).unwrap(), text);
        }
        fs::remove_file(path(&env)).unwrap();
        assert!(write(&env, "", vec![change("a", None, Some("2"))]).is_err());
        assert!(!path(&env).exists());
        std::os::unix::fs::symlink(dir.path().join("nowhere"), path(&env)).unwrap();
        assert!(open(&env, Entries::new()).is_err());
    }

    #[test]
    fn concurrent_writers_keep_each_others_keys() {
        let (_dir, env) = fixture();
        let start = open(&env, entries(&[("shared", "0")])).unwrap();
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (env, stamp) = (&env, &start.stamp);
                scope.spawn(move || {
                    write(env, stamp, vec![change(&format!("k{i}"), None, Some("v"))]).unwrap();
                });
            }
        });
        assert_eq!(read(&env).unwrap().unwrap().len(), 9);
        let one = write(
            &env,
            &start.stamp,
            vec![change("shared", Some("0"), Some("1"))],
        )
        .unwrap();
        assert!(one.conflicts.is_empty());
        let two = write(
            &env,
            &start.stamp,
            vec![change("shared", Some("0"), Some("2"))],
        )
        .unwrap();
        assert_eq!(two.conflicts, ["shared"]);
        assert_eq!(two.entries.unwrap()["shared"], "1");
    }

    #[test]
    fn concurrent_activity_is_merged() {
        let (_dir, env) = fixture();
        let key = r#"["activity-v1",null,"/h"]"#;
        let last = format!("{key}:last");
        let old = r#"[{"at":1}]"#;
        let start = open(&env, entries(&[(key, old), (&last, "0")])).unwrap();
        let add = |row: &str, mark: &str| {
            write(
                &env,
                &start.stamp,
                vec![
                    change(key, Some(old), Some(&format!("[{row},{{\"at\":1}}]"))),
                    change(&last, Some("0"), Some(mark)),
                ],
            )
            .unwrap()
        };
        add(r#"{"at":2}"#, "a");
        let done = add(r#"{"at":3}"#, "b");
        assert!(done.conflicts.is_empty());
        let all = done.entries.unwrap();
        assert_eq!(all[key], r#"[{"at":3},{"at":2},{"at":1}]"#);
        assert_eq!(all[&last], "b");
    }

    #[test]
    fn export_and_import() {
        let (dir, env) = fixture();
        assert!(export(&env).is_err());
        open(
            &env,
            entries(&[("a", "1"), ("b", "1"), (ONE_TIME, "approved")]),
        )
        .unwrap();
        let (text, count) = export(&env).unwrap();
        assert_eq!(count, 2);
        assert!(!text.contains("approved"));
        let file = dir.path().join("out.json");
        export_to(&file, &text).unwrap();
        assert_eq!(mode(&file), 0o600);
        assert!(export_to(&file, "x").is_err());

        // Importing before the first start keeps the later migration.
        let (_other, fresh) = fixture();
        assert_eq!(import(&fresh, &file, false, false).unwrap().added.len(), 2);
        assert!(!path(&fresh).exists());
        import(&fresh, &file, false, true).unwrap();
        let opened = open(&fresh, entries(&[("a", "old"), ("c", "1")])).unwrap();
        assert_eq!(
            opened.entries,
            entries(&[("a", "1"), ("b", "1"), ("c", "1")])
        );

        write(
            &fresh,
            &opened.stamp,
            vec![change("a", Some("1"), Some("2"))],
        )
        .unwrap();
        let merged = import(&fresh, &file, false, true).unwrap();
        assert_eq!((merged.differ, merged.same), (vec!["a".to_string()], 1));
        assert_eq!(read(&fresh).unwrap().unwrap()["a"], "2");
        let replaced = import(&fresh, &file, true, true).unwrap();
        assert_eq!(replaced.removed, ["c"]);
        assert_eq!(
            read(&fresh).unwrap().unwrap(),
            entries(&[("a", "1"), ("b", "1")])
        );
        let kept = replaced.backup.unwrap();
        assert_eq!(mode(&kept), 0o600);
        import(&fresh, &kept, true, true).unwrap();
        assert_eq!(read(&fresh).unwrap().unwrap()["a"], "2");
    }

    #[test]
    fn a_value_is_taken_once() {
        let (_dir, env) = fixture();
        open(&env, entries(&[(ONE_TIME, "a")])).unwrap();
        assert!(!take(&env, ONE_TIME, "b").unwrap());
        assert!(take(&env, ONE_TIME, "a").unwrap());
        assert!(!take(&env, ONE_TIME, "a").unwrap());
    }

    #[test]
    fn ssh_helpers_have_no_access() {
        let (_dir, mut env) = fixture();
        env.over_ssh = true;
        assert!(open(&env, Entries::new()).is_err());
        assert!(read(&env).is_err());
    }
}
