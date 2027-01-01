use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde_yaml_ng::Value as Yaml;

use crate::env::Env;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ImportStyle {
    /// Claude Code: `@path`
    At,
    /// Antigravity: `@[label](path)`
    Label,
}

/// Splits a file into its frontmatter and the text after it.
pub fn split(full: &str) -> (Yaml, &str) {
    let none = (Yaml::Null, full);
    if !full.starts_with("---\n") {
        return none;
    }
    let Some(end) = full.find("\n---\n") else {
        return none;
    };
    match serde_yaml_ng::from_str::<Yaml>(&full[4..=end]) {
        Ok(header) if header.is_mapping() => (header, full[end + 5..].trim_start_matches('\n')),
        _ => none,
    }
}

static AT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?m)(?:^|\s)@((?:[^\s`\\]|\\ )+)").expect("valid"));
static LABEL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"@\[[^\]\n]*\]\(([^)\n]+)\)").expect("valid"));
static CODE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?ms)^```.*?^```|`[^`\n]*`").expect("valid"));

/// Files that import lines point to. A word such as `@codex` is not an import, because no such file
/// exists.
pub fn imports(env: &Env, from: &Path, text: &str, style: ImportStyle) -> Vec<PathBuf> {
    let plain = CODE.replace_all(text, "");
    let pattern = match style {
        ImportStyle::At => &AT,
        ImportStyle::Label => &LABEL,
    };
    let base = from.parent().unwrap_or(from);
    let mut out: Vec<PathBuf> = Vec::new();
    for found in pattern.captures_iter(&plain) {
        let path = found[1].replace("\\ ", " ");
        let path = path.trim_end_matches(['.', ',', ';', ':', ')']);
        let path = if path.starts_with("~/") {
            env.expand(path)
        } else {
            base.join(path)
        };
        if path.is_file() && !out.contains(&path) {
            out.push(path);
        }
    }
    out
}

static MENTION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"~/[A-Za-z0-9._/-]*(?:AGENTS|CLAUDE|GEMINI)\.md").expect("valid"));
static ON_DEMAND: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?im)(?:^[ \t]*(?:[-*][ \t]+)?|[.!?;][ \t]+)(?:before|when|if)[ \t]+([^.!?;\n]+?),[ \t]*(?:read|open|consult)\b[^.!?;\n]*\z",
    )
    .expect("valid")
});
static STARTUP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\b(?:any work|anything|startup|(?:starting|beginning) work|(?:each|every|new|first) session)\b|^(?:you )?(?:start|begin|starting|beginning)$",
    )
    .expect("valid")
});

/// Instruction files mentioned outside of imports and explicit reads for a later task.
pub fn startup_mentions(env: &Env, text: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for found in MENTION.find_iter(text) {
        let prefix = &text[..found.start()];
        let deferred = ON_DEMAND
            .captures(prefix)
            .is_some_and(|m| !STARTUP.is_match(m[1].trim()));
        if prefix.ends_with('@') || deferred {
            continue;
        }
        let path = env.expand(found.as_str());
        if path.is_file() && !out.contains(&path) {
            out.push(path);
        }
    }
    out
}

/// How much of the shorter text's lines the other one also has, from 0 to 1.
pub fn overlap(a: &str, b: &str) -> f64 {
    let lines = |s: &str| -> std::collections::HashSet<String> {
        let lines = s.lines().map(str::trim).filter(|l| l.len() > 3);
        lines.map(String::from).collect()
    };
    let (a, b) = (lines(a), lines(b));
    let shorter = a.len().min(b.len());
    // A few lines in common prove nothing.
    if shorter < 5 {
        return 0.0;
    }
    a.intersection(&b).count() as f64 / shorter as f64
}
