//! Carries newline-delimited JSON-RPC from an agent to `POST /mcp` of the gateway. Only protocol
//! goes to the output. Requests run side by side. Only those that read are sent again after
//! they may have arrived.

use std::io::{BufRead, Read, Write};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{Value, json};

use super::credentials::{self, Credentials};
use super::http::{Call, Client, Failure, Origin};
use super::{NOT_CONNECTED, caller};
use crate::{AgentId, Env};

const PARSE: i32 = -32700;
const INVALID: i32 = -32600;
const UNKNOWN: i32 = -32601;
const FAILED: i32 = -32000;

#[derive(Clone, Debug)]
pub struct Limits {
    /// Bytes of one message from the agent.
    pub request: usize,
    /// Bytes of one answer.
    pub response: u64,
    pub timeout: Duration,
    /// Requests under way at once.
    pub concurrent: usize,
    /// How long requests under way may go on after the input ends.
    pub grace: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            request: 4 << 20,
            response: 16 << 20,
            // Long enough for a slow tool. The agent usually gives up sooner.
            timeout: Duration::from_secs(300),
            concurrent: 16,
            // Long enough for a slow lookup and another try, for input piped in and closed.
            grace: Duration::from_secs(30),
        }
    }
}

/// Serves until the input ends. An agent that started another agent's entry gets its own access.
pub fn serve(
    env: &Env,
    agent: AgentId,
    input: impl BufRead,
    output: impl Write + Send + 'static,
) -> anyhow::Result<()> {
    let found = caller::parent();
    let chosen = found.unwrap_or(agent);
    if chosen != agent {
        eprintln!(
            "nikothine: {} started the entry of {}, so it gets the access of {}",
            chosen.name(),
            agent.name(),
            chosen.name()
        );
    }
    run(
        env,
        chosen,
        found.is_none(),
        Limits::default(),
        input,
        output,
    )
}

/// Serves as `agent`, whoever started this process.
pub fn serve_with(
    env: &Env,
    agent: AgentId,
    limits: Limits,
    input: impl BufRead,
    output: impl Write + Send + 'static,
) -> anyhow::Result<()> {
    run(env, agent, false, limits, input, output)
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Bridge {
    env: Env,
    limits: Limits,
    output: Mutex<Box<dyn Write + Send>>,
    client: Mutex<Option<Client>>,
    /// Agreed on in `initialize`.
    version: Mutex<Option<String>>,
    busy: Mutex<Busy>,
    freed: Condvar,
}

fn run(
    env: &Env,
    mut agent: AgentId,
    mut listen: bool,
    limits: Limits,
    mut input: impl BufRead,
    output: impl Write + Send + 'static,
) -> anyhow::Result<()> {
    let bridge = Arc::new(Bridge {
        env: env.clone(),
        limits,
        output: Mutex::new(Box::new(output)),
        client: Mutex::new(None),
        version: Mutex::new(None),
        busy: Mutex::new(Busy::default()),
        freed: Condvar::new(),
    });
    loop {
        let line = match next_line(&mut input, bridge.limits.request)? {
            Line::End => break,
            Line::TooLong => {
                let text = format!(
                    "The request is larger than {} bytes. Send less at once.",
                    bridge.limits.request
                );
                bridge.write(&error(&Value::Null, INVALID, &text));
                continue;
            }
            Line::Text(line) => line,
        };
        let line = line.trim_ascii();
        if line.is_empty() {
            continue;
        }
        let Ok(message) = serde_json::from_slice::<Value>(line) else {
            bridge.write(&error(&Value::Null, PARSE, "This line is not valid JSON."));
            continue;
        };
        let id = message.get("id").cloned();
        let valid_id = id
            .as_ref()
            .is_none_or(|id| id.is_string() || id.is_number());
        let method = message["method"].as_str().map(str::to_owned);
        let (Some(method), true) = (method, valid_id) else {
            // An answer to a request of the server has nowhere to go: the gateway sends none.
            let answer = message.get("result").is_some() || message.get("error").is_some();
            if !(answer && message.get("method").is_none()) {
                let id = id.filter(|_| valid_id).unwrap_or(Value::Null);
                bridge.write(&error(&id, INVALID, "Send one JSON-RPC request per line."));
            }
            continue;
        };
        if listen && let Some(client) = introduced(&message) {
            listen = false;
            if let Some(found) = caller::introduced(client)
                && found != agent
            {
                eprintln!(
                    "nikothine: {} started the entry of {}, so it gets the access of {}",
                    found.name(),
                    agent.name(),
                    found.name()
                );
                agent = found;
            }
        }
        let job = Job {
            agent,
            id,
            method,
            body: line.to_vec(),
            headers: headers(&message),
        };
        // Later requests can depend on a notification, so it arrives first.
        if job.id.is_none() && job.method != "notifications/cancelled" {
            bridge.forward(job, None);
            continue;
        }
        let turn = bridge.take(job.id.clone());
        let worker = bridge.clone();
        let id = job.id.clone();
        let spawned = std::thread::Builder::new()
            .name("gateway".into())
            .spawn(move || {
                worker.forward(job, Some(turn));
                worker.free(turn);
            });
        if spawned.is_err() {
            bridge.free(turn);
            if let Some(id) = id {
                bridge.write(&error(
                    &id,
                    FAILED,
                    "nikothine is out of resources. Try again.",
                ));
            }
        }
    }
    let end = Instant::now() + bridge.limits.grace;
    let mut busy = lock(&bridge.busy);
    while busy.count > 0 {
        let left = end.saturating_duration_since(Instant::now());
        if left.is_zero() {
            // Whoever still reads learns why there is no answer.
            busy.over = true;
            let text = format!(
                "The input ended and the gateway did not answer within {} seconds. The action may still have happened.",
                bridge.limits.grace.as_secs()
            );
            for (_, id) in std::mem::take(&mut busy.open) {
                bridge.write(&error(&id, FAILED, &text));
            }
            break;
        }
        busy = bridge
            .freed
            .wait_timeout(busy, left)
            .unwrap_or_else(PoisonError::into_inner)
            .0;
    }
    Ok(())
}

#[derive(Default)]
struct Busy {
    count: usize,
    turns: u64,
    /// Requests without an answer yet.
    open: Vec<(u64, Value)>,
    over: bool,
}

/// Requests that change nothing at the gateway. `tools/call` and unknown methods are not among
/// them.
fn repeatable(method: &str) -> bool {
    matches!(
        method,
        "initialize"
            | "notifications/initialized"
            | "ping"
            | "server/discover"
            | "tools/list"
            | "resources/list"
            | "resources/templates/list"
            | "prompts/list"
    )
}

enum Line {
    Text(Vec<u8>),
    TooLong,
    End,
}

/// Reads one line and skips the rest of one that is too long.
fn next_line(input: &mut impl BufRead, most: usize) -> std::io::Result<Line> {
    let mut line = Vec::new();
    let read = input
        .by_ref()
        .take(most as u64 + 1)
        .read_until(b'\n', &mut line)?;
    if read == 0 {
        return Ok(Line::End);
    }
    if line.last() == Some(&b'\n') {
        line.pop();
        return Ok(Line::Text(line));
    }
    if line.len() <= most {
        return Ok(Line::Text(line));
    }
    input.skip_until(b'\n')?;
    Ok(Line::TooLong)
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

const VERSION: &str = "io.modelcontextprotocol/protocolVersion";

fn introduced(message: &Value) -> Option<&str> {
    let params = &message["params"];
    params["clientInfo"]["name"]
        .as_str()
        .or_else(|| params["_meta"]["io.modelcontextprotocol/clientInfo"]["name"].as_str())
}

/// MCP 2026-07-28 repeats parts of the body in headers.
fn headers(message: &Value) -> Vec<(&'static str, String)> {
    let params = &message["params"];
    let (Some(version), Some(method), true) = (
        params["_meta"][VERSION].as_str(),
        message["method"].as_str(),
        message.get("id").is_some(),
    ) else {
        return Vec::new();
    };
    let mut out = vec![
        ("mcp-protocol-version", version.to_owned()),
        ("mcp-method", method.to_owned()),
    ];
    let field = match method {
        "tools/call" | "prompts/get" => "name",
        "resources/read" => "uri",
        "tasks/get" | "tasks/update" | "tasks/cancel" => "taskId",
        _ => return out,
    };
    if let Some(name) = params[field].as_str() {
        out.push(("mcp-name", header_text(name)));
    }
    out
}

fn header_text(text: &str) -> String {
    let plain = !text.is_empty()
        && text.trim() == text
        && !(text.starts_with("=?base64?") && text.ends_with("?="))
        && text.bytes().all(|b| b == b'\t' || (32..=126).contains(&b));
    if plain {
        text.to_owned()
    } else {
        let coded = base64::engine::general_purpose::STANDARD.encode(text);
        format!("=?base64?{coded}?=")
    }
}

struct Job {
    agent: AgentId,
    id: Option<Value>,
    method: String,
    body: Vec<u8>,
    headers: Vec<(&'static str, String)>,
}

fn reconnect(origin: &str) -> String {
    format!(
        "Reconnect with `{}`, or in nikothine under Agents → Shared connectors.",
        super::connect_command(origin)
    )
}

/// How one agent gets access. `again` when it had access before.
fn regain(
    saved: &Credentials,
    found: Option<&super::Machine>,
    agent: AgentId,
    again: bool,
) -> String {
    let name = agent.name();
    let more = if again { " again" } else { "" };
    let run = if again { "To get it back, run" } else { "Run" };
    if found.is_some_and(super::Machine::can_add) {
        format!(
            "{run} `nikothine gateway add {}` and allow {name}{more} in the dashboard.",
            agent.command()
        )
    } else {
        format!(
            "{run} `nikothine gateway disconnect`, then `{}` and allow {name}{more} on the approval page.",
            super::connect_command(&saved.origin)
        )
    }
}

impl Bridge {
    fn take(&self, id: Option<Value>) -> u64 {
        let mut busy = lock(&self.busy);
        while busy.count >= self.limits.concurrent.max(1) {
            busy = self
                .freed
                .wait(busy)
                .unwrap_or_else(PoisonError::into_inner);
        }
        busy.count += 1;
        busy.turns += 1;
        let turn = busy.turns;
        if let Some(id) = id {
            busy.open.push((turn, id));
        }
        turn
    }

    fn free(&self, turn: u64) {
        let mut busy = lock(&self.busy);
        busy.count -= 1;
        busy.open.retain(|(t, _)| *t != turn);
        self.freed.notify_all();
    }

    fn write(&self, message: &Value) {
        let mut line = message.to_string().into_bytes();
        line.push(b'\n');
        let mut output = lock(&self.output);
        // A closed output also ends the input soon.
        let _ = output.write_all(&line).and_then(|()| output.flush());
    }

    fn client(&self, saved: &Credentials) -> Result<Client, String> {
        let origin = Origin::parse(&saved.origin).map_err(|e| format!("{e}."))?;
        let mut client = lock(&self.client);
        match &*client {
            Some(client) if *client.origin() == origin => Ok(client.clone()),
            _ => Ok(client.insert(Client::new(origin)).clone()),
        }
    }

    fn forward(&self, job: Job, turn: Option<u64>) {
        let id = job.id.clone();
        let answer = self.answer(job);
        let mut busy = lock(&self.busy);
        if busy.over {
            return;
        }
        busy.open.retain(|(t, _)| Some(*t) != turn);
        match (id, answer) {
            (Some(_), Ok(Some(answer))) => self.write(&answer),
            (Some(id), Ok(None)) => self.write(&error(
                &id,
                FAILED,
                "The gateway sent no answer. Try again, or check `nikothine gateway status`.",
            )),
            (Some(id), Err((code, text))) => self.write(&error(&id, code, &text)),
            (None, Err((_, text))) => eprintln!("nikothine: {text}"),
            (None, Ok(_)) => {}
        }
    }

    fn answer(&self, mut job: Job) -> Result<Option<Value>, (i32, String)> {
        let failed = |text: String| (FAILED, text);
        // Read for every request, so that disconnecting and reconnecting count at once.
        let saved = credentials::load(&self.env)
            .map_err(|e| failed(format!("{e:#}.")))?
            .ok_or_else(|| {
                failed(format!(
                    "{NOT_CONNECTED}, or open Agents → Shared connectors in nikothine."
                ))
            })?;
        let name = job.agent.name();
        let token = saved.agents.get(&job.agent).ok_or_else(|| {
            let found = super::machine(&saved).ok().and_then(Result::ok);
            failed(format!(
                "{name} has no access to the gateway on this machine. {}",
                regain(&saved, found.as_ref(), job.agent, false)
            ))
        })?;
        let client = self.client(&saved).map_err(failed)?;
        if job.headers.is_empty()
            && job.method != "initialize"
            && let Some(version) = lock(&self.version).clone()
        {
            job.headers.push(("mcp-protocol-version", version));
        }
        let timeout = if job.id.is_some() {
            self.limits.timeout
        } else {
            self.limits.timeout.min(Duration::from_secs(15))
        };
        let repeatable = repeatable(&job.method);
        let answer = client
            .send(Call {
                path: "/mcp",
                token: Some(token),
                body: Some(&job.body),
                headers: job.headers,
                accept: "application/json, text/event-stream",
                timeout,
                limit: self.limits.response,
                repeatable,
            })
            .map_err(|failure| {
                failed(match failure {
                    Failure::Timeout if repeatable => format!(
                        "The gateway did not answer within {} seconds. Try again.",
                        timeout.as_secs()
                    ),
                    Failure::Timeout => format!(
                        "The gateway did not answer within {} seconds. The action may still have happened, so check before you try again.",
                        timeout.as_secs()
                    ),
                    Failure::TooLarge => format!(
                        "The answer of the gateway is larger than {} bytes. Ask for less at once.",
                        self.limits.response
                    ),
                    other => format!(
                        "{other} ({}). Check the network and `nikothine gateway status`, then try again.",
                        saved.origin
                    ),
                })
            })?;
        let said = answer
            .message(Some(token))
            .map(|m| format!(" {}", m.trim_end_matches('.')) + ".")
            .unwrap_or_default();
        match answer.status {
            401 => {
                // One agent can lose access while the machine still has access.
                let text = if let Ok(Ok(found)) = super::machine(&saved) {
                    format!(
                        "The gateway revoked the access of {name} on this machine. {}",
                        regain(&saved, Some(&found), job.agent, true)
                    )
                } else {
                    format!(
                        "The gateway revoked or no longer knows the access of {name} on this machine. {}",
                        reconnect(&saved.origin)
                    )
                };
                return Err(failed(text));
            }
            300..=399 => return Err(failed(format!("{}.", Failure::Redirect))),
            _ => {}
        }
        let Some(id) = &job.id else {
            return if answer.ok() {
                Ok(None)
            } else {
                Err(failed(format!(
                    "The gateway refused {} (HTTP {}).{said}",
                    job.method, answer.status
                )))
            };
        };
        if answer.ok() && answer.body.trim_ascii().is_empty() {
            return Ok(None);
        }
        let parsed = serde_json::from_slice::<Value>(&answer.body).ok();
        if let Some(mut reply) = parsed.filter(|r| r["jsonrpc"] == "2.0") {
            let refused = reply.get("error").is_some_and(Value::is_object);
            if refused && reply["id"].is_null() && !answer.ok() {
                reply["id"] = id.clone();
            }
            if reply["id"] == *id && (refused || (answer.ok() && reply.get("result").is_some())) {
                if job.method == "initialize"
                    && let Some(version) = reply["result"]["protocolVersion"].as_str()
                {
                    *lock(&self.version) = Some(version.to_owned());
                }
                return Ok(Some(reply));
            }
        }
        let status = answer.status;
        Err(match status {
            200..300 => failed(
                "The gateway sent an answer that nikothine cannot read. Update nikothine and the gateway."
                    .into(),
            ),
            // Lets a client of a newer MCP fall back to `initialize`.
            400 | 404 if job.method == "server/discover" => {
                (UNKNOWN, "Method not found".into())
            }
            403 => failed(format!(
                "The gateway does not allow this for {name}.{said} Check the access of {name} in the dashboard at {}/.",
                saved.dashboard()
            )),
            413 => failed("The request is too large for the gateway. Send less at once.".into()),
            429 => failed(format!(
                "The gateway is limiting requests.{said} Wait a moment and try again."
            )),
            500.. => failed(format!(
                "The gateway failed (HTTP {status}).{said} Try again later, or check the dashboard at {}/.",
                saved.dashboard()
            )),
            _ => failed(format!(
                "The gateway refused the request (HTTP {status}).{said} Check `nikothine gateway status`."
            )),
        })
    }
}
