//! Shows how the `SKILL.md` of two copies differ.

use std::path::Path;

use anyhow::{Context, ensure};
use serde::Serialize;
use similar::{ChangeTag, TextDiff};

use crate::model::Scan;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Both,
    First,
    Second,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Line {
    pub side: Side,
    pub text: String,
}

/// Changed lines with a few unchanged lines around them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Hunk {
    /// The line in the first copy where this part starts.
    pub line: usize,
    pub lines: Vec<Line>,
}

const LINES_AROUND: usize = 3;

/// Both paths must be copies that `scan` found, so that this cannot open any other file.
pub fn compare(scan: &Scan, first: &Path, second: &Path) -> anyhow::Result<Vec<Hunk>> {
    let read = |id: &Path| -> anyhow::Result<String> {
        ensure!(
            scan.copies.iter().any(|c| c.id == id),
            "{} is not a skill from the last scan",
            id.display()
        );
        let path = id.join("SKILL.md");
        let bytes = std::fs::read(&path).with_context(|| path.display().to_string())?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    };
    let (first, second) = (read(first)?, read(second)?);
    Ok(hunks(&first, &second, LINES_AROUND))
}

pub(crate) fn hunks(first: &str, second: &str, around: usize) -> Vec<Hunk> {
    let diff = TextDiff::from_lines(first, second);
    let groups = diff.grouped_ops(around);
    let hunks = groups.iter().map(|group| Hunk {
        line: group.first().map_or(0, |op| op.old_range().start) + 1,
        lines: group
            .iter()
            .flat_map(|op| diff.iter_changes(op))
            .map(|change| Line {
                side: match change.tag() {
                    ChangeTag::Equal => Side::Both,
                    ChangeTag::Delete => Side::First,
                    ChangeTag::Insert => Side::Second,
                },
                text: change.value().trim_end_matches(['\r', '\n']).to_string(),
            })
            .collect(),
    });
    hunks.collect()
}
