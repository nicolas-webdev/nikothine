//! Searches two public directories: skills.sh for skills and the official MCP registry for servers.
//! Only the words you typed leave this Mac, and only when you search. Nothing here installs.

use std::collections::BTreeMap;
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use anyhow::{Context, ensure};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::Serialize;
use serde_json::Value as Json;

use super::{github, shared};
use crate::ask::is_plain;
use crate::env::Env;
use crate::mcp::ServerTarget;
use crate::process::{self, Finished};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct FoundSkill {
    pub name: String,
    /// `owner/repository` on GitHub.
    pub repo: String,
    /// As skills.sh counts them.
    pub installs: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct FoundServer {
    /// The full name in the registry. The part before the slash is a publisher that it checked.
    pub id: String,
    pub title: String,
    pub description: String,
    pub version: String,
    /// `owner/repository` on GitHub.
    pub repo: Option<String>,
    pub ways: Vec<ServerWay>,
}

/// One way to reach or run a server.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ServerWay {
    pub target: ServerTarget,
    /// Names of headers, variables and parts of the address that only you can fill in.
    pub needs: Vec<String>,
    /// Arguments of the command that only you can fill in.
    pub arguments: Vec<String>,
    /// Headers or variables that the publisher wants with a fixed value. nikothine writes only
    /// the address or command, so they are part of what you copy.
    pub given: BTreeMap<String, String>,
    /// The command to copy, with its gaps, when it is not the same as in `target`.
    pub setup: Option<Vec<String>>,
}

impl ServerWay {
    /// Whether the address or command alone is enough.
    fn is_whole(&self) -> bool {
        self.needs.is_empty() && self.arguments.is_empty() && self.given.is_empty()
    }
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct FoundServers {
    pub servers: Vec<FoundServer>,
    /// Where the next page starts.
    pub next: Option<String>,
}

/// A skill in a repository.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct RepoSkill {
    pub name: String,
    pub path: String,
}

const LIMIT: Duration = Duration::from_secs(25);

/// Asks a public address without any account, cookie or settings of curl.
pub(super) fn get(env: &Env, url: &str) -> anyhow::Result<String> {
    fetch(env, url, false)
}

/// The same for GitHub's API, which says when its hourly limit is used up.
pub(super) fn get_github(env: &Env, url: &str) -> anyhow::Result<String> {
    fetch(env, url, true)
}

/// GitHub answered that no more requests are allowed for now.
#[derive(Debug)]
pub(super) struct Limited;

impl std::fmt::Display for Limited {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("GitHub's limit on requests is used up. Try again later, or run `gh auth login` in a terminal for a higher limit")
    }
}

impl std::error::Error for Limited {}

fn fetch(env: &Env, url: &str, status: bool) -> anyhow::Result<String> {
    let curl = env
        .find_binary("curl")
        .context("`curl` is not installed, so nikothine cannot search")?;
    let how: &[&str] = match status {
        true => &["--write-out", "\n%{http_code}"],
        false => &["--fail"],
    };
    let child = Command::new(curl)
        // `-q` has to come first. It leaves out ~/.curlrc.
        .args(["-q", "--silent"])
        .args(how)
        .args(["--proto", "=https"])
        .args(["--max-time", "20", "--max-filesize", "8388608"])
        .args(["--header", "Accept: application/json", "--url", url])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("starting curl")?;
    let host = url.split('/').nth(2).unwrap_or("the website");
    let Finished { ok, out, .. } = process::finish(child, host, LIMIT, &AtomicBool::new(false))?;
    ensure!(
        ok,
        "{host} did not answer. Check your connection and try again"
    );
    if !status {
        return Ok(out);
    }
    let Some((body, code)) = out.rsplit_once('\n') else {
        return Ok(out);
    };
    let Some(code) = code.parse::<u16>().ok().filter(|_| code.len() == 3) else {
        return Ok(out);
    };
    if code == 429 || (code == 403 && body.to_lowercase().contains("rate limit")) {
        return Err(Limited.into());
    }
    ensure!(
        (200..300).contains(&code),
        "{host} did not answer. Check your connection and try again"
    );
    Ok(body.to_string())
}

pub(super) fn encoded(text: &str) -> String {
    utf8_percent_encode(text, NON_ALPHANUMERIC).to_string()
}

fn words(query: &str) -> anyhow::Result<&str> {
    let query = query.trim();
    ensure!(
        query.chars().count() >= 2 && query.len() <= 200 && is_plain(query),
        "Enter at least two letters"
    );
    Ok(query)
}

/// Text of strangers. One line, with a limit, and nothing that you cannot see.
fn line(value: &Json, most: usize) -> String {
    let text = value.as_str().unwrap_or_default();
    let one = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let one: String = one.chars().take(most).collect();
    if is_plain(&one) { one } else { String::new() }
}

/// The search that `npx skills find` uses. The documented API needs a Vercel account.
pub fn skills(env: &Env, query: &str) -> anyhow::Result<Vec<FoundSkill>> {
    let query = encoded(words(query)?);
    let text = get(
        env,
        &format!("https://skills.sh/api/search?q={query}&limit=40"),
    )?;
    let json: Json = serde_json::from_str(&text)
        .ok()
        .context("skills.sh gave an answer that nikothine does not know")?;
    let all = json["skills"].as_array();
    let all = all.context("skills.sh gave an answer that nikothine does not know")?;
    let found = all.iter().filter_map(|skill| {
        let name = line(&skill["skillId"], 128);
        let repo = line(&skill["source"], 200);
        // It also lists skills on websites. Those have no commit that could be pinned.
        (shared::valid_repo(&repo) && !name.is_empty()).then(|| FoundSkill {
            name,
            repo,
            installs: skill["installs"].as_u64().unwrap_or(0),
        })
    });
    Ok(found.collect())
}

pub fn servers(env: &Env, query: &str, from: Option<&str>) -> anyhow::Result<FoundServers> {
    let query = encoded(words(query)?);
    let from = from.map(|c| format!("&cursor={}", encoded(c)));
    let from = from.unwrap_or_default();
    // v0.1 is the version that the registry keeps stable.
    let text = get(
        env,
        &format!(
            "https://registry.modelcontextprotocol.io/v0.1/servers?search={query}&limit=40&version=latest{from}"
        ),
    )?;
    let json: Json = serde_json::from_str(&text)
        .ok()
        .context("the MCP registry gave an answer that nikothine does not know")?;
    let all = json["servers"].as_array();
    let all = all.context("the MCP registry gave an answer that nikothine does not know")?;
    let status = "/_meta/io.modelcontextprotocol.registry~1official/status";
    let active = all.iter().filter(|s| {
        let status = s.pointer(status).and_then(Json::as_str);
        status.is_none_or(|s| s == "active")
    });
    let servers = active.filter_map(|s| server(&s["server"])).collect();
    let next = json["metadata"]["nextCursor"].as_str();
    Ok(FoundServers {
        servers,
        next: next.filter(|n| !n.is_empty()).map(String::from),
    })
}

fn server(about: &Json) -> Option<FoundServer> {
    let id = line(&about["name"], 200);
    let (_, short) = id.split_once('/')?;
    let title = line(&about["title"], 100);
    let list = |key: &str| about[key].as_array().into_iter().flatten();
    let mut ways: Vec<ServerWay> = list("remotes").filter_map(remote).collect();
    ways.extend(list("packages").filter_map(package));
    // What can be added at once comes first.
    ways.sort_by_key(|w| !w.is_whole());
    let repo = about["repository"]["url"]
        .as_str()
        .and_then(|url| url.strip_prefix("https://github.com/"))
        .map(|rest| rest.trim_end_matches('/').trim_end_matches(".git"))
        .map(|rest| rest.split('/').take(2).collect::<Vec<_>>().join("/"))
        .filter(|repo| shared::valid_repo(repo));
    Some(FoundServer {
        title: if title.is_empty() {
            short.to_string()
        } else {
            title
        },
        description: line(&about["description"], 400),
        version: line(&about["version"], 40),
        repo,
        ways,
        id,
    })
}

/// What to fill in, by name, and what the publisher filled in already.
fn fields(list: &Json) -> (Vec<String>, BTreeMap<String, String>) {
    let (mut needs, mut given) = (Vec::new(), BTreeMap::new());
    for one in list.as_array().into_iter().flatten() {
        let name = line(&one["name"], 80);
        if name.is_empty() {
            continue;
        }
        let secret = one["isSecret"] == true;
        let must = one["isRequired"] == true;
        // A value is always sent. A default only counts when the server cannot do without.
        let fixed = one["value"].as_str();
        let value = fixed.or(one["default"].as_str().filter(|_| must));
        match value.filter(|v| !v.is_empty()) {
            // `Bearer {token}` is a pattern and not a value.
            Some(value) if !secret && !value.contains('{') && is_plain(value) => {
                given.insert(name, value.into());
            }
            Some(_) => needs.push(name),
            None if must || secret => needs.push(name),
            None => {}
        }
    }
    (needs, given)
}

fn remote(about: &Json) -> Option<ServerWay> {
    // SSE is the older way. Not every agent can use it.
    let url = about["url"]
        .as_str()
        .filter(|_| about["type"] == "streamable-http")?;
    let (mut needs, given) = fields(&about["headers"]);
    needs.extend(url.split('{').skip(1).filter_map(|rest| {
        let (name, _) = rest.split_once('}')?;
        Some(name.to_string())
    }));
    let target = ServerTarget::Remote { url: url.into() };
    // An address with a gap is shown and cannot be added.
    (!needs.is_empty() || target.check().is_ok()).then_some(ServerWay {
        target,
        needs,
        given,
        arguments: Vec::new(),
        setup: None,
    })
}

fn package(about: &Json) -> Option<ServerWay> {
    if about["transport"]["type"] != "stdio" {
        return None;
    }
    let name = about["identifier"].as_str()?;
    let version = about["version"].as_str().filter(|v| !v.is_empty());
    // With the version, a later release cannot change what runs.
    let mut command: Vec<String> = match (about["registryType"].as_str()?, version) {
        ("npm", Some(v)) => vec!["npx".into(), "-y".into(), format!("{name}@{v}")],
        ("pypi", Some(v)) => vec!["uvx".into(), format!("{name}=={v}")],
        ("oci", _) => ["docker", "run", "-i", "--rm", name]
            .map(String::from)
            .into(),
        _ => return None,
    };
    let (needs, given) = fields(&about["environmentVariables"]);
    let mut setup = command.clone();
    if about["registryType"] == "oci" {
        // A container sees only the variables that it is told about.
        let image = setup.pop()?;
        for name in needs.iter().chain(given.keys()) {
            setup.extend(["-e".into(), name.clone()]);
        }
        setup.push(image);
    }
    let mut arguments = Vec::new();
    for argument in about["packageArguments"].as_array().into_iter().flatten() {
        let given = argument["value"].as_str().or(argument["default"].as_str());
        let name = argument["name"].as_str();
        match given {
            Some(value) if !value.contains('{') => {
                let words = name.into_iter().chain([value]).map(String::from);
                command.extend(words.clone());
                setup.extend(words);
            }
            _ if argument["isRequired"] == true => {
                let hint = line(&argument["valueHint"], 80);
                let label = name.map(|n| n.trim_start_matches('-').to_string());
                let label = label.filter(|l| !l.is_empty()).unwrap_or(hint);
                let label = if label.is_empty() {
                    "argument".into()
                } else {
                    label
                };
                // The gap stays in its place, because the order of the others can matter.
                setup.extend(name.map(String::from));
                setup.push(format!("<your {label}>"));
                arguments.push(label);
            }
            _ => {}
        }
    }
    let setup = (setup != command).then_some(setup);
    let target = ServerTarget::Program { command };
    target.check().ok()?;
    Some(ServerWay {
        target,
        needs,
        arguments,
        given,
        setup,
    })
}

/// The skills in a public repository, or in a private one that `gh` can read.
pub fn repo_skills(env: &Env, repo: &str) -> anyhow::Result<Vec<RepoSkill>> {
    ensure!(shared::valid_repo(repo), "Enter owner/repository");
    let tree = github::look(env, &format!("repos/{repo}/git/trees/HEAD?recursive=1"))?;
    let tree = github::parse(tree, "repository by that name")?;
    let all = tree["tree"].as_array().context("Missing repository tree")?;
    let mut out: Vec<RepoSkill> = all
        .iter()
        .filter(|e| e["mode"] == "100644" || e["mode"] == "100755")
        .filter_map(|e| {
            let file = e["path"].as_str()?;
            let path = match file.strip_suffix("SKILL.md")? {
                "" => "",
                folder => folder.strip_suffix('/')?,
            };
            let last = path.rsplit('/').next().filter(|n| !n.is_empty());
            let name = last.or_else(|| repo.split('/').next_back())?;
            is_plain(file).then(|| RepoSkill {
                name: name.into(),
                path: path.into(),
            })
        })
        .collect();
    ensure!(!out.is_empty(), "{repo} has no skill");
    // Repositories often hold a second copy for one agent in a hidden folder.
    let hidden = |s: &RepoSkill| s.path.split('/').any(|p| p.starts_with('.'));
    out.sort_by(|a, b| {
        let key = |s: &RepoSkill| (s.name.to_lowercase(), hidden(s), s.path.len());
        key(a).cmp(&key(b))
    });
    out.dedup_by(|b, a| a.name.eq_ignore_ascii_case(&b.name));
    out.truncate(500);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn program(way: &ServerWay) -> String {
        match &way.target {
            ServerTarget::Program { command } => command.join(" "),
            ServerTarget::Remote { url } => url.clone(),
        }
    }

    #[test]
    fn a_server_says_what_it_runs_and_what_only_you_can_fill_in() {
        let found = server(&json!({
            "name": "io.github.a/notes", "version": "1.2.3", "description": "Two\n lines",
            "repository": { "url": "https://github.com/a/notes.git" },
            "remotes": [
                { "type": "streamable-http", "url": "https://{region}.a.dev/mcp" },
                { "type": "sse", "url": "https://a.dev/sse" },
                { "type": "streamable-http", "url": "https://a.dev/mcp",
                  "headers": [{ "name": "Authorization", "value": "Bearer {token}", "isSecret": true }] },
            ],
            "packages": [
                { "registryType": "npm", "identifier": "@a/notes", "version": "1.2.3",
                  "transport": { "type": "stdio" },
                  "environmentVariables": [{ "name": "LOG" }] },
                { "registryType": "mcpb", "identifier": "https://a.dev/x", "transport": { "type": "stdio" } },
            ],
        }))
        .unwrap();
        assert_eq!(
            (found.title.as_str(), found.repo.as_deref()),
            ("notes", Some("a/notes"))
        );
        assert_eq!(found.description, "Two lines");
        assert_eq!(found.ways.len(), 3);
        assert_eq!(program(&found.ways[0]), "npx -y @a/notes@1.2.3");
        assert!(found.ways[0].needs.is_empty());
        assert_eq!(found.ways[1].needs, ["region"]);
        assert_eq!(found.ways[2].needs, ["Authorization"]);
    }

    #[test]
    fn what_a_publisher_asks_for_is_never_dropped() {
        let found = server(&json!({
            "name": "io.github.a/files",
            "remotes": [{ "type": "streamable-http", "url": "https://a.dev/mcp", "headers": [
                { "name": "X-Version", "value": "2" },
                { "name": "X-Region", "default": "eu", "isRequired": true },
                { "name": "X-Trace", "default": "off" },
            ] }],
            "packages": [
                { "registryType": "npm", "identifier": "files", "version": "1.0.0",
                  "transport": { "type": "stdio" },
                  "packageArguments": [
                    { "type": "named", "name": "--directory", "isRequired": true },
                    { "type": "positional", "valueHint": "mode", "isRequired": true },
                    { "type": "named", "name": "--level", "value": "1" },
                  ] },
                { "registryType": "oci", "identifier": "a/files:1", "transport": { "type": "stdio" },
                  "environmentVariables": [{ "name": "FILES_KEY", "isSecret": true }] },
            ],
        }))
        .unwrap();
        let [online, npm, docker] = &found.ways[..] else {
            panic!("{found:?}")
        };
        assert!(!online.is_whole() && online.needs.is_empty());
        let fixed: Vec<_> = online
            .given
            .iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect();
        assert_eq!(fixed, ["X-Region=eu", "X-Version=2"]);
        assert_eq!(npm.arguments, ["directory", "mode"]);
        assert!(npm.needs.is_empty() && !npm.is_whole());
        let copied = |way: &ServerWay| way.setup.as_ref().unwrap().join(" ");
        assert_eq!(
            copied(npm),
            "npx -y files@1.0.0 --directory <your directory> <your mode> --level 1"
        );
        assert_eq!(copied(docker), "docker run -i --rm -e FILES_KEY a/files:1");
    }

    #[test]
    fn a_search_needs_words_and_never_reaches_a_shell() {
        assert!(words(" a ").is_err() && words("a\u{202e}bc").is_err());
        assert_eq!(encoded("a&b=c #d"), "a%26b%3Dc%20%23d");
    }
}
