//! The MCP servers in the settings and plugins of each agent. The entries can hold keys, so only
//! names, the address without its query, and the name of the program leave this file. The one
//! exception is a command to add a server, and only when nothing in the entry looks like a key.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use anyhow::ensure;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};

use crate::ask::is_plain;
use crate::env::Env;
use crate::model::{AgentId, Root, Scope};
use crate::profiles::setup::secret_line;

mod access;
pub use access::ConnectorAccess;
pub(crate) use access::connector_access;

/// One server, in every agent that has it.
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Server {
    pub name: String,
    /// The address without its query, or the name of the program. Omitted over SSH.
    pub target: String,
    /// It runs somewhere else, and not as a program on this Mac.
    pub remote: bool,
    /// The scan reports variable and header names only. Testing access is a separate request.
    pub needs: Vec<String>,
    pub places: Vec<ServerPlace>,
    /// For each agent without it, its own command to add it.
    pub add: Vec<AddServer>,
    /// What to paste in another app or send to someone. `None` when the entry may hold a key.
    pub share: Option<String>,
    // Matched before redacting the target. This says nothing about OAuth status.
    pub zapier: bool,
    // Same opaque identity as a direct comparison. A saved switch must not
    // silently follow a name when it is reused for a different command or URL.
    pub(crate) identity_hash: String,
    #[serde(skip)]
    pub(crate) public: Option<PublicServer>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ServerPlace {
    pub agent: AgentId,
    // The same server can have a different name in each agent.
    pub name: String,
    pub path: PathBuf,
    pub from: ServerFrom,
    pub on: Option<bool>,
    pub editable: bool,
    pub login: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub connection_test: Option<PublicServer>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", content = "name", rename_all = "snake_case")]
pub enum ServerFrom {
    Settings,
    Plugin(String),
    /// Grok also reads the settings of other apps.
    OtherApp,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct AddServer {
    pub agent: AgentId,
    pub command: String,
}

/// What an agent connects to or starts. It never holds a key.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ServerTarget {
    Remote { url: String },
    Program { command: Vec<String> },
}

/// A server that you want to add under this name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct NewServer {
    pub name: String,
    pub target: ServerTarget,
}

/// `--api-key value` has no sign between the two, so any option about a key counts.
fn about_keys(word: &str) -> bool {
    let word = word.to_lowercase();
    ["key", "token", "secret", "password", "auth", "bearer"]
        .iter()
        .any(|k| word.contains(k))
}

impl ServerTarget {
    pub(crate) fn check(&self) -> anyhow::Result<()> {
        const KEYS: &str = "This may hold a key. Add this server in the agent itself";
        match self {
            Self::Remote { url } => {
                let whole = is_plain(url) && !url.chars().any(char::is_whitespace);
                let (scheme, rest) = url.split_once("://").unwrap_or_default();
                let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
                let name = host.split(':').next().unwrap_or_default();
                ensure!(
                    whole && url.len() <= 2000 && !name.is_empty() && !url.contains(['{', '}']),
                    "Enter the full address of the server"
                );
                let here = ["localhost", "127.0.0.1"].contains(&name);
                ensure!(
                    scheme == "https" || (scheme == "http" && here),
                    "The address must start with https://"
                );
                let query = url.split_once(['?', '#']).map_or("", |(_, rest)| rest);
                ensure!(
                    !host.contains('@') && !about_keys(query) && secret_line(url).is_none(),
                    KEYS
                );
            }
            Self::Program { command } => {
                let whole = command.iter().all(|w| is_plain(w) && !w.trim().is_empty());
                let program = command.first().is_some_and(|w| !w.starts_with('-'));
                ensure!(
                    whole && program && command.len() <= 50,
                    "Enter the command that starts the server"
                );
                let option = |w: &&String| w.starts_with('-') || w.contains('=');
                ensure!(
                    !command.iter().filter(option).any(|w| about_keys(w))
                        && secret_line(&command.join(" ")).is_none(),
                    KEYS
                );
            }
        }
        Ok(())
    }

    /// The whole address or command, to show before it is added.
    pub(crate) fn text(&self) -> String {
        match self {
            Self::Remote { url } => url.clone(),
            Self::Program { command } => {
                let words = command.iter().map(|w| quoted(w));
                words.collect::<Vec<_>>().join(" ")
            }
        }
    }
}

impl NewServer {
    pub(crate) fn check(&self) -> anyhow::Result<()> {
        let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        ensure!(
            self.name.starts_with(|c: char| c.is_ascii_alphanumeric())
                && self.name.chars().all(plain)
                && self.name.len() <= 64,
            "Use only letters, digits, - and _ in the name"
        );
        self.target.check()
    }

    /// The same as `Server::identity_hash` once an agent has it.
    pub(crate) fn identity_hash(&self) -> String {
        hashed(&match &self.target {
            ServerTarget::Remote { url } => (true, url.trim_end_matches('/').to_string()),
            ServerTarget::Program { command } => (false, program_identity(&self.name, command)),
        })
    }
}

/// Each agent starts the gateway bridge with its own name, and it is still one server.
fn program_identity(name: &str, words: &[String]) -> String {
    if bridge(name, words).is_some() {
        return format!("{} {}\0gateway serve", normal(name), words[0]);
    }
    format!("{} {}", normal(name), words.join("\0"))
}

/// The agent that `<program> gateway serve --agent <id>` under the name `nikothine` serves.
fn bridge(name: &str, words: &[String]) -> Option<AgentId> {
    match words {
        [_, gateway, serve, flag, id]
            if name == crate::gateway::SERVER
                && gateway == "gateway"
                && serve == "serve"
                && flag == "--agent" =>
        {
            crate::gateway::agent_named(id)
        }
        _ => None,
    }
}

/// An entry named like the gateway bridge.
pub(crate) struct BridgeEntry {
    pub from: ServerFrom,
    pub on: Option<bool>,
    /// The program and the agent, when the entry starts the bridge.
    pub bridge: Option<(PathBuf, AgentId)>,
}

pub(crate) fn bridge_entries(agent: AgentId, env: &Env) -> Vec<BridgeEntry> {
    let name = crate::gateway::SERVER;
    entries(agent, env, &[])
        .into_iter()
        .filter(|e| normal(&e.name) == name)
        .map(|e| BridgeEntry {
            bridge: e.bridge().map(|id| (PathBuf::from(&e.words[0]), id)),
            from: e.from,
            on: e.on,
        })
        .collect()
}

fn hashed(identity: &(bool, String)) -> String {
    crate::hash::sha256_hex(&serde_json::to_vec(identity).unwrap_or_default())
}

// https://docs.zapier.com/mcp/overview/how-connections-work
pub(crate) const ZAPIER: &str = "https://mcp.zapier.com/api/v1/connect";

/// Closed list. A peer can name a public registration, never supply its
/// address, key, headers or a command to execute. Sources in docs/architecture.md.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum PublicServer {
    Zapier,
    Figma,
    Notion,
    Linear,
}

impl PublicServer {
    pub(crate) fn details(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Self::Zapier => ("zapier", "Zapier", ZAPIER),
            Self::Figma => ("figma", "Figma", "https://mcp.figma.com/mcp"),
            Self::Notion => ("notion", "Notion", "https://mcp.notion.com/mcp"),
            Self::Linear => ("linear", "Linear", "https://mcp.linear.app/mcp"),
        }
    }
    fn recognize(entry: &Entry) -> Option<Self> {
        [Self::Zapier, Self::Figma, Self::Notion, Self::Linear]
            .into_iter()
            .find(|service| {
                let (_, _, url) = service.details();
                entry
                    .url
                    .as_deref()
                    .is_some_and(|u| u.trim_end_matches('/') == url)
                    && entry.words.is_empty()
            })
    }
}

pub(crate) fn grok_reads(table: &toml::Table, vendor: &str) -> bool {
    table
        .get("compat")
        .and_then(|c| c.get(vendor))
        .and_then(|v| v.get("mcps"))
        .and_then(|v| v.as_bool())
        != Some(false)
}

/// An entry as an agent has it. It can hold keys, so it cannot be printed or sent anywhere.
pub(crate) struct Entry {
    pub name: String,
    path: PathBuf,
    from: ServerFrom,
    pub on: Option<bool>,
    editable: bool,
    url: Option<String>,
    words: Vec<String>,
    needs: Vec<String>,
    bearer_env: Option<(AgentId, String)>,
}

/// The entries of an agent, by the files that `mcp add` of each agent writes and its documentation.
pub(crate) fn entries(agent: AgentId, env: &Env, roots: &[Root]) -> Vec<Entry> {
    use ServerFrom::{OtherApp, Settings};
    let at = |path: &str| env.home.join(path);
    let mut out = Vec::new();
    let mut json = |path: &str, from: ServerFrom| {
        let path = at(path);
        out.extend(read(&env.json(&path)["mcpServers"], &path, &from, None));
    };
    match agent {
        AgentId::ClaudeCode => json(".claude.json", Settings),
        AgentId::Codex | AgentId::Grok => {
            let path = at(if agent == AgentId::Grok {
                ".grok/config.toml"
            } else {
                ".codex/config.toml"
            });
            let table = env.toml(&path);
            if agent == AgentId::Grok {
                // Grok's 07-mcp-servers.md, Compatibility.
                if grok_reads(&table, "claude") {
                    json(".claude.json", OtherApp);
                }
                if grok_reads(&table, "cursor") {
                    json(".cursor/mcp.json", OtherApp);
                }
            }
            if let Some(servers) = table.get("mcp_servers") {
                // https://developers.openai.com/codex/mcp/ and Grok 2.0.25.
                let config = serde_json::to_value(servers).unwrap_or_default();
                out.extend(read(&config, &path, &Settings, Some("enabled")));
            }
            if agent == AgentId::Grok {
                // Grok 2.0.25's mcp list --json: this list wins even over enabled = true.
                let disabled = table.get("disabled_mcp_servers").and_then(|v| v.as_array());
                for name in disabled.into_iter().flatten().filter_map(|v| v.as_str()) {
                    for entry in out.iter_mut().filter(|e| e.name == name) {
                        entry.on = Some(false);
                    }
                }
            }
        }
        AgentId::OpenCode => {
            for path in ["opencode.json", "opencode.jsonc"] {
                let path = at(".config/opencode").join(path);
                let mcp = &env.jsonc(&path)["mcp"];
                out.extend(read(mcp, &path, &Settings, None));
                // OpenCode 2.6 writes these one level deeper. Only the nested
                // form has the documented switch at https://opencode.ai/docs/mcp-servers/.
                out.extend(read(&mcp["servers"], &path, &Settings, Some("disabled")));
            }
        }
        AgentId::Antigravity => json(".gemini/config/mcp_config.json", Settings),
        AgentId::Fx => json(".fx/mcp.json", Settings),
    }
    for root in roots {
        let (Scope::Plugin(plugin), Some(dir)) = (&root.scope, root.path.parent()) else {
            continue;
        };
        for file in [".mcp.json", "mcp_config.json"] {
            let path = dir.join(file);
            let json = env.json(&path);
            let servers = match &json["mcpServers"] {
                Json::Null => &json,
                servers => servers,
            };
            out.extend(read(
                servers,
                &path,
                &ServerFrom::Plugin(plugin.clone()),
                None,
            ));
        }
    }
    out
}

/// Agents write a server's name into tool names in slightly different ways.
pub(crate) fn normal(name: &str) -> String {
    let plain = |c: char| if c.is_ascii_alphanumeric() { c } else { '_' };
    name.chars().map(plain).collect::<String>().to_lowercase()
}

fn read(servers: &Json, path: &Path, from: &ServerFrom, flag: Option<&str>) -> Vec<Entry> {
    let servers = servers.as_object().into_iter().flatten();
    servers
        .filter(|(_, about)| {
            let about = ["url", "serverUrl", "httpUrl", "command"].map(|key| &about[key]);
            about.iter().any(|value| !value.is_null())
        })
        .map(|(name, about)| {
            let on = match flag {
                Some(key) => match about.get(key) {
                    None => Some(true),
                    Some(v) => v.as_bool().map(|value| value == (key == "enabled")),
                },
                None => Some(about["enabled"] != false && about["disabled"] != true),
            };
            Entry {
                name: name.clone(),
                path: path.to_path_buf(),
                from: from.clone(),
                on,
                editable: flag.is_some() && on.is_some(),
                url: ["url", "serverUrl", "httpUrl"]
                    .iter()
                    .find_map(|key| about[key].as_str().map(String::from)),
                words: words(about),
                needs: needs(about),
                bearer_env: access::bearer_env(about),
            }
        })
        .collect()
}

/// OpenCode has the program and its arguments in one list.
fn words(about: &Json) -> Vec<String> {
    let list = |value: &Json| -> Vec<String> {
        let all = value.as_array().into_iter().flatten();
        all.filter_map(|w| w.as_str().map(String::from)).collect()
    };
    let mut out = match about["command"].as_str() {
        Some(program) => vec![program.to_string()],
        None => list(&about["command"]),
    };
    out.extend(list(&about["args"]));
    out
}

fn needs(about: &Json) -> Vec<String> {
    let maps = [
        "env",
        "environment",
        "headers",
        "http_headers",
        "env_http_headers",
    ];
    let maps = maps.iter().filter_map(|key| about[key].as_object());
    let mut out: BTreeSet<String> = maps.flatten().map(|(name, _)| name.clone()).collect();
    out.extend(about["bearer_token_env_var"].as_str().map(String::from));
    let list = about["env_vars"].as_array().into_iter().flatten();
    out.extend(list.filter_map(|v| v.as_str().map(String::from)));
    out.into_iter().collect()
}

impl Entry {
    fn bridge(&self) -> Option<AgentId> {
        if self.url.is_some() || !self.needs.is_empty() {
            return None;
        }
        bridge(&self.name, &self.words)
    }

    fn login(&self, agent: AgentId) -> Option<String> {
        if self.url.as_deref() != Some(ZAPIER)
            || self.name != "zapier"
            || self.on != Some(true)
            || !self.words.is_empty()
            || !self.needs.is_empty()
            || matches!(self.from, ServerFrom::Plugin(_))
        {
            return None;
        }
        let verb = match agent {
            AgentId::Antigravity => return None,
            AgentId::OpenCode => "auth",
            _ => "login",
        };
        Some(format!("{} mcp {verb} zapier", agent.command()))
    }

    /// The address without what can hold a key: a query, a password, a fragment, a long part.
    fn target(&self) -> String {
        let Some(url) = &self.url else {
            let program = self.words.first().map(Path::new);
            let name = program.and_then(Path::file_name).unwrap_or_default();
            return name.to_string_lossy().into_owned();
        };
        let bare = url.split(['?', '#']).next().unwrap_or_default();
        match bare.split_once("://") {
            Some((scheme, rest)) => {
                let (host, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
                let host = host.rsplit('@').next().unwrap_or_default();
                // Some services put a key in the path.
                let parts = path.trim_end_matches('/').split('/');
                let parts = parts.map(|p| if p.len() < 16 { p } else { "…" });
                format!("{scheme}://{host}{}", parts.collect::<Vec<_>>().join("/"))
            }
            None => "unknown address".into(),
        }
    }

    /// Two agents have the same server when it is at the same address or runs the same command.
    fn identity(&self) -> (bool, String) {
        match &self.url {
            Some(url) => (true, url.trim_end_matches('/').to_string()),
            None => (false, program_identity(&self.name, &self.words)),
        }
    }

    /// `None` when the entry holds something that may be a key, or that only a person can fill in.
    fn command(&self, agent: AgentId) -> Option<String> {
        // Another agent needs its own entry for the bridge.
        if !self.needs.is_empty() || self.bridge().is_some() {
            return None;
        }
        let name_is_plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
        if !self.name.starts_with(|c: char| c.is_ascii_alphanumeric())
            || !self.name.chars().all(name_is_plain)
        {
            return None;
        }
        let name = self.name.as_str();
        let start: &[&str] = match (agent, self.url.is_some()) {
            (AgentId::ClaudeCode, true) => &["--scope", "user", "--transport", "http", name],
            (AgentId::ClaudeCode, false) => &["--scope", "user", name, "--"],
            (AgentId::Codex, true) => &[name, "--url"],
            (AgentId::OpenCode, true) => &["--global", name, "--url"],
            (AgentId::OpenCode, false) => &["--global", name, "--"],
            (_, true) => &[name],
            (_, false) => &[name, "--"],
        };
        let what = match &self.url {
            Some(url) => {
                let whole = url.trim_end_matches('/') == self.target();
                let web = url.starts_with("https://") || url.starts_with("http://");
                (whole && web).then(|| vec![url.clone()])?
            }
            None if self.words.is_empty() => return None,
            None => self.words.clone(),
        };
        let start = start.iter().map(|w| w.to_string());
        let head = [agent.command(), "mcp", "add"].map(String::from);
        let all = head.into_iter().chain(start).chain(what.iter().cloned());
        let command = all.map(|w| quoted(&w)).collect::<Vec<_>>().join(" ");
        let is_safe = is_plain(&command) && secret_line(&command).is_none();
        (is_safe && !(self.url.is_none() && what.iter().any(|w| about_keys(w)))).then_some(command)
    }

    /// The form that most apps read, for someone else. An argument can be a password that looks
    /// like any other word, so only a package and plain options go out.
    fn share(&self) -> Option<String> {
        self.command(AgentId::ClaudeCode)?;
        if self.url.is_none() && !is_only_a_package(&self.words) {
            return None;
        }
        let about = match (&self.url, self.words.split_first()) {
            (Some(url), _) => json!({ "type": "http", "url": url }),
            (None, Some((command, args))) => json!({ "command": command, "args": args }),
            (None, None) => return None,
        };
        let name = &self.name;
        serde_json::to_string_pretty(&json!({ "mcpServers": { name: about } })).ok()
    }
}

/// `npx -y @maker/server@1.2 --headless`, and nothing with a value.
fn is_only_a_package(words: &[String]) -> bool {
    static PACKAGE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*(@[a-z0-9][a-z0-9.^~-]*)?$")
            .unwrap()
    });
    static OPTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^--[a-z][a-z-]*$").unwrap());
    let Some((program, args)) = words.split_first() else {
        return false;
    };
    if !["npx", "bunx", "pnpx", "uvx"].contains(&program.as_str()) {
        return false;
    }
    let mut args = args.iter().skip_while(|a| *a == "-y" || *a == "--yes");
    args.next().is_some_and(|a| PACKAGE.is_match(a)) && args.all(|a| OPTION.is_match(a))
}

fn quoted(word: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "-_./:@%+,=".contains(c);
    if !word.is_empty() && word.chars().all(plain) {
        return word.into();
    }
    format!("'{}'", word.replace('\'', "'\\''"))
}

/// Puts the entries of all agents together. `usable` are the agents whose command is installed.
pub(crate) fn servers(
    all: &[(AgentId, Vec<Entry>)],
    usable: &[AgentId],
    over_ssh: bool,
) -> Vec<Server> {
    let mut groups: BTreeMap<(bool, String), Vec<(AgentId, &Entry)>> = BTreeMap::new();
    for (agent, entries) in all {
        // Grok's own bridge entry replaces the one it reads from Claude Code.
        let own = entries
            .iter()
            .any(|e| e.from == ServerFrom::Settings && e.bridge().is_some());
        for entry in entries {
            if own && entry.from == ServerFrom::OtherApp && entry.bridge().is_some() {
                continue;
            }
            let group = groups.entry(entry.identity()).or_default();
            group.push((*agent, entry));
        }
    }
    let mut out: Vec<Server> = groups
        .into_values()
        .map(|mut group| {
            // Plugins often have the same list in two files.
            group.dedup_by(|b, a| {
                a.0 == b.0
                    && a.1.editable == b.1.editable
                    && a.1.from == b.1.from
                    && a.1.name == b.1.name
                    && (a.1.path == b.1.path || matches!(a.1.from, ServerFrom::Plugin(_)))
            });
            let first = group[0].1;
            let zapier = first
                .url
                .as_deref()
                .is_some_and(|url| url.trim_end_matches('/') == ZAPIER);
            let needs: BTreeSet<&String> = group.iter().flat_map(|(_, e)| &e.needs).collect();
            let has = |agent| group.iter().any(|(a, _)| *a == agent);
            // An agent that has another server under this name would lose it.
            let taken = |agent| {
                let mut entries = all.iter().filter(|(a, _)| *a == agent).flat_map(|(_, e)| e);
                entries.any(|e| normal(&e.name) == normal(&first.name))
            };
            Server {
                name: first.name.clone(),
                identity_hash: hashed(&first.identity()),
                share: if over_ssh {
                    None
                } else {
                    group.iter().find_map(|(_, e)| e.share())
                },
                public: PublicServer::recognize(first),
                // Positional arguments and even short URL paths can hold
                // credentials. Keep targets and add commands on their machine.
                target: if over_ssh {
                    String::new()
                } else {
                    first.target()
                },
                remote: first.url.is_some(),
                zapier,
                needs: needs.into_iter().cloned().collect(),
                add: usable
                    .iter()
                    .filter(|agent| !zapier && !over_ssh && !has(**agent) && !taken(**agent))
                    .filter_map(|agent| {
                        // An entry without a key can do what one with a key cannot.
                        let command = group.iter().find_map(|(_, e)| e.command(*agent))?;
                        Some(AddServer {
                            agent: *agent,
                            command,
                        })
                    })
                    .collect(),
                places: group
                    .iter()
                    .map(|(agent, e)| ServerPlace {
                        agent: *agent,
                        name: e.name.clone(),
                        path: e.path.clone(),
                        from: e.from.clone(),
                        on: e.on,
                        editable: e.editable,
                        connection_test: access::registration(*agent, e)
                            .map(|(service, _)| service)
                            .filter(|_| {
                                let name = normal(&e.name);
                                all.iter()
                                    .filter(|(id, _)| id == agent)
                                    .flat_map(|(_, entries)| entries)
                                    .filter(|entry| normal(&entry.name) == name)
                                    .count()
                                    == 1
                            }),
                        login: if zapier
                            && !over_ssh
                            && usable.contains(agent)
                            && all
                                .iter()
                                .filter(|(id, _)| id == agent)
                                .flat_map(|(_, entries)| entries)
                                .filter(|entry| normal(&entry.name) == "zapier")
                                .count()
                                == 1
                        {
                            e.login(*agent)
                        } else {
                            None
                        },
                    })
                    .collect(),
            }
        })
        .collect();
    out.sort_by_key(|s| (s.name.to_lowercase(), s.target.clone()));
    out
}
