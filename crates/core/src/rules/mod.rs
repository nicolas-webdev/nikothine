//! What can go wrong when an agent loads a skill. A rule is amber when part of the skill is lost
//! and red when the skill cannot do its job. When in doubt, a rule stays amber or says nothing.

mod facts;

use std::collections::BTreeSet;

pub use facts::{Facts, read};

use crate::env::Env;
use crate::mcp;
use crate::model::{AgentId, Effect, Entry, Finding, Scope};

/// What an agent does with the parts of a skill that go beyond plain text.
struct Traits {
    /// Its folder, as written in skills.
    folder: &'static str,
    /// Names of the agent in a `compatibility` field.
    products: &'static [&'static str],
    fields: &'static [&'static str],
    shell_lines: bool,
    arguments: bool,
    variables: &'static [&'static str],
    needs_description: bool,
    frontmatter_limit: Option<usize>,
    /// Lines and bytes that arrive when the skill starts.
    read_limit: Option<(usize, usize)>,
}

const PLAIN: Traits = Traits {
    folder: "",
    products: &[],
    fields: &[],
    shell_lines: false,
    arguments: false,
    variables: &[],
    needs_description: true,
    frontmatter_limit: None,
    read_limit: None,
};

/// Sources: the skills page of each agent's documentation, and `~/.grok/docs/user-guide/08-skills.md`.
/// The frontmatter limit of Grok was measured with Grok 2.0.25.
fn traits(agent: AgentId) -> Traits {
    match agent {
        AgentId::ClaudeCode => Traits {
            folder: ".claude",
            products: &["Claude"],
            fields: &[
                "context",
                "disable-model-invocation",
                "disallowed-tools",
                "effort",
                "hooks",
                "model",
                "paths",
            ],
            shell_lines: true,
            arguments: true,
            needs_description: false,
            ..PLAIN
        },
        AgentId::Codex => Traits {
            folder: ".codex",
            products: &["Codex"],
            // Without a description, Codex does not load the skill at all.
            needs_description: false,
            ..PLAIN
        },
        AgentId::Grok => Traits {
            folder: ".grok",
            // Skills written for the product before its rename name the old one.
            products: &["Grok", "Cursor"],
            fields: &["disable-model-invocation", "effort", "model"],
            arguments: true,
            variables: &[
                "CLAUDE_SKILL_DIR",
                "CLAUDE_SESSION_ID",
                "CLAUDE_PLUGIN_ROOT",
                "CLAUDE_PLUGIN_DATA",
            ],
            needs_description: false,
            frontmatter_limit: Some(4096),
            read_limit: Some((usize::MAX, 100_000)),
            ..PLAIN
        },
        AgentId::OpenCode => Traits {
            folder: ".config/opencode",
            products: &["OpenCode"],
            fields: &["disable-model-invocation"],
            ..PLAIN
        },
        AgentId::Antigravity => Traits {
            folder: ".gemini",
            products: &["Antigravity", "Gemini CLI"],
            read_limit: Some((800, 46_080)),
            ..PLAIN
        },
        AgentId::Fx => Traits {
            folder: ".fx",
            ..PLAIN
        },
    }
}

/// What the rules need to know about one agent on this Mac.
pub struct Context<'a> {
    pub env: &'a Env,
    pub agent: AgentId,
    pub servers: BTreeSet<String>,
    /// Plain names of the skills this agent loads.
    pub loaded: BTreeSet<&'a str>,
    /// Plain names of all skills on this Mac.
    pub known: &'a BTreeSet<String>,
}

pub fn check(cx: &Context, entry: &Entry, facts: &Facts, has_description: bool) -> Vec<Finding> {
    // An agent's own skills are written for it.
    if entry.scope == Scope::Bundled {
        return Vec::new();
    }
    let t = traits(cx.agent);
    let name = cx.agent.name();
    let mut out = Vec::new();
    let mut add = |rule, effect, line, message: String| {
        out.push(Finding {
            rule,
            effect,
            line,
            message,
        });
    };
    use Effect::Limits;

    if !has_description && t.needs_description {
        let message =
            format!("There is no description, so {name} cannot pick this skill by itself");
        add("no-description", Limits, None, message);
    }
    if t.frontmatter_limit
        .is_some_and(|max| facts.frontmatter_bytes > max)
    {
        let message = format!(
            "The frontmatter has {} bytes. {name} reads 4,096 and then shows the first lines of the text instead of the description",
            facts.frontmatter_bytes
        );
        add("long-frontmatter", Limits, Some(1), message);
    }
    if let Some((lines, bytes)) = t.read_limit
        && (facts.lines > lines || facts.bytes > bytes)
    {
        let message = format!(
            "The file has {} lines and {} bytes, more than {name} reads at once",
            facts.lines, facts.bytes
        );
        add("long-text", Limits, None, message);
    }
    for field in &facts.fields {
        if !t.fields.contains(&field.what.as_str()) {
            let message = match field.what.as_str() {
                "disable-model-invocation" => format!(
                    "The skill is meant to start only when you ask. {name} ignores that and may start it"
                ),
                other => format!("{name} ignores the field `{other}`"),
            };
            add("ignored-field", Limits, Some(field.line), message);
        }
    }
    if let Some(line) = facts.shell_line.filter(|_| !t.shell_lines) {
        let message = format!("{name} does not run the command in this line and reads it as text");
        add("shell-line", Limits, Some(line), message);
    }
    if let Some(line) = facts.arguments.filter(|_| !t.arguments) {
        let message = format!("{name} does not fill in `$ARGUMENTS`");
        add("arguments", Limits, Some(line), message);
    }
    if cx.agent != AgentId::ClaudeCode {
        claude_only(cx, &t, facts, &mut add);
    }
    foreign_folder(&t, name, facts, &mut add);
    if let Some(made_for) = &facts.made_for
        && !t.products.iter().any(|p| made_for.what.contains(p))
    {
        let message = format!("The author does not list {name} in `compatibility`");
        add("made-for-another", Limits, Some(made_for.line), message);
    }
    for skill in &facts.skills {
        let other = skill.what.as_str();
        if cx.known.contains(other) && !cx.loaded.contains(other) {
            let message = format!("It uses the skill `{other}`, which {name} does not load");
            add("missing-skill", Limits, Some(skill.line), message);
        }
    }
    // `allowed-tools` lists what needs no approval. That does not prove that the skill fails without
    // the command, so this stays amber.
    for command in &facts.commands {
        if cx.env.find_binary(&command.what).is_none() {
            let message = format!("The command `{}` is not installed", command.what);
            add("missing-command", Limits, Some(command.line), message);
        }
    }
    out
}

type Add<'a> = dyn FnMut(&'static str, Effect, Option<u32>, String) + 'a;

/// Claude Code gets MCP servers from the claude.ai account and from its apps. No file lists them,
/// so these rules cannot judge Claude Code itself.
fn claude_only(cx: &Context, t: &Traits, facts: &Facts, add: &mut Add) {
    let name = cx.agent.name();
    for variable in &facts.variables {
        if !t.variables.contains(&variable.what.as_str()) {
            let message = format!("`${}` is empty in {name}", variable.what);
            add(
                "claude-variable",
                Effect::Limits,
                Some(variable.line),
                message,
            );
        }
    }
    let missing = |server: &str| !cx.servers.contains(&mcp::normal(server));
    let all_main_missing =
        !facts.main_servers.is_empty() && facts.main_servers.iter().all(|s| missing(s));
    for server in facts.mcp_servers.iter().filter(|s| missing(&s.what)) {
        let main = facts.main_servers.contains(&server.what);
        let effect = if main && all_main_missing {
            Effect::Blocks
        } else {
            Effect::Limits
        };
        let message = format!("{name} has no MCP server `{}`", server.what);
        add("missing-server", effect, Some(server.line), message);
    }
}

/// A skill that names the folders of several agents was written with more than one in mind.
fn foreign_folder(t: &Traits, name: &str, facts: &Facts, add: &mut Add) {
    if let [folder] = facts.agent_folders.as_slice()
        && folder.what != t.folder
    {
        let message = format!("It uses `~/{}`, which {name} does not", folder.what);
        add("foreign-folder", Effect::Limits, Some(folder.line), message);
    }
}
