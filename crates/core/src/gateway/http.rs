//! Talks to one gateway origin. Redirects are never followed, so a token goes only there.

use std::fmt;
use std::io::ErrorKind;
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, ensure};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use ureq::http::{HeaderValue, Request, header};
use url::{Host, Url};

use super::credentials::Secret;
use super::net;

/// `https://host[:port]`, or `http://` on this machine only.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Origin(String);

impl Origin {
    pub fn parse(text: &str) -> anyhow::Result<Self> {
        let url = checked(text)?;
        ensure!(
            url.path() == "/" && url.query().is_none() && url.fragment().is_none(),
            "Enter only the address of the gateway, such as {}",
            url.origin().ascii_serialization()
        );
        Ok(Origin(url.origin().ascii_serialization()))
    }

    /// The origin of an address that a person typed or pasted. `https://` may be missing, and
    /// a path such as `/mcp` is dropped. What a server sends goes through `parse`.
    pub fn typed(text: &str) -> anyhow::Result<Self> {
        let mut text = text.trim();
        // The dashboard offers this whole command to copy.
        if let Some(rest) = text.strip_prefix("nikothine gateway connect")
            && rest.starts_with(char::is_whitespace)
        {
            text = rest.trim();
        }
        for (open, close) in [('"', '"'), ('\'', '\''), ('`', '`'), ('<', '>')] {
            if let Some(inner) = text.strip_prefix(open).and_then(|t| t.strip_suffix(close)) {
                text = inner.trim();
                break;
            }
        }
        let named = text.split_once("://").is_some_and(|(scheme, _)| {
            !scheme.is_empty()
                && scheme
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
        });
        let url = if named {
            checked(text)?
        } else {
            let rest = text.strip_prefix("//").unwrap_or(text);
            let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
            let host = authority.split(':').next().unwrap_or_default();
            let here = host == "127.0.0.1" || host.eq_ignore_ascii_case("localhost");
            let plausible = here
                || authority.starts_with('[')
                || authority.contains('@')
                || (host.contains('.') && !host.starts_with('.') && !host.ends_with('.'));
            ensure!(plausible, FULL);
            let scheme = if here { "http" } else { "https" };
            checked(&format!("{scheme}://{rest}"))?
        };
        let origin = url.origin().ascii_serialization();
        // Easy to copy by mistake right after deploying.
        ensure!(
            !matches!(url.host_str(), Some("vercel.com" | "www.vercel.com")),
            "This is a page of Vercel, not your gateway. Copy the address that ends in .vercel.app, or your own domain"
        );
        ensure!(
            !super::DOCS_URL.starts_with(&format!("{origin}/")),
            "This is the address of the nikothine guide, not of your gateway"
        );
        Ok(Origin(origin))
    }

    pub fn at(&self, path: &str) -> String {
        format!("{}{path}", self.0)
    }

    fn secure(&self) -> bool {
        self.0.starts_with("https://")
    }

    /// The other origin that this gateway names for its dashboard at pairing. `None` when it is
    /// this one. A gateway on the internet cannot send the owner to a page on this machine.
    pub fn dashboard(&self, text: &str) -> anyhow::Result<Option<Origin>> {
        let other = Origin::parse(text)?;
        ensure!(
            other.secure() || !self.secure(),
            "The dashboard of the gateway must use https://"
        );
        Ok((other != *self).then_some(other))
    }

    /// The address when it is a page of this same gateway.
    pub fn page(&self, text: &str) -> Option<String> {
        let url = checked(text).ok()?;
        (url.origin().ascii_serialization() == self.0).then(|| url.into())
    }
}

impl fmt::Display for Origin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

const FULL: &str = "Enter the full address of the gateway, such as https://gateway.example.com";

fn checked(text: &str) -> anyhow::Result<Url> {
    let text = text.trim();
    ensure!(
        text.len() <= 2000
            && !text
                .chars()
                .any(|c| c.is_control() || c.is_whitespace() || c == '\\'),
        FULL
    );
    let (scheme, rest) = text.split_once("://").ok_or_else(|| anyhow!(FULL))?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    ensure!(!authority.is_empty(), FULL);
    ensure!(
        !authority.contains('@'),
        "Leave the user name and password out of the address"
    );
    let url = Url::parse(text).map_err(|_| anyhow!(FULL))?;
    ensure!(url.host().is_some(), FULL);
    let scheme = scheme.to_ascii_lowercase();
    let here = match url.host() {
        // The written form must be plain too, so that `0x7f.1` is not taken for this machine.
        Some(Host::Ipv4(ip)) => {
            ip == std::net::Ipv4Addr::LOCALHOST && authority.split(':').next() == Some("127.0.0.1")
        }
        Some(Host::Domain("localhost")) => authority
            .split(':')
            .next()
            .is_some_and(|h| h.eq_ignore_ascii_case("localhost")),
        _ => false,
    };
    match scheme.as_str() {
        "https" => Ok(url),
        "http" if here => Ok(url),
        _ => bail!("The address of the gateway must start with https://"),
    }
}

#[derive(Debug)]
pub enum Failure {
    /// The gateway does not accept the token.
    Revoked,
    Unreachable(String),
    Timeout,
    TooLarge,
    Redirect,
    /// An answer that the contract does not describe.
    Unexpected(u16),
    Refused {
        status: u16,
        message: Option<String>,
    },
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Failure::Revoked => f.write_str("The gateway no longer accepts this machine"),
            Failure::Unreachable(why) => write!(f, "Could not reach the gateway: {why}"),
            Failure::Timeout => f.write_str("The gateway did not answer in time"),
            Failure::TooLarge => f.write_str("The answer of the gateway is too large"),
            Failure::Redirect => f.write_str(
                "The gateway sent a redirect, which nikothine does not follow. Check its address",
            ),
            Failure::Unexpected(status) => write!(
                f,
                "This address does not answer like a nikothine gateway (HTTP {status})"
            ),
            Failure::Refused {
                message: Some(message),
                ..
            } => f.write_str(message),
            Failure::Refused { status, .. } => {
                write!(f, "The gateway refused the request (HTTP {status})")
            }
        }
    }
}

impl std::error::Error for Failure {}

impl From<ureq::Error> for Failure {
    // Fixed words, so that nothing of a request can end up in a message.
    fn from(error: ureq::Error) -> Self {
        use ureq::Error as E;
        let why = match error {
            E::Timeout(_) => return Failure::Timeout,
            E::BodyExceedsLimit(_) => return Failure::TooLarge,
            E::Io(e) if e.kind() == std::io::ErrorKind::TimedOut => return Failure::Timeout,
            E::HostNotFound => "its name was not found",
            E::Io(e) if net::is_no_name(&e) => "its name could not be looked up",
            E::ConnectionFailed => "the connection failed",
            E::Io(e)
                if matches!(
                    e.kind(),
                    ErrorKind::HostUnreachable
                        | ErrorKind::NetworkUnreachable
                        | ErrorKind::NetworkDown
                ) =>
            {
                "the network is unreachable"
            }
            E::Tls(_) | E::Rustls(_) => "the secure connection failed",
            E::Io(e) if e.kind() == std::io::ErrorKind::ConnectionRefused => {
                "nothing answers at this address"
            }
            E::Io(e) if e.kind() == std::io::ErrorKind::InvalidData => {
                "the secure connection failed"
            }
            E::Io(_) => "the connection broke",
            E::ConnectProxyFailed(_) | E::InvalidProxyUrl => "the proxy failed",
            _ => "the connection failed",
        };
        Failure::Unreachable(why.into())
    }
}

pub struct Answer {
    pub status: u16,
    pub body: Vec<u8>,
}

#[derive(Deserialize)]
struct Refusal {
    #[serde(rename = "error")]
    _error: String,
    #[serde(default)]
    message: Option<String>,
}

impl Answer {
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /// The sentence of a contract error, made safe to print.
    pub fn message(&self, secret: Option<&Secret>) -> Option<String> {
        let refusal: Refusal = serde_json::from_slice(&self.body).ok()?;
        let message = refusal.message?;
        let message = match secret {
            Some(secret) => message.replace(secret.expose(), "…"),
            None => message,
        };
        let message = clean(&message, 300);
        (!message.is_empty()).then_some(message)
    }

    fn json<T: DeserializeOwned>(&self, secret: Option<&Secret>) -> Result<T, Failure> {
        match self.status {
            200..300 => {
                serde_json::from_slice(&self.body).map_err(|_| Failure::Unexpected(self.status))
            }
            300..=399 => Err(Failure::Redirect),
            401 if secret.is_some() => Err(Failure::Revoked),
            status => Err(Failure::Refused {
                status,
                message: self.message(secret),
            }),
        }
    }
}

/// One line of text from elsewhere, without control characters.
pub fn clean(text: &str, most: usize) -> String {
    let text: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|c| !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
        .take(most)
        .collect();
    text.trim().to_owned()
}

const API_LIMIT: u64 = 1 << 20;
const API_TIMEOUT: Duration = Duration::from_secs(15);
/// Pauses before another try.
const PAUSES: [Duration; 2] = [Duration::from_millis(300), Duration::from_millis(1200)];
/// No new try starts later than this after the first.
const PATIENCE: Duration = Duration::from_secs(12);

/// Whether a failure of the connection is worth another try. `unsent` means that the gateway
/// cannot have seen the request. Otherwise only a `repeatable` request goes again.
fn again(error: &ureq::Error, unsent: bool, repeatable: bool) -> bool {
    use ureq::Error as E;
    match error {
        // A certificate that is refused now is refused next time too.
        E::Io(e) if e.kind() == ErrorKind::InvalidData => false,
        // Waiting as long once more helps nobody.
        E::Timeout(_) => unsent,
        E::Io(e) if e.kind() == ErrorKind::TimedOut => unsent,
        E::Io(_) | E::ConnectionFailed | E::ConnectProxyFailed(_) => unsent || repeatable,
        // Some resolvers say this during a short outage.
        E::HostNotFound => unsent,
        _ => false,
    }
}

/// Requests that do no harm when they arrive twice. Pairing and claiming hand out tokens once.
fn repeatable(path: &str) -> bool {
    matches!(
        path,
        "/api/machine" | "/api/machine/revoke" | "/api/machine/agents"
    )
}

#[derive(Clone)]
pub struct Client {
    origin: Origin,
    agent: ureq::Agent,
}

enum Tried {
    Refused(Failure),
    Failed(ureq::Error),
}

impl From<ureq::Error> for Tried {
    fn from(error: ureq::Error) -> Self {
        Tried::Failed(error)
    }
}

pub struct Call<'a> {
    pub path: &'a str,
    pub token: Option<&'a Secret>,
    pub body: Option<&'a [u8]>,
    pub headers: Vec<(&'static str, String)>,
    pub accept: &'static str,
    pub timeout: Duration,
    pub limit: u64,
    /// Whether sending it twice does no harm.
    pub repeatable: bool,
}

impl Client {
    pub fn new(origin: Origin) -> Self {
        let mut config = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .https_only(origin.secure())
            .timeout_resolve(Some(Duration::from_secs(8)))
            .timeout_connect(Some(Duration::from_secs(10)))
            .max_idle_connections_per_host(8)
            .user_agent(concat!("nikothine/", env!("CARGO_PKG_VERSION")));
        if !origin.secure() {
            // Plain HTTP to this machine never leaves it through a proxy.
            config = config.proxy(None);
        }
        Client {
            origin,
            agent: net::agent(config.build()),
        }
    }

    pub fn origin(&self) -> &Origin {
        &self.origin
    }

    pub fn send(&self, call: Call<'_>) -> Result<Answer, Failure> {
        let begin = Instant::now();
        let mut pauses = PAUSES.iter();
        let mut timeout = call.timeout;
        loop {
            let (sent, unsent) = net::watch(|| self.once(&call, timeout));
            let error = match sent {
                Ok(answer) => return Ok(answer),
                Err(Tried::Refused(failure)) => return Err(failure),
                Err(Tried::Failed(error)) => error,
            };
            let spent = begin.elapsed();
            match pauses.next() {
                Some(&pause)
                    if again(&error, unsent, call.repeatable)
                        && spent + pause < PATIENCE.min(call.timeout) =>
                {
                    std::thread::sleep(pause);
                    timeout = call.timeout.saturating_sub(begin.elapsed());
                }
                _ => return Err(error.into()),
            }
        }
    }

    fn once(&self, call: &Call<'_>, timeout: Duration) -> Result<Answer, Tried> {
        let mut request = Request::builder()
            .method(if call.body.is_some() { "POST" } else { "GET" })
            .uri(self.origin.at(call.path))
            .header(header::ACCEPT, call.accept);
        if let Some(token) = call.token {
            let mut value = HeaderValue::from_str(&format!("Bearer {}", token.expose()))
                .map_err(|_| Tried::Refused(Failure::Revoked))?;
            value.set_sensitive(true);
            request = request.header(header::AUTHORIZATION, value);
        }
        for (name, value) in &call.headers {
            if let Ok(value) = HeaderValue::from_str(value) {
                request = request.header(*name, value);
            }
        }
        let broken =
            |_| Tried::Refused(Failure::Unreachable("the request could not be made".into()));
        let response = match call.body {
            Some(body) => {
                let request = request
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(body)
                    .map_err(broken)?;
                let request = self
                    .agent
                    .configure_request(request)
                    .timeout_global(Some(timeout))
                    .build();
                self.agent.run(request)?
            }
            None => {
                let request = request.body(()).map_err(broken)?;
                let request = self
                    .agent
                    .configure_request(request)
                    .timeout_global(Some(timeout))
                    .build();
                self.agent.run(request)?
            }
        };
        let status = response.status().as_u16();
        let body = response
            .into_body()
            .into_with_config()
            .limit(call.limit)
            .read_to_vec()?;
        Ok(Answer { status, body })
    }

    pub fn api<T: DeserializeOwned>(
        &self,
        path: &str,
        token: Option<&Secret>,
        body: Option<&Value>,
    ) -> Result<T, Failure> {
        let body = body.map(|b| b.to_string().into_bytes());
        let answer = self.send(Call {
            path,
            token,
            body: body.as_deref(),
            headers: Vec::new(),
            accept: "application/json",
            timeout: API_TIMEOUT,
            limit: API_LIMIT,
            repeatable: repeatable(path),
        })?;
        answer.json(token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn servers_still_name_bare_origins() {
        for bad in [
            "example.com",
            "https://example.com/path",
            "https://example.com/?a=1",
        ] {
            assert!(Origin::parse(bad).is_err(), "{bad}");
        }
        let here = Origin::parse("https://a.example").unwrap();
        assert!(here.dashboard("b.example").is_err());
        assert!(here.dashboard("https://b.example/x").is_err());
    }

    #[test]
    fn only_safe_requests_go_again() {
        let io = |kind| ureq::Error::Io(std::io::Error::from(kind));
        let broke = io(ErrorKind::ConnectionReset);
        let late = ureq::Error::Timeout(ureq::Timeout::Connect);
        assert!(again(&broke, true, false) && again(&late, true, false));
        assert!(again(&broke, false, true));
        assert!(!again(&broke, false, false));
        assert!(!again(&late, false, true));
        assert!(!again(&io(ErrorKind::InvalidData), true, true));
        assert!(!again(&ureq::Error::BodyExceedsLimit(1), false, true));
        for once in [
            "/api/pair/start",
            "/api/pair/poll",
            "/api/machine/agents/claim",
        ] {
            assert!(!repeatable(once));
        }
    }

    #[test]
    fn a_refused_connection_counts_as_unsent() {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let client = Client::new(Origin::parse(&format!("http://127.0.0.1:{port}")).unwrap());
        let call = Call {
            path: "/mcp",
            token: None,
            body: Some(b"{}"),
            headers: Vec::new(),
            accept: "application/json",
            timeout: API_TIMEOUT,
            limit: API_LIMIT,
            repeatable: false,
        };
        let (sent, unsent) = net::watch(|| client.once(&call, API_TIMEOUT));
        assert!(sent.is_err() && unsent);
    }
}
