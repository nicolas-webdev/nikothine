//! Read only metadata for known user settings. No contents or caller-supplied paths.
use std::{collections::BTreeMap, fs, path::Path, time::UNIX_EPOCH};

use nikothine_core::repair::protection::SETTINGS;

type Metadata = BTreeMap<String, Option<String>>;

fn read(home: &Path) -> Metadata {
    let mut files = Metadata::new();
    for path in SETTINGS {
        let stamp = match fs::symlink_metadata(home.join(path)) {
            Ok(m) if m.is_file() => {
                let Some(time) = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                else {
                    continue;
                };
                Some(format!("{}:{}", time.as_nanos(), m.len()))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            // Links and unreadable files give no evidence of a removal.
            _ => continue,
        };
        files.insert(format!("~/{path}"), stamp);
    }
    files
}

#[tauri::command]
pub async fn config_fingerprints() -> Result<Metadata, ()> {
    tokio::task::spawn_blocking(|| std::env::home_dir().map(|home| read(&home)).ok_or(()))
        .await
        .map_err(|_| ())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_include_only_stamps_and_known_filenames() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let path = home.join(".claude.json");
        assert_eq!(read(home)["~/.claude.json"], None);
        fs::write(&path, "private token").unwrap();
        fs::write(home.join(".private"), "other").unwrap();
        let before = read(home);
        assert!(!format!("{before:?}").contains("private"));
        fs::write(&path, "changed").unwrap();
        assert_ne!(before, read(home));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&path, home.join(".codex")).unwrap();
            assert!(!read(home).contains_key("~/.codex/config.toml"));
        }
    }
}
