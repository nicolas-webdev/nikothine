use std::sync::LazyLock;

use regex::Regex;

use crate::model::Manifest;

/// What a `SKILL.md` asks of the agent that loads it. Read once for each copy.
#[derive(Debug, Default)]
pub struct Facts {
    pub bytes: usize,
    pub lines: usize,
    pub frontmatter_bytes: usize,
    /// Fields that change how a skill runs, with their line.
    pub fields: Vec<At>,
    pub shell_line: Option<u32>,
    pub arguments: Option<u32>,
    /// Variables of Claude Code without a fallback, such as `CLAUDE_SKILL_DIR`.
    pub variables: Vec<At>,
    pub mcp_servers: Vec<At>,
    /// MCP servers named in the description. The skill is about them.
    pub main_servers: Vec<String>,
    pub skills: Vec<At>,
    /// Folders of agents, such as `.claude`.
    pub agent_folders: Vec<At>,
    pub commands: Vec<At>,
    pub made_for: Option<At>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct At {
    pub what: String,
    pub line: u32,
}

/// Fields that do something. Fields such as `license` or `argument-hint` can be ignored safely.
const ACTIVE_FIELDS: &[&str] = &[
    "context",
    "disable-model-invocation",
    "disallowed-tools",
    "effort",
    "hooks",
    "model",
    "paths",
];

macro_rules! pattern {
    ($name:ident, $regex:literal) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($regex).expect("valid"));
    };
}

// The text after the backtick starts like a command, so prose about the syntax does not match.
pattern!(SHELL_LINE, r"(?m)(?:^|\s)!`[A-Za-z0-9./~$][^`\n]*`|^```!");
pattern!(ARGUMENTS, r"\$\{?ARGUMENTS\b");
pattern!(VARIABLE, r"\$(CLAUDE_[A-Z_]+)|\$\{(CLAUDE_[A-Z_]+)\}");
// An explicitly Claude Desktop clause does not ask any of the scanned agents for a server.
pattern!(
    MCP,
    r"(?x)
      (?i:\b(?:in|on|for)\s+(?:the\s+)?Claude\s+Desktop(?:\s+app)?\s*[,:]) [^.!?;\n]*
      |
      \bmcp__([A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*)__"
);
pattern!(
    SKILL,
    r"`/?([a-z0-9][a-z0-9-]*)` skill\b|\bthe ([a-z0-9]+(?:-[a-z0-9]+)+) skill\b"
);
pattern!(
    AGENT_FOLDER,
    r"(?:~|\$HOME|\$\{HOME\})/(\.claude|\.codex|\.grok|\.gemini|\.cursor|\.fx|\.config/opencode)\b"
);
pattern!(ALLOWED_COMMAND, r"\bBash\(([A-Za-z0-9._-]+)");
pattern!(
    PRODUCT,
    r"\b(Claude|Codex|Grok|OpenCode|Antigravity|Gemini CLI|Cursor)\b"
);

pub fn read(text: &str, manifest: &Manifest) -> Facts {
    let end = frontmatter_end(text);
    let head = &text[..end];
    let field = |name: &str| {
        let line = head
            .lines()
            .position(|l| l.split(':').next().map(str::trim_end) == Some(name))?;
        Some((u32::try_from(line).ok()? + 1, head.lines().nth(line)?))
    };
    let mut fields = Vec::new();
    for name in ACTIVE_FIELDS {
        let is_off = |line: &str| line.ends_with(": false");
        if let Some((line, _)) = field(name).filter(|(_, l)| !is_off(l)) {
            let what = name.to_string();
            fields.push(At { what, line });
        }
    }
    let allowed = field("allowed-tools");
    let commands = allowed.map(|(line, _)| {
        let from = head
            .lines()
            .take(line as usize - 1)
            .map(|l| l.len() + 1)
            .sum();
        all(&ALLOWED_COMMAND, text, from, end)
    });
    let made_for = field("compatibility").and_then(|(line, text)| {
        let what = text.split_once(':')?.1.trim().trim_matches('"').to_string();
        PRODUCT.is_match(&what).then_some(At { what, line })
    });
    let description = manifest.description.as_deref().unwrap_or_default();
    let main_servers = MCP
        .captures_iter(description)
        .filter_map(|c| c.get(1))
        .map(|server| server.as_str().to_string());
    Facts {
        bytes: text.len(),
        lines: text.lines().count(),
        frontmatter_bytes: end,
        fields,
        shell_line: SHELL_LINE
            .find_at(text, end)
            .map(|m| line_at(text, m.end())),
        arguments: ARGUMENTS.find_at(text, end).map(|m| line_at(text, m.end())),
        variables: all(&VARIABLE, text, end, text.len()),
        mcp_servers: all(&MCP, text, 0, text.len()),
        main_servers: main_servers.collect(),
        skills: all(&SKILL, text, end, text.len()),
        agent_folders: all(&AGENT_FOLDER, text, end, text.len()),
        commands: commands.unwrap_or_default(),
        made_for,
    }
}

/// The first place of each different match between two positions.
fn all(pattern: &Regex, text: &str, from: usize, to: usize) -> Vec<At> {
    let mut out: Vec<At> = Vec::new();
    for found in pattern.captures_iter(&text[from..to]) {
        let Some(group) = found.iter().skip(1).flatten().next() else {
            continue;
        };
        if !out.iter().any(|a| a.what == group.as_str()) {
            out.push(At {
                what: group.as_str().to_string(),
                line: line_at(text, from + group.start()),
            });
        }
    }
    out
}

fn line_at(text: &str, position: usize) -> u32 {
    let before = &text.as_bytes()[..position];
    before.iter().filter(|b| **b == b'\n').count() as u32 + 1
}

fn frontmatter_end(text: &str) -> usize {
    if !text.starts_with("---") {
        return 0;
    }
    let mut at = 0;
    for (i, line) in text.split_inclusive('\n').enumerate() {
        at += line.len();
        if i > 0 && line.trim_end() == "---" {
            return at;
        }
    }
    0
}
