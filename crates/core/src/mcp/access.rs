//! The only network request here is MCP initialize on an allowlisted HTTPS
//! endpoint. Agent-managed OAuth sessions and configured commands stay untouched.

use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Command, Stdio};

use serde::Serialize;
use serde_json::Value;

use super::{Entry, PublicServer, ServerFrom, entries, normal};
use crate::{AgentId, Env};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ConnectorAccess {
    Working,
    Expired,
    Revoked,
    Rejected,
    MissingCredential,
    InvalidCredential,
    AuthenticationRequired,
    Forbidden,
    Unreachable,
    Unavailable,
    Unsupported,
    UnexpectedResponse,
    Unknown,
}

/// Accept only agent settings that delegate their bearer header to a variable.
/// Never copy literal header values or expand a generic settings string.
pub(super) fn bearer_env(about: &Value) -> Option<(AgentId, String)> {
    let (agent, name) = if let Some(name) = about["bearer_token_env_var"].as_str() {
        if ["headers", "http_headers", "env_http_headers"]
            .iter()
            .any(|key| about[key].as_object().is_some_and(|map| !map.is_empty()))
        {
            return None;
        }
        (AgentId::Codex, name)
    } else {
        let headers = about["headers"].as_object()?;
        if headers.len() != 1 {
            return None;
        }
        let name = headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case("authorization"))?
            .1
            .as_str()?
            .strip_prefix("Bearer ${")?
            .strip_suffix('}')?;
        (AgentId::ClaudeCode, name)
    };
    let mut chars = name.bytes();
    let first = chars.next()?;
    ((first.is_ascii_alphabetic() || first == b'_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == b'_'))
    .then(|| (agent, name.to_owned()))
}

pub(super) fn registration(agent: AgentId, entry: &Entry) -> Option<(PublicServer, &str)> {
    let (configured_agent, name) = entry.bearer_env.as_ref()?;
    if *configured_agent != agent
        || !matches!(entry.from, ServerFrom::Settings)
        || entry.on != Some(true)
        || entry.needs.len() != 1
        || match agent {
            AgentId::Codex => entry.needs.first() != Some(name),
            AgentId::ClaudeCode => !entry.needs[0].eq_ignore_ascii_case("authorization"),
            _ => true,
        }
    {
        return None;
    }
    Some((PublicServer::recognize(entry)?, name))
}

pub(crate) fn connector_access(
    env: &Env,
    agent: AgentId,
    name: &str,
    service: PublicServer,
) -> ConnectorAccess {
    check(env, agent, name, service, |variable, url| {
        let token = match std::env::var(variable) {
            Ok(token) => token,
            Err(std::env::VarError::NotPresent) => return ConnectorAccess::MissingCredential,
            Err(std::env::VarError::NotUnicode(_)) => return ConnectorAccess::InvalidCredential,
        };
        probe(url, &token, |url, token| {
            request("/usr/bin/curl", url, token)
        })
    })
}

fn check(
    env: &Env,
    agent: AgentId,
    name: &str,
    service: PublicServer,
    test: impl FnOnce(&str, &str) -> ConnectorAccess,
) -> ConnectorAccess {
    let settings = entries(agent, &env.clone(), &[]);
    let mut matches = settings
        .iter()
        .filter(|entry| normal(&entry.name) == normal(name));
    let candidate = matches.next().filter(|entry| entry.name == name);
    let Some((registered, variable)) = candidate.and_then(|entry| registration(agent, entry))
    else {
        return ConnectorAccess::Unsupported;
    };
    if matches.next().is_some() || service != registered {
        return ConnectorAccess::Unsupported;
    }
    test(variable, registered.details().2)
}

fn probe(
    url: &str,
    token: &str,
    request: impl Fn(&str, Option<&str>) -> Result<String, ConnectorAccess>,
) -> ConnectorAccess {
    use ConnectorAccess::*;
    if token.is_empty() {
        return MissingCredential;
    }
    if token.len() > 8192
        || !token
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._~+/=".contains(&c))
    {
        return InvalidCredential;
    }

    // Only the first response can authorize sending the token. Never return
    // response text or infer a credential problem from an anonymous request.
    for credential in [None, Some(token)] {
        let reply = match request(url, credential) {
            Ok(reply) => reply,
            Err(reason) => return reason,
        };
        let Some((status, headers, body)) = response(&reply) else {
            return UnexpectedResponse;
        };
        match status {
            "429" | "408" => return Unavailable,
            _ if status.starts_with('5') => return Unavailable,
            "401" if credential.is_none() && bearer_challenge(headers).is_some() => continue,
            _ if credential.is_none() => return Unsupported,
            "200" if initialized(body) => return Working,
            "401" => {
                return bearer_challenge(headers)
                    .and_then(rejection)
                    .unwrap_or(AuthenticationRequired);
            }
            "403" => return Forbidden,
            _ => return UnexpectedResponse,
        }
    }
    UnexpectedResponse
}

fn rejection(mut params: &str) -> Option<ConnectorAccess> {
    let mut error = "";
    let mut description = "";
    // A quoted comma belongs to its value. Treat unusual escaping as ambiguous.
    if params.contains('\\') {
        return None;
    }
    while !params.is_empty() {
        let (key, value) = params.trim_start().split_once('=')?;
        let (value, rest) = if let Some(quoted) = value.trim_start().strip_prefix('"') {
            quoted.split_once('"')?
        } else {
            let end = value.find(',').unwrap_or(value.len());
            value.split_at(end)
        };
        match key.trim_end() {
            "error" => error = value.trim(),
            "error_description" => description = value.trim(),
            _ => {}
        }
        let rest = rest.trim_start();
        params = if rest.is_empty() {
            rest
        } else {
            rest.strip_prefix(',')?
        };
    }
    match error {
        "expired_token" | "token_expired" => Some(ConnectorAccess::Expired),
        "revoked_token" | "token_revoked" => Some(ConnectorAccess::Revoked),
        "invalid_token" => match description
            .trim_end_matches('.')
            .to_ascii_lowercase()
            .as_str()
        {
            "the access token expired" | "the access token has expired" => {
                Some(ConnectorAccess::Expired)
            }
            "the access token was revoked" | "the access token has been revoked" => {
                Some(ConnectorAccess::Revoked)
            }
            // RFC 6750 also allows malformed tokens and other failures here.
            _ => Some(ConnectorAccess::Rejected),
        },
        _ => None,
    }
}

fn response(reply: &str) -> Option<(&str, &str, &str)> {
    let (head, body) = reply.split_once("\r\n\r\n")?;
    let (status, headers) = head.split_once("\r\n").unwrap_or((head, ""));
    let status = status
        .strip_prefix("HTTP/")?
        .split_ascii_whitespace()
        .nth(1)?;
    (status.len() == 3 && status.bytes().all(|c| c.is_ascii_digit()))
        .then_some((status, headers, body))
}

fn bearer_challenge(headers: &str) -> Option<&str> {
    headers.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        let (scheme, params) = value
            .trim_start()
            .split_once(' ')
            .unwrap_or((value.trim(), ""));
        (key.eq_ignore_ascii_case("www-authenticate") && scheme.eq_ignore_ascii_case("bearer"))
            .then_some(params)
    })
}

fn initialized(body: &str) -> bool {
    let valid = |data: &str| {
        serde_json::from_str::<Value>(data).is_ok_and(|reply| {
            reply["jsonrpc"] == "2.0"
                && reply["id"] == 1
                && reply["error"].is_null()
                && reply["result"]["protocolVersion"].is_string()
                && reply["result"]["capabilities"].is_object()
                && reply["result"]["serverInfo"]["name"].is_string()
        })
    };
    valid(body)
        || body
            .lines()
            .filter_map(|line| line.strip_prefix("data:"))
            .any(valid)
}

fn request(curl: &str, url: &str, token: Option<&str>) -> Result<String, ConnectorAccess> {
    const MAX_REPLY: u64 = 128 * 1024;
    let mut command = Command::new(curl);
    command
        .env_clear()
        .args([
            "--disable", // Do not load .curlrc, even if it enables redirects or tracing.
            "--silent",
            "--no-buffer",
            "--include",
            "--proto", "=https",
            "--max-time", "5",
            "--header", "Content-Type: application/json",
            "--header", "Accept: application/json, text/event-stream",
            "--data-binary",
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"nikothine","version":"1"}}}"#,
            "--url", url,
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if token.is_some() {
        command.args(["--header", "@-"]).stdin(Stdio::piped());
    } else {
        command.stdin(Stdio::null());
    }
    let mut child = command.spawn().map_err(|_| ConnectorAccess::Unknown)?;
    let mut complete = false;
    let result = (|| {
        if let Some(token) = token {
            writeln!(child.stdin.take()?, "Authorization: Bearer {token}").ok()?;
        }
        let mut out = Vec::new();
        let mut stream = BufReader::new(child.stdout.take()?.take(MAX_REPLY));
        // An SSE response can stay open after the initialization event.
        // Only finish early on a complete event, never on a partial line.
        let mut event_start = 0;
        loop {
            let line = out.len();
            let n = stream.read_until(b'\n', &mut out).ok()?;
            if out.len() >= MAX_REPLY as usize {
                return None;
            }
            if n == 0 {
                break;
            }
            if matches!(&out[line..], b"\n" | b"\r\n") {
                if event_start == 0 {
                    let (status, headers, _) = response(std::str::from_utf8(&out).ok()?)?;
                    let sse = headers.lines().any(|line| {
                        line.split_once(':').is_some_and(|(key, value)| {
                            key.eq_ignore_ascii_case("content-type")
                                && value
                                    .split(';')
                                    .next()
                                    .unwrap_or("")
                                    .trim()
                                    .eq_ignore_ascii_case("text/event-stream")
                        })
                    });
                    if status != "200" || !sse {
                        stream.read_to_end(&mut out).ok()?;
                        break;
                    }
                } else if initialized(std::str::from_utf8(&out[event_start..]).ok()?) {
                    complete = true;
                    break;
                }
                event_start = out.len();
            }
        }
        (out.len() < MAX_REPLY as usize).then_some(out)
    })();
    if result.is_none() || complete {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|_| ConnectorAccess::Unknown)?;
    let bytes = result.ok_or(ConnectorAccess::UnexpectedResponse)?;
    if !status.success() && !complete {
        // Only known DNS, connection, timeout and TLS failures indicate
        // reachability. Local helper failures say nothing about the service.
        return Err(match status.code() {
            Some(5 | 6 | 7 | 28 | 35 | 52 | 55 | 56 | 60) => ConnectorAccess::Unreachable,
            _ => ConnectorAccess::Unknown,
        });
    }
    String::from_utf8(bytes).map_err(|_| ConnectorAccess::UnexpectedResponse)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    const PLANTED: &str = "synthetic-connector-access-token";
    const CHALLENGE: &str = "HTTP/2 401\r\nwww-authenticate: Bearer\r\n\r\n";
    const INITIALIZED: &str = r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{},"serverInfo":{"name":"fixture"}}}"#;

    #[test]
    fn connector_access_is_independent_on_two_machines_and_agents() {
        use AgentId::{ClaudeCode, Codex};
        use ConnectorAccess::{Expired, Revoked, Unreachable, Unsupported, Working};

        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let fixture = |home: &std::path::Path| {
            let env = Env::new(home, vec![]);
            let codex = env.home.join(".codex");
            fs::create_dir(&codex).unwrap();
            fs::create_dir(env.home.join(".claude")).unwrap();
            fs::write(
                codex.join("config.toml"),
                format!(
                    "[mcp_servers.notion]\nurl = {:?}\nbearer_token_env_var = \"CODEX_FIXTURE\"\n",
                    PublicServer::Notion.details().2
                ),
            )
            .unwrap();
            fs::write(
                env.home.join(".claude.json"),
                serde_json::json!({"mcpServers": {
                    "notion": {"type": "http", "url": PublicServer::Notion.details().2, "headers": {
                        "Authorization": concat!("Bearer $", "{CLAUDE_FIXTURE}")
                    }},
                    "registered": {"type": "http", "url": PublicServer::Figma.details().2}
                }})
                .to_string(),
            )
            .unwrap();
            env
        };
        let a = fixture(first.path());
        let mut b = fixture(second.path());
        b.over_ssh = true;
        let before = [crate::scan(&a), crate::scan(&b)];
        for scan in &before {
            let shared = scan.servers.iter().find(|s| s.name == "notion").unwrap();
            assert_eq!(shared.places.len(), 2);
            assert!(
                shared
                    .places
                    .iter()
                    .all(|p| p.connection_test == Some(PublicServer::Notion))
            );
            let registered = scan
                .servers
                .iter()
                .find(|s| s.name == "registered")
                .unwrap();
            assert_eq!(registered.places[0].connection_test, None);
        }

        let success = format!("HTTP/2 200\r\ncontent-type: application/json\r\n\r\n{INITIALIZED}");
        let expired = "HTTP/2 401\r\nWWW-Authenticate: Bearer realm=\"fixture\", error=\"expired_token\"\r\n\r\n";
        let revoked = "HTTP/2 401\r\nWWW-Authenticate: Bearer error=\"revoked_token\"\r\n\r\n";
        let test = |env: &Env, agent, expected_var, outcome: Option<&str>| {
            check(env, agent, "notion", PublicServer::Notion, |var, url| {
                assert_eq!(var, expected_var);
                assert_eq!(url, PublicServer::Notion.details().2);
                probe(url, PLANTED, |_, token| {
                    if let Some(token) = token {
                        assert_eq!(token, PLANTED);
                        outcome.map(str::to_owned).ok_or(Unreachable)
                    } else {
                        Ok(CHALLENGE.to_owned())
                    }
                })
            })
        };
        assert_eq!(test(&a, Codex, "CODEX_FIXTURE", Some(&success)), Working);
        assert_eq!(test(&b, Codex, "CODEX_FIXTURE", Some(expired)), Expired);
        assert_eq!(
            test(&a, ClaudeCode, "CLAUDE_FIXTURE", Some(&success)),
            Working
        );
        assert_eq!(test(&a, Codex, "CODEX_FIXTURE", Some(revoked)), Revoked);
        assert_eq!(
            test(&a, ClaudeCode, "CLAUDE_FIXTURE", Some(&success)),
            Working
        );
        assert_eq!(test(&b, Codex, "CODEX_FIXTURE", Some(&success)), Working);
        assert_eq!(test(&b, ClaudeCode, "CLAUDE_FIXTURE", None), Unreachable);
        assert_eq!(
            check(&a, ClaudeCode, "registered", PublicServer::Figma, |_, _| {
                panic!("registration alone must not supply a credential")
            }),
            Unsupported
        );
        assert_eq!(
            check(&a, Codex, "notion", PublicServer::Figma, |_, _| {
                panic!("a request must match the configured service")
            }),
            Unsupported
        );
        assert_eq!(
            serde_json::to_value(before).unwrap(),
            serde_json::to_value([crate::scan(&a), crate::scan(&b)]).unwrap(),
        );
    }

    #[test]
    fn connector_access_accepts_a_complete_event_on_an_open_stream() {
        let home = tempfile::tempdir().unwrap();
        let curl = home.path().join("stream");
        // A real curl reports timeout (28) when the server keeps this stream open.
        let script = format!(
            r#"#!/bin/sh
printf 'HTTP/2 200\r\nContent-Type: text/event-stream; charset=utf-8\r\n\r\ndata: %s\r\n\r\n' '{INITIALIZED}'
exit 28
"#
        );
        fs::write(&curl, script).unwrap();
        fs::set_permissions(&curl, fs::Permissions::from_mode(0o700)).unwrap();
        let reply = request(curl.to_str().unwrap(), "unused", None).unwrap();
        assert!(initialized(response(&reply).unwrap().2));
    }

    #[test]
    fn connector_access_drops_sensitive_transport_output() {
        let home = tempfile::tempdir().unwrap();
        let curl = home.path().join("curl-fixture");
        let script = r#"#!/bin/sh
if IFS= read -r header; then
    printf '%s\n' "$header" >&2
    printf 'HTTP/2 401\r\nwww-authenticate: Bearer error="invalid_token"\r\n\r\n%s' "$header"
else
    printf 'HTTP/2 401\r\nwww-authenticate: Bearer\r\n\r\n'
fi
"#;
        fs::write(&curl, script).unwrap();
        fs::set_permissions(&curl, fs::Permissions::from_mode(0o700)).unwrap();
        let args = |token| {
            request(
                curl.to_str().unwrap(),
                PublicServer::Notion.details().2,
                token,
            )
        };
        assert!(args(Some(PLANTED)).unwrap().contains(PLANTED));

        let result = probe(PublicServer::Notion.details().2, PLANTED, |_, token| {
            request(
                curl.to_str().unwrap(),
                PublicServer::Notion.details().2,
                token,
            )
        });
        assert_eq!(result, ConnectorAccess::Rejected);
        assert!(!serde_json::to_string(&result).unwrap().contains(PLANTED));
        assert!(!format!("{result:?}").contains(PLANTED));
        assert_eq!(home.path().read_dir().unwrap().count(), 1);
        assert_eq!(fs::read_to_string(&curl).unwrap(), script);
    }

    #[test]
    fn connector_access_does_not_treat_ambiguous_responses_as_proof() {
        let reply = |status: &str, body: &str| {
            format!("HTTP/2 {status}\r\ncontent-type: application/json\r\n\r\n{body}")
        };
        let test = |anonymous: &str, authorized: &str| {
            probe("unused", PLANTED, |_, token| {
                Ok(if token.is_some() {
                    authorized
                } else {
                    anonymous
                }
                .to_owned())
            })
        };
        let initialized = reply("200", INITIALIZED);
        use ConnectorAccess::*;
        assert_eq!(test(&initialized, &initialized), Unsupported);
        assert_eq!(test(CHALLENGE, &reply("403", INITIALIZED)), Forbidden);
        assert_eq!(test(CHALLENGE, &reply("200", "{}")), UnexpectedResponse);
        assert_eq!(
            test(CHALLENGE, &reply("401", "invalid_token")),
            AuthenticationRequired
        );
        assert_eq!(test(CHALLENGE, "HTTP/2 503\r\n\r\n"), Unavailable);
        assert_eq!(test(CHALLENGE, "bad response"), UnexpectedResponse);
        assert_eq!(test(CHALLENGE, &reply("429", PLANTED)), Unavailable);
        assert_eq!(
            test(
                CHALLENGE,
                &reply("200", &format!("event: message\ndata: {INITIALIZED}\n\n"))
            ),
            Working
        );
        assert_eq!(
            probe("unused", "inject\nheader", |_, _| panic!("invalid token")),
            InvalidCredential
        );
        assert_eq!(
            probe("unused", "", |_, _| panic!("missing token")),
            MissingCredential
        );
    }

    #[test]
    fn connector_access_does_not_send_credentials_without_a_bearer_challenge() {
        for (response, expected) in [
            (
                "HTTP/2 401\r\nwww-authenticate: Basic\r\n\r\n",
                ConnectorAccess::Unsupported,
            ),
            (
                "HTTP/2 302\r\nlocation: https://example.org\r\n\r\n",
                ConnectorAccess::Unsupported,
            ),
            ("HTTP/2 503\r\n\r\n", ConnectorAccess::Unavailable),
            ("HTTP/2 200\r\n\r\n", ConnectorAccess::Unsupported),
        ] {
            assert_eq!(
                probe("unused", PLANTED, |_, token| {
                    assert!(token.is_none());
                    Ok(response.into())
                }),
                expected
            );
        }
    }

    #[test]
    fn connector_access_separates_transport_failures_from_local_errors() {
        let home = tempfile::tempdir().unwrap();
        let curl = home.path().join("fixture");
        for (code, expected) in [
            (6, ConnectorAccess::Unreachable),
            (7, ConnectorAccess::Unreachable),
            (28, ConnectorAccess::Unreachable),
            (60, ConnectorAccess::Unreachable),
            (2, ConnectorAccess::Unknown),
        ] {
            fs::write(
                &curl,
                format!("#!/bin/sh\necho {PLANTED} >&2\nexit {code}\n"),
            )
            .unwrap();
            fs::set_permissions(&curl, fs::Permissions::from_mode(0o700)).unwrap();
            assert_eq!(
                request(curl.to_str().unwrap(), "unused", None),
                Err(expected)
            );
        }
    }
}
