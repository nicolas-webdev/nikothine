use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, params};

use super::{Kind, Use};
use crate::model::AgentId;

/// How far a log was read. A log only grows, so the next run starts at `offset`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Mark {
    pub offset: u64,
    pub size: u64,
    /// Seconds since 1970, of the last change.
    pub changed: i64,
    /// The first lines of a log name its session and project. Later lines do not repeat them.
    pub session: Option<String>,
    pub project: Option<String>,
}

pub struct Store(Connection);

const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS uses (
        key TEXT NOT NULL,
        agent TEXT NOT NULL,
        kind TEXT NOT NULL,
        skill TEXT NOT NULL,
        session TEXT NOT NULL,
        project TEXT,
        at INTEGER NOT NULL,
        PRIMARY KEY (agent, key, skill)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS logs (
        path TEXT PRIMARY KEY,
        offset INTEGER NOT NULL,
        size INTEGER NOT NULL,
        changed INTEGER NOT NULL,
        session TEXT,
        project TEXT
    ) WITHOUT ROWID;
";

impl Store {
    pub fn path(home: &Path) -> PathBuf {
        crate::store::folder_in(home).join("usage.sqlite")
    }

    pub fn open(home: &Path) -> anyhow::Result<Self> {
        let path = Self::path(home);
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let db = Connection::open(path)?;
        db.busy_timeout(std::time::Duration::from_secs(10))?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.execute_batch(SCHEMA)?;
        Ok(Store(db))
    }

    pub fn marks(&self) -> anyhow::Result<HashMap<PathBuf, Mark>> {
        let mut query = self
            .0
            .prepare("SELECT path, offset, size, changed, session, project FROM logs")?;
        let rows = query.query_map([], |r| {
            let mark = Mark {
                offset: r.get::<_, i64>(1)? as u64,
                size: r.get::<_, i64>(2)? as u64,
                changed: r.get(3)?,
                session: r.get(4)?,
                project: r.get(5)?,
            };
            Ok((PathBuf::from(r.get::<_, String>(0)?), mark))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Saves uses and marks together, so an interrupted run counts nothing twice or never.
    pub fn save(&mut self, uses: &[Use], marks: &[(PathBuf, Mark)]) -> anyhow::Result<()> {
        let tx = self.0.transaction()?;
        {
            let mut insert = tx.prepare(
                "INSERT OR IGNORE INTO uses (key, agent, kind, skill, session, project, at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )?;
            for u in uses {
                insert.execute(params![
                    u.key,
                    u.agent.command(),
                    kind_name(u.kind),
                    u.skill,
                    u.session,
                    u.project,
                    u.at
                ])?;
            }
            let mut mark =
                tx.prepare("INSERT OR REPLACE INTO logs VALUES (?1, ?2, ?3, ?4, ?5, ?6)")?;
            for (path, m) in marks {
                mark.execute(params![
                    path.to_string_lossy(),
                    m.offset as i64,
                    m.size as i64,
                    m.changed,
                    m.session,
                    m.project
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn uses(&self) -> anyhow::Result<Vec<Use>> {
        let mut query = self.0.prepare(
            "SELECT key, agent, kind, skill, session, project, at FROM uses ORDER BY at",
        )?;
        let rows = query.query_map([], |r| {
            let agent: String = r.get(1)?;
            let kind: String = r.get(2)?;
            let agent = AgentId::ALL.into_iter().find(|a| a.command() == agent);
            let kind = KINDS.into_iter().find(|k| kind_name(*k) == kind);
            let (Some(agent), Some(kind)) = (agent, kind) else {
                return Ok(None);
            };
            Ok(Some(Use {
                key: r.get(0)?,
                agent,
                kind,
                skill: r.get(3)?,
                session: r.get(4)?,
                project: r.get(5)?,
                at: r.get(6)?,
            }))
        })?;
        let rows: Vec<Option<Use>> = rows.collect::<Result<_, _>>()?;
        Ok(rows.into_iter().flatten().collect())
    }
}

const KINDS: [Kind; 3] = [Kind::Called, Kind::Typed, Kind::Read];

fn kind_name(kind: Kind) -> &'static str {
    match kind {
        Kind::Called => "called",
        Kind::Typed => "typed",
        Kind::Read => "read",
    }
}
