//! A small gateway on this machine, for tests.
#![allow(dead_code)]

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};

pub const MACHINE: &str = "machine-SECRET-1";
pub const POLL: &str = "poll-SECRET-1";

pub fn token(agent: &str) -> String {
    format!("agent-SECRET-{agent}")
}

#[derive(Clone, Debug)]
pub struct Seen {
    pub method: String,
    pub path: String,
    pub headers: HashMap<String, String>,
    pub body: Value,
}

pub struct Reply {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

pub fn reply(status: u16, body: Value) -> Reply {
    Reply {
        status,
        headers: vec![],
        body: body.to_string(),
    }
}

/// Reads the request and closes the connection without an answer.
pub fn hang_up() -> Reply {
    Reply {
        status: 0,
        headers: vec![],
        body: String::new(),
    }
}

pub fn redirect(to: &str) -> Reply {
    Reply {
        status: 307,
        headers: vec![("Location".into(), to.into())],
        body: String::new(),
    }
}

pub struct Mock {
    pub url: String,
    pub seen: Arc<Mutex<Vec<Seen>>>,
}

impl Mock {
    pub fn start(answer: impl Fn(&str, &Seen) -> Reply + Send + Sync + 'static) -> Mock {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let answer = Arc::new(answer);
        let (origin, log) = (url.clone(), seen.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let (origin, log, answer) = (origin.clone(), log.clone(), answer.clone());
                std::thread::spawn(move || {
                    let Some(request) = read(&stream) else { return };
                    log.lock().unwrap().push(request.clone());
                    let reply = answer(&origin, &request);
                    if reply.status == 0 {
                        return;
                    }
                    let mut text = format!(
                        "HTTP/1.1 {} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
                        reply.status,
                        reply.body.len()
                    );
                    for (name, value) in reply.headers {
                        text += &format!("{name}: {value}\r\n");
                    }
                    text += "\r\n";
                    text += &reply.body;
                    let _ = (&stream).write_all(text.as_bytes());
                });
            }
        });
        Mock { url, seen }
    }

    pub fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

fn read(stream: &TcpStream) -> Option<Seen> {
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .ok()?;
    let mut reader = BufReader::new(stream);
    let mut first = String::new();
    reader.read_line(&mut first).ok()?;
    let mut words = first.split_whitespace();
    let method = words.next()?.to_owned();
    let path = words.next()?.to_owned();
    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':')?;
        headers.insert(name.to_lowercase(), value.trim().to_owned());
    }
    let length = headers
        .get("content-length")
        .map_or(0, |l| l.parse().unwrap());
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    Some(Seen {
        method,
        path,
        headers,
        body: serde_json::from_slice(&body).unwrap_or(Value::Null),
    })
}

/// A gateway that follows the contract. `agents` get access.
pub fn contract(agents: &'static [&'static str]) -> impl Fn(&str, &Seen) -> Reply {
    let revoked = Mutex::new(false);
    move |origin, r| {
        let auth = r.headers.get("authorization").cloned().unwrap_or_default();
        let gone = || reply(401, json!({ "error": "revoked", "message": "Revoked." }));
        match r.path.as_str() {
            "/api/pair/start" => reply(
                200,
                json!({
                    "pairing_id": "p1", "poll_secret": POLL, "code": "ABCD-EFGH",
                    "verify_url": format!("{origin}/pair?code=ABCD-EFGH"),
                    "expires_in": 600, "interval": 1
                }),
            ),
            "/api/pair/poll" => {
                assert_eq!(r.body, json!({ "pairing_id": "p1", "poll_secret": POLL }));
                *revoked.lock().unwrap() = false;
                let tokens: serde_json::Map<_, _> = agents
                    .iter()
                    .map(|a| (a.to_string(), json!(token(a))))
                    .collect();
                reply(
                    200,
                    json!({ "status": "approved", "machine_id": "m1", "machine_token": MACHINE, "agents": tokens }),
                )
            }
            "/api/machine" | "/api/machine/revoke" => {
                let mut revoked = revoked.lock().unwrap();
                if *revoked || auth != format!("Bearer {MACHINE}") {
                    return gone();
                }
                if r.path.ends_with("revoke") {
                    *revoked = true;
                    return reply(200, json!({ "revoked": true }));
                }
                let list: Vec<_> = agents
                    .iter()
                    .map(|a| json!({ "agent": a, "profile": "Development", "enabled": true, "tools": 42 }))
                    .collect();
                reply(
                    200,
                    json!({
                        "machine": { "id": "m1", "name": "Studio" },
                        "dashboard_url": format!("{origin}/"),
                        "pending_approvals": 2,
                        "agents": list,
                        "connectors": [
                            { "id": "notion", "name": "Notion", "status": "connected", "tools": 12 },
                            { "id": "linear", "name": "Linear", "status": "needs_auth", "tools": null }
                        ]
                    }),
                )
            }
            "/mcp" => {
                let Some(agent) = agents
                    .iter()
                    .find(|a| auth == format!("Bearer {}", token(a)))
                else {
                    return gone();
                };
                if *revoked.lock().unwrap() {
                    return gone();
                }
                let Some(id) = r.body.get("id") else {
                    return Reply {
                        status: 202,
                        headers: vec![],
                        body: String::new(),
                    };
                };
                reply(
                    200,
                    json!({ "jsonrpc": "2.0", "id": id, "result": { "agent": agent, "protocolVersion": "2025-11-25" } }),
                )
            }
            _ => reply(
                404,
                json!({ "error": "not_found", "message": "Not found." }),
            ),
        }
    }
}

pub const DASHBOARD: &str = "https://dash.example.com";

/// What the owner of a 0.2 gateway decided.
#[derive(Default)]
pub struct Owner {
    /// Agents with access, and whether it is on.
    pub agents: std::collections::BTreeMap<String, bool>,
    /// Requests: "pending", "approved" or "denied".
    pub asked: std::collections::BTreeMap<String, &'static str>,
    /// Approve at once.
    pub eager: bool,
    pub issued: u32,
}

impl Owner {
    pub fn decide(&mut self, agent: &str, verdict: &'static str) {
        self.asked.insert(agent.into(), verdict);
    }
}

/// A 0.2 gateway with its dashboard on another origin.
pub fn contract2(
    agents: &'static [&'static str],
) -> (Arc<Mutex<Owner>>, impl Fn(&str, &Seen) -> Reply) {
    let owner = Arc::new(Mutex::new(Owner::default()));
    for a in agents {
        owner.lock().unwrap().agents.insert(a.to_string(), true);
    }
    let shared = owner.clone();
    let inner = contract(agents);
    let answer = move |origin: &str, r: &Seen| {
        let mut o = shared.lock().unwrap();
        let approvals = format!("{DASHBOARD}/approvals");
        let agent = r.body["agent"].as_str().unwrap_or_default().to_owned();
        let edit = |change: &dyn Fn(&mut Value)| {
            let mut answer = inner(origin, r);
            let mut body: Value = serde_json::from_str(&answer.body).unwrap();
            if answer.status == 200 {
                change(&mut body);
                answer.body = body.to_string();
            }
            answer
        };
        match r.path.as_str() {
            "/api/pair/start" => edit(&|b| {
                b["dashboard_origin"] = json!(DASHBOARD);
                b["verify_url"] = json!(format!("{DASHBOARD}/pair?code=ABCD-EFGH"));
            }),
            "/api/machine" => edit(&|b| {
                let with = |state: &str| -> Vec<&String> {
                    o.asked
                        .iter()
                        .filter(|(_, s)| **s == state)
                        .map(|(a, _)| a)
                        .collect()
                };
                b["dashboard_url"] = json!(format!("{DASHBOARD}/"));
                b["approvals_url"] = json!(approvals);
                b["pending_agents"] = json!(with("pending"));
                b["claimable_agents"] = json!(with("approved"));
                b["agents"] = o
                    .agents
                    .iter()
                    .map(|(a, on)| json!({ "agent": a, "profile": "Development", "enabled": on, "tools": 3 }))
                    .collect();
            }),
            "/api/machine/agents" | "/api/machine/agents/claim" => {
                assert_eq!(r.method, "POST");
                assert_eq!(r.headers["authorization"], format!("Bearer {MACHINE}"));
                if r.path.ends_with("agents") {
                    let state = if o.eager { "approved" } else { "pending" };
                    o.asked.insert(agent, state);
                    return reply(
                        200,
                        json!({ "status": "pending", "approvals_url": approvals }),
                    );
                }
                match o.asked.get(&agent).copied() {
                    Some("approved") => {
                        o.asked.remove(&agent);
                        o.agents.insert(agent.clone(), true);
                        o.issued += 1;
                        reply(
                            200,
                            json!({ "status": "approved", "token": format!("{}-{}", token(&agent), o.issued) }),
                        )
                    }
                    Some(state) => reply(200, json!({ "status": state })),
                    None => reply(200, json!({ "status": "none" })),
                }
            }
            "/mcp" => {
                let auth = r.headers.get("authorization").cloned().unwrap_or_default();
                let who = auth
                    .strip_prefix("Bearer agent-SECRET-")
                    .unwrap_or_default();
                let who = who.split('-').next().unwrap_or_default().to_owned();
                if o.agents.get(&who) != Some(&true) {
                    let mut no = reply(401, json!({ "error": "revoked", "message": "Revoked." }));
                    no.headers.push((
                        "WWW-Authenticate".into(),
                        format!("Bearer resource_metadata=\"{origin}/.well-known/oauth-protected-resource\""),
                    ));
                    return no;
                }
                reply(
                    200,
                    json!({ "jsonrpc": "2.0", "id": r.body["id"], "result": { "agent": who } }),
                )
            }
            _ => inner(origin, r),
        }
    };
    (owner, answer)
}
