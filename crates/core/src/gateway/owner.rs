//! The owner key of a gateway, which buys one-time sign-in links to its dashboard. Each key is
//! bound to one origin and is sent only there. Nothing here returns a key.

use std::collections::BTreeMap;
use std::fmt;
use std::time::Duration;

use anyhow::{Context, anyhow, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use super::credentials::{self, Credentials, Secret};
use super::http::{Answer, Call, Client, Failure, Origin};
use super::{DOCS_URL, Pages};
use crate::Env;

pub use super::presence::Presence;

const LINK: &str = "/api/owner/link";
const KEYS: &str = "owner-keys.json";
const KNOWN: &str = "known.json";
// The gateway refuses a shorter GATEWAY_ADMIN_PASSWORD.
const SHORTEST: usize = 24;
const LONGEST: usize = 1024;
const MOST_ORIGINS: usize = 64;

/// Where owner keys live, one per origin. `Owner::here` picks the real one; tests bring their own.
pub trait OwnerStore {
    /// The origins that have a key. Must not read a key or prompt.
    fn origins(&self) -> anyhow::Result<Vec<String>>;
    fn get(&self, origin: &str) -> anyhow::Result<Option<String>>;
    fn put(&self, origin: &str, key: &str) -> anyhow::Result<()>;
    /// False when there was none.
    fn remove(&self, origin: &str) -> anyhow::Result<bool>;
}

/// A 0600 file in the private folder of the gateway.
struct FileStore(Env);

impl FileStore {
    fn all(&self) -> anyhow::Result<BTreeMap<String, Secret>> {
        credentials::read(&self.0, KEYS)
            .map(Option::unwrap_or_default)
            .map_err(|_| {
                let path = self.0.short(&credentials::folder(&self.0).join(KEYS));
                anyhow!(
                    "{path} is damaged or readable by others. Delete it, replace the owner key at your gateway and save the new one"
                )
            })
    }

    fn keep(&self, all: &BTreeMap<String, Secret>) -> anyhow::Result<()> {
        if all.is_empty() {
            credentials::remove(&self.0, KEYS)
        } else {
            credentials::write(&self.0, KEYS, all)
        }
    }
}

impl OwnerStore for FileStore {
    fn origins(&self) -> anyhow::Result<Vec<String>> {
        Ok(self.all()?.into_keys().collect())
    }

    fn get(&self, origin: &str) -> anyhow::Result<Option<String>> {
        Ok(self.all()?.remove(origin).map(|k| k.expose().to_owned()))
    }

    fn put(&self, origin: &str, key: &str) -> anyhow::Result<()> {
        let _lock = credentials::lock(&self.0)?;
        let mut all = self.all()?;
        all.insert(origin.into(), Secret::new(key));
        self.keep(&all)
    }

    fn remove(&self, origin: &str) -> anyhow::Result<bool> {
        let _lock = credentials::lock(&self.0)?;
        let mut all = self.all()?;
        let had = all.remove(origin).is_some();
        if had {
            self.keep(&all)?;
        }
        Ok(had)
    }
}

/// What this machine remembers about gateways, also after disconnecting. Holds no secret.
#[derive(Default, Serialize, Deserialize)]
struct Known {
    /// The gateway this machine was last connected to.
    #[serde(default)]
    last: Option<String>,
    /// Dashboard origins that gateways named, by the origin that was called. This is only the
    /// word of the called server.
    #[serde(default)]
    dashboards: BTreeMap<String, String>,
    /// What the server that holds each saved key said about itself, by the origin of the key.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    vouched: BTreeMap<String, Vouched>,
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
struct Vouched {
    /// Where that server put its sign-in link.
    dashboard: String,
    /// The other origins it serves. Empty when it named none.
    #[serde(default)]
    origins: Vec<String>,
}

impl Known {
    fn load(env: &Env) -> Known {
        credentials::read(env, KNOWN)
            .ok()
            .flatten()
            .unwrap_or_default()
    }

    fn note(&mut self, origin: &str, dashboard: Option<&str>) {
        match dashboard {
            Some(d) => self.dashboards.insert(origin.into(), d.into()),
            None => self.dashboards.remove(origin),
        };
    }

    fn vouches(&self, key: &Origin, other: &Origin) -> bool {
        self.vouched
            .get(&key.to_string())
            .is_some_and(|v| v.origins.contains(&other.to_string()))
    }

    /// The saved keys whose servers speak for the dashboard that `called` names.
    fn guardians(&self, saved: &[Origin], called: &Origin, dashboard: &Origin) -> Vec<Origin> {
        let named = dashboard.to_string();
        let mut found: Vec<Origin> = saved
            .iter()
            .filter(|key| *key != called)
            .filter(|key| {
                *key == dashboard
                    || self
                        .vouched
                        .get(&key.to_string())
                        .is_some_and(|v| v.dashboard == named)
            })
            .cloned()
            .collect();
        found.sort_by_key(|key| key != dashboard);
        found
    }

    /// Whether `called` may send the owner to `dashboard`. Any server can name the dashboard of
    /// a gateway whose key is saved here and relay a pairing of its own there. So that
    /// dashboard's own server has to confirm that `called` belongs to it.
    fn trusted(&self, saved: &[Origin], called: &Origin, dashboard: &Origin) -> bool {
        let guardians = self.guardians(saved, called, dashboard);
        guardians.is_empty() || guardians.iter().any(|key| self.vouches(key, called))
    }
}

fn relay(called: &Origin, dashboard: &Origin) -> anyhow::Error {
    anyhow!(
        "{called} says its dashboard is {dashboard}, but {dashboard} does not confirm that {called} belongs to it. nikothine stopped, because another server could be trying to get access to your gateway. If this is your gateway, use the address {dashboard} instead"
    )
}

/// Needs the lock. Losing this note must not fail a connection.
pub(super) fn remember(env: &Env, owner: &Owner, saved: &Credentials) {
    let mut known = Known::load(env);
    let trusted = match Pages::of(saved) {
        Ok(Pages {
            called,
            dashboard: Some(d),
        }) => owner
            .origins()
            .is_ok_and(|keys| known.trusted(&keys, &called, &d)),
        _ => true,
    };
    if trusted {
        known.last = Some(saved.origin.clone());
        known.note(&saved.origin, saved.dashboard.as_deref());
    } else {
        known.note(&saved.origin, None);
    }
    let _ = credentials::write(env, KNOWN, &known);
}

/// A one-time sign-in link. `Debug` hides it.
pub struct SignIn {
    url: String,
    pub origin: String,
    /// Seconds until it expires.
    pub expires_in: u32,
}

impl SignIn {
    pub fn expose(&self) -> &str {
        &self.url
    }
}

impl fmt::Debug for SignIn {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SignIn({}, hidden)", self.origin)
    }
}

#[derive(Debug)]
pub struct Saved {
    pub origin: String,
    /// Why the gateway could not confirm the key. `None` when it did.
    pub unchecked: Option<String>,
}

/// The address to open for a page of the dashboard.
pub struct Opening {
    pub url: String,
    /// Why signing in failed, when it did for an unexpected reason.
    pub trouble: Option<String>,
}

enum Refusal {
    Old,
    /// The gateway has no owner key, only a password.
    Keyless,
    Wrong,
    Cancelled,
    Away,
    Foreign,
    Failed(Failure),
}

impl Refusal {
    fn explain(&self, origin: &Origin) -> String {
        match self {
            Refusal::Old => format!(
                "{origin} is too old for sign-in links. Update the gateway to 1.0, or sign in at {origin}/ yourself"
            ),
            Refusal::Keyless => format!(
                "{origin} has no owner key. Sign in at {origin}/ with your gateway password. `nikothine gateway owner forget {origin}` removes the old key"
            ),
            Refusal::Wrong => format!(
                "{origin} does not accept the saved owner key. Save the current one with `nikothine gateway owner save {origin}`, or sign in at {origin}/ with your password"
            ),
            Refusal::Cancelled => "Sign-in was cancelled".into(),
            Refusal::Away => {
                "macOS could not ask for Touch ID or your password. Run this on the Mac itself, not over SSH".into()
            }
            Refusal::Foreign => format!(
                "{origin} gave a sign-in link on another address. If its dashboard has its own address, connect this machine to the gateway first or save the key for the dashboard's address"
            ),
            Refusal::Failed(failure) => failure.to_string(),
        }
    }
}

#[derive(Deserialize)]
struct Minted {
    url: String,
    #[serde(default)]
    expires_in: Option<u32>,
    /// The origins this gateway serves. Read loosely, so that an odd entry vouches for nothing.
    #[serde(default)]
    origins: Value,
}

impl Minted {
    /// The origin of the link, when it is a usable address.
    fn origin(&self) -> Option<Origin> {
        let there =
            Origin::parse(&Url::parse(&self.url).ok()?.origin().ascii_serialization()).ok()?;
        there.page(&self.url)?;
        Some(there)
    }

    fn vouched(&self, key: &Origin) -> Option<Vouched> {
        let dashboard = key.dashboard(&self.origin()?.to_string()).ok()?;
        let mut origins: Vec<String> = Vec::new();
        for entry in self
            .origins
            .as_array()
            .into_iter()
            .flatten()
            .take(MOST_ORIGINS)
        {
            // The same rule as for a dashboard: no plain HTTP vouched for by an HTTPS server.
            let Some(Ok(Some(other))) = entry.as_str().map(|o| key.dashboard(o)) else {
                continue;
            };
            let other = other.to_string();
            if !origins.contains(&other) {
                origins.push(other);
            }
        }
        Some(Vouched {
            dashboard: dashboard.as_ref().unwrap_or(key).to_string(),
            origins,
        })
    }
}

#[derive(Deserialize)]
struct Denied {
    error: String,
}

/// Whether the gateway says that it has no owner key at all. It refuses like a wrong key and
/// tells the two apart only in its message. Missing that costs no more than the other wording.
fn keyless(answer: &Answer) -> bool {
    answer.status == 401
        && serde_json::from_slice::<Denied>(&answer.body).is_ok_and(|d| d.error == "unauthorized")
        && answer
            .message(None)
            .is_some_and(|m| m.to_lowercase().contains("no owner key"))
}

/// What `nikothine gateway login` leads to.
pub enum Login {
    SignedIn(SignIn),
    /// The dashboard, where the owner signs in with a password.
    Plain {
        url: String,
        /// The origin of a saved key that the gateway no longer has.
        stale: Option<String>,
    },
}

fn mint(origin: &Origin, key: &Secret, next: Option<&str>) -> Result<Minted, Refusal> {
    let mut body = json!({ "key": key.expose() });
    if let Some(next) = next {
        body["next"] = next.into();
    }
    let body = body.to_string().into_bytes();
    let answer = Client::new(origin.clone())
        .send(Call {
            path: LINK,
            token: None,
            body: Some(&body),
            headers: Vec::new(),
            accept: "application/json",
            timeout: Duration::from_secs(15),
            limit: 64 << 10,
            // A second link that nobody uses expires by itself.
            repeatable: true,
        })
        .map_err(Refusal::Failed)?;
    match answer.status {
        200..300 => serde_json::from_slice(&answer.body)
            .map_err(|_| Refusal::Failed(Failure::Unexpected(answer.status))),
        300..=399 => Err(Refusal::Failed(Failure::Redirect)),
        _ if keyless(&answer) => Err(Refusal::Keyless),
        // Vercel's deployment protection answers 401 too, in another shape.
        401 if serde_json::from_slice::<Denied>(&answer.body).is_ok() => Err(Refusal::Wrong),
        401 => Err(Refusal::Failed(Failure::Refused {
            status: 401,
            message: Some(
                "Something in front of the gateway refused access. Check that no login wall, such as Vercel Deployment Protection, covers this address".into(),
            ),
        })),
        404 | 405 => Err(Refusal::Old),
        status => Err(Refusal::Failed(Failure::Refused {
            status,
            message: answer.message(Some(key)),
        })),
    }
}

fn shaped(key: &str) -> anyhow::Result<Secret> {
    let key = key.trim();
    ensure!(!key.is_empty(), "No owner key was given");
    ensure!(
        !key.chars().any(char::is_control),
        "The owner key must be a single line"
    );
    ensure!(
        !key.starts_with("nkg_"),
        "This is a token of a machine or an agent, not the owner key"
    );
    ensure!(
        key.encode_utf16().count() >= SHORTEST,
        "This is too short for an owner key. Use the value of GATEWAY_ADMIN_PASSWORD, which has at least {SHORTEST} characters. If your gateway uses only the password you chose (GATEWAY_PASSWORD), there is no key to save. Sign in to its dashboard in your browser"
    );
    ensure!(key.len() <= LONGEST, "This is too long for an owner key");
    Ok(Secret::new(key))
}

fn host(origin: &Origin) -> String {
    let text = origin.to_string();
    text.split_once("://")
        .map_or(text.as_str(), |(_, h)| h)
        .to_owned()
}

fn listed(origins: &[Origin]) -> String {
    let all: Vec<String> = origins.iter().map(Origin::to_string).collect();
    all.join(", ")
}

type Ask = Box<dyn Fn(&str) -> Presence>;

/// The owner keys on this machine.
pub struct Owner<'a> {
    env: &'a Env,
    store: Box<dyn OwnerStore>,
    ask: Ask,
}

impl<'a> Owner<'a> {
    /// The Keychain and Touch ID on macOS, a private file elsewhere.
    pub fn here(env: &'a Env) -> Self {
        #[cfg(target_os = "macos")]
        {
            if super::keychain::belongs_to(&env.home) {
                return Self::with(env, super::keychain::Keychain, super::presence::confirm);
            }
            // Another home, as tests and fixtures use, never reaches the Keychain. Only debug
            // builds skip the prompt for the keys kept in such a home.
            let ask = if cfg!(debug_assertions) {
                |_: &str| Presence::Confirmed
            } else {
                super::presence::confirm
            };
            Self::with(env, FileStore(env.clone()), ask)
        }
        #[cfg(not(target_os = "macos"))]
        Self::with(env, FileStore(env.clone()), |_| Presence::Confirmed)
    }

    pub fn with(
        env: &'a Env,
        store: impl OwnerStore + 'static,
        ask: impl Fn(&str) -> Presence + 'static,
    ) -> Self {
        Owner {
            env,
            store: Box::new(store),
            ask: Box::new(ask),
        }
    }

    fn origins(&self) -> anyhow::Result<Vec<Origin>> {
        let all = self.store.origins()?;
        Ok(all.iter().filter_map(|o| Origin::parse(o).ok()).collect())
    }

    /// The origins of the gateways that have an owner key here.
    pub fn saved(&self) -> anyhow::Result<Vec<String>> {
        Ok(self.origins()?.iter().map(Origin::to_string).collect())
    }

    fn current(&self) -> Option<Pages> {
        let saved = credentials::load(self.env).ok().flatten()?;
        Pages::of(&saved).ok()
    }

    /// Pairs of a called origin and the dashboard origin it named, without those that the
    /// server of a saved key does not confirm.
    fn pairs(&self) -> Vec<(Origin, Origin)> {
        let known = Known::load(self.env);
        let mut pairs: Vec<(Origin, Origin)> = Vec::new();
        if let Some(Pages {
            called,
            dashboard: Some(d),
        }) = self.current()
        {
            pairs.push((called, d));
        }
        for (called, d) in &known.dashboards {
            if let Ok(called) = Origin::parse(called)
                && let Ok(Some(d)) = called.dashboard(d)
            {
                pairs.push((called, d));
            }
        }
        if pairs.is_empty() {
            return pairs;
        }
        let Ok(saved) = self.origins() else {
            return Vec::new();
        };
        pairs.retain(|(called, d)| known.trusted(&saved, called, d));
        pairs
    }

    /// The pages that a link from `origin` may be on.
    fn pages(&self, origin: &Origin) -> Pages {
        let dashboard = self
            .pairs()
            .into_iter()
            .find(|(called, _)| called == origin)
            .map(|(_, d)| d);
        Pages {
            called: origin.clone(),
            dashboard,
        }
    }

    /// Which saved key serves the gateway at `origin`.
    fn serving(&self, origin: &Origin) -> anyhow::Result<Option<Origin>> {
        let saved = self.origins()?;
        if saved.contains(origin) {
            return Ok(Some(origin.clone()));
        }
        let Some(d) = self.pages(origin).dashboard else {
            return Ok(None);
        };
        let known = Known::load(self.env);
        Ok(known
            .guardians(&saved, origin, &d)
            .into_iter()
            .find(|key| known.vouches(key, origin)))
    }

    pub fn has(&self, url: &str) -> bool {
        Origin::parse(url).is_ok_and(|o| matches!(self.serving(&o), Ok(Some(_))))
    }

    /// Refuses a server that names the dashboard of a gateway with a saved key, unless that
    /// gateway confirms the server. Never prompts.
    pub(super) fn check(&self, pages: &Pages) -> anyhow::Result<()> {
        let Some(d) = &pages.dashboard else {
            return Ok(());
        };
        let saved = self.origins()?;
        if Known::load(self.env).trusted(&saved, &pages.called, d) {
            Ok(())
        } else {
            Err(relay(&pages.called, d))
        }
    }

    /// Like `check`, but asks the gateway of the saved key once more when its recorded list
    /// does not name the server. The list can be missing or older than a new domain.
    pub(super) fn confirm(&self, pages: &Pages) -> anyhow::Result<()> {
        let Some(d) = &pages.dashboard else {
            return Ok(());
        };
        let saved = self.origins()?;
        let known = Known::load(self.env);
        if known.trusted(&saved, &pages.called, d) {
            return Ok(());
        }
        let Some(key) = known.guardians(&saved, &pages.called, d).into_iter().next() else {
            return Ok(());
        };
        let reason = format!(
            "check whether {} belongs to your gateway at {}",
            host(&pages.called),
            host(&key)
        );
        // The link is thrown away. Only the list that came with it matters.
        match self.ask_for(&key, &reason, None) {
            Ok(_) => self.check(pages),
            Err(why) => bail!(
                "{}. Could not check whether {} belongs to {d}, so nikothine stopped",
                why.explain(&key).trim_end_matches('.'),
                pages.called
            ),
        }
    }

    /// Refuses before anything of the connected gateway is shown.
    pub(super) fn check_connected(&self) -> anyhow::Result<()> {
        match self.current() {
            Some(pages) => self.check(&pages),
            None => Ok(()),
        }
    }

    /// The gateway meant when none is named.
    pub fn usual(&self) -> Option<String> {
        if let Some(now) = self.current() {
            return Some(now.called.to_string());
        }
        if let Ok([only]) = self.origins().as_deref() {
            return Some(only.to_string());
        }
        let last = Known::load(self.env).last?;
        Origin::parse(&last).ok().map(|o| o.to_string())
    }

    fn learn(&self, key: &Origin, vouched: Option<Vouched>) -> anyhow::Result<()> {
        let key = key.to_string();
        if Known::load(self.env).vouched.get(&key) == vouched.as_ref() {
            return Ok(());
        }
        let _lock = credentials::lock(self.env)?;
        let mut known = Known::load(self.env);
        match vouched {
            Some(v) => known.vouched.insert(key, v),
            None => known.vouched.remove(&key),
        };
        credentials::write(self.env, KNOWN, &known)
    }

    /// Keeps `key` for the gateway at `url`, after asking that gateway whether it is right.
    pub fn save(&self, url: &str, key: &str) -> anyhow::Result<Saved> {
        let origin = Origin::typed(url)?;
        let key = shaped(key)?;
        // The link bought here is thrown away and expires within a minute.
        let (unchecked, learned) = match mint(&origin, &key, None) {
            Ok(minted) => {
                let there = minted.origin().context(Failure::Unexpected(200))?;
                let dashboard = origin.dashboard(&there.to_string())?;
                let vouched = minted.vouched(&origin).context(Failure::Unexpected(200))?;
                (None, Some((dashboard, vouched)))
            }
            Err(Refusal::Wrong) => {
                bail!(
                    "{origin} does not accept this owner key. Use the value of GATEWAY_ADMIN_PASSWORD. If your gateway uses only the password you chose (GATEWAY_PASSWORD), there is no key to save. Sign in at {origin}/ instead. Nothing was saved"
                )
            }
            Err(Refusal::Keyless) => bail!(
                "{origin} has no owner key, so there is nothing to save. Sign in at {origin}/ with your gateway password"
            ),
            Err(Refusal::Old) => (
                Some("This gateway is older than 1.0 and cannot check it".to_owned()),
                None,
            ),
            Err(other) => bail!(
                "{}. Nothing was saved",
                other.explain(&origin).trim_end_matches('.')
            ),
        };
        self.store.put(&origin.to_string(), key.expose())?;
        let _lock = credentials::lock(self.env)?;
        let mut known = Known::load(self.env);
        match learned {
            Some((dashboard, vouched)) => {
                let dashboard = dashboard.map(|d| d.to_string());
                known.note(&origin.to_string(), dashboard.as_deref());
                known.vouched.insert(origin.to_string(), vouched);
            }
            // What an earlier key's server said does not carry over.
            None => {
                known.vouched.remove(&origin.to_string());
            }
        }
        credentials::write(self.env, KNOWN, &known)?;
        Ok(Saved {
            origin: origin.to_string(),
            unchecked,
        })
    }

    fn only(&self, command: &str) -> anyhow::Result<Origin> {
        let mut saved = self.origins()?;
        match saved.len() {
            0 => bail!(
                "No owner key is saved on this machine. Most gateways need none: sign in to the dashboard in your browser with your gateway password. If yours has an owner key, save it with `nikothine gateway owner save <url>`"
            ),
            1 => Ok(saved.remove(0)),
            _ => bail!(
                "Owner keys are saved for several gateways: {}. Name one with `nikothine gateway {command} <url>`",
                listed(&saved)
            ),
        }
    }

    /// Removes the key and returns its origin.
    pub fn forget(&self, url: Option<&str>) -> anyhow::Result<String> {
        let origin = match url {
            Some(url) => Origin::typed(url)?,
            None => self.only("owner forget")?,
        };
        ensure!(
            self.store.remove(&origin.to_string())?,
            "No owner key is saved for {origin}"
        );
        let _ = self.learn(&origin, None);
        Ok(origin.to_string())
    }

    /// Buys a sign-in link, once the person at the machine confirmed.
    pub fn sign_in(&self, url: Option<&str>) -> anyhow::Result<SignIn> {
        self.attempt(url)?
            .map_err(|(origin, _)| anyhow!(Refusal::Keyless.explain(&origin)))
    }

    /// `sign_in`, or the plain dashboard when there is no owner key here or at the gateway.
    pub fn login(&self, url: Option<&str>) -> anyhow::Result<Login> {
        if let Some(url) = self.keyless(url)? {
            return Ok(Login::Plain { url, stale: None });
        }
        Ok(match self.attempt(url)? {
            Ok(link) => Login::SignedIn(link),
            Err((origin, url)) => Login::Plain {
                url,
                stale: Some(origin.to_string()),
            },
        })
    }

    /// The inner error is the key's origin and the dashboard of a gateway without owner keys.
    fn attempt(&self, url: Option<&str>) -> anyhow::Result<Result<SignIn, (Origin, String)>> {
        let (origin, through) = match url {
            Some(url) => {
                let wanted = Origin::typed(url)?;
                let origin = self.serving(&wanted)?.with_context(|| {
                    format!(
                        "No owner key is saved for {wanted}. Sign in at {wanted}/ with your gateway password, or save an owner key with `nikothine gateway owner save {wanted}`"
                    )
                })?;
                (origin, Some(wanted))
            }
            None => {
                let now = match self.current() {
                    Some(now) => self.serving(&now.called)?.map(|o| (o, Some(now.called))),
                    None => None,
                };
                match now {
                    Some(found) => found,
                    None => (self.only("login")?, None),
                }
            }
        };
        let pages = self.pages(&origin);
        let (link, vouched) = match self.buy(&origin, &pages, None) {
            Ok(bought) => bought,
            Err(Refusal::Keyless) => return Ok(Err((origin, pages.at("/")))),
            Err(r) => bail!(r.explain(&origin)),
        };
        if let Some(other) = through.filter(|o| *o != origin)
            && !vouched.origins.contains(&other.to_string())
        {
            return Err(relay(&other, &origin));
        }
        Ok(Ok(link))
    }

    /// The dashboard to sign in to by hand, when `sign_in` would find no owner key for a known
    /// gateway. `None` leaves the answer to `sign_in`. Never prompts or reads a key.
    pub fn keyless(&self, url: Option<&str>) -> anyhow::Result<Option<String>> {
        let origin = match url {
            Some(url) => Origin::typed(url)?,
            None => {
                if !self.origins()?.is_empty() {
                    return Ok(None);
                }
                match self.usual() {
                    Some(usual) => Origin::parse(&usual)?,
                    None => return Ok(None),
                }
            }
        };
        if self.serving(&origin)?.is_some() {
            return Ok(None);
        }
        if let Some(now) = self.current().filter(|now| now.called == origin) {
            self.check(&now)?;
        }
        Ok(Some(self.pages(&origin).at("/")))
    }

    /// Asks the person, then buys a link and keeps the list of origins that came with it.
    fn ask_for(
        &self,
        origin: &Origin,
        reason: &str,
        next: Option<&str>,
    ) -> Result<(Minted, Vouched), Refusal> {
        match (self.ask)(reason) {
            Presence::Confirmed => {}
            Presence::Cancelled => return Err(Refusal::Cancelled),
            Presence::Unavailable => return Err(Refusal::Away),
        }
        let local = |e: anyhow::Error| {
            Refusal::Failed(Failure::Refused {
                status: 0,
                message: Some(e.to_string()),
            })
        };
        let key = match self.store.get(&origin.to_string()) {
            Ok(Some(key)) => Secret::new(&key),
            Ok(None) => return Err(Refusal::Wrong),
            Err(e) => return Err(local(e)),
        };
        let minted = mint(origin, &key, next)?;
        let vouched = minted.vouched(origin);
        // A stale list must not outlive a newer answer.
        self.learn(origin, vouched.clone()).map_err(local)?;
        Ok((minted, vouched.ok_or(Refusal::Foreign)?))
    }

    fn buy(
        &self,
        origin: &Origin,
        pages: &Pages,
        next: Option<&str>,
    ) -> Result<(SignIn, Vouched), Refusal> {
        let reason = format!("sign in to your gateway at {}", host(origin));
        let (minted, vouched) = self.ask_for(origin, &reason, next)?;
        let url = pages.page(&minted.url).ok_or(Refusal::Foreign)?;
        let link = SignIn {
            url,
            origin: origin.to_string(),
            expires_in: minted.expires_in.unwrap_or(60),
        };
        Ok((link, vouched))
    }

    /// `page` of the gateway `pages`, behind a sign-in link when there is a key for it.
    /// Otherwise, and whenever signing in does not work out, the page itself. Fails only for
    /// a server that borrows the dashboard of another gateway.
    pub(super) fn opening(&self, pages: &Pages, page: String) -> anyhow::Result<Opening> {
        self.check(pages)?;
        let plain = |trouble| {
            Ok(Opening {
                url: page.clone(),
                trouble,
            })
        };
        let Ok(saved) = self.origins() else {
            return plain(None);
        };
        let key = if saved.contains(&pages.called) {
            Some(pages.called.clone())
        } else if let Some(d) = &pages.dashboard {
            let known = Known::load(self.env);
            known
                .guardians(&saved, &pages.called, d)
                .into_iter()
                .find(|key| known.vouches(key, &pages.called))
        } else {
            None
        };
        let (Some(key), Ok(url)) = (key, Url::parse(&page)) else {
            return plain(None);
        };
        let mut next = url.path().to_owned();
        if let Some(query) = url.query() {
            next = format!("{next}?{query}");
        }
        let mut allowed = self.pages(&key);
        if key == pages.called && pages.dashboard.is_some() {
            allowed.dashboard = pages.dashboard.clone();
        }
        let bought = self.buy(&key, &allowed, Some(&next));
        // The answer may have withdrawn what was confirmed before.
        self.check(pages)?;
        match bought {
            Ok((link, vouched)) => {
                if key != pages.called && !vouched.origins.contains(&pages.called.to_string()) {
                    return Err(relay(&pages.called, &key));
                }
                Ok(Opening {
                    url: link.url,
                    trouble: None,
                })
            }
            Err(Refusal::Old | Refusal::Keyless | Refusal::Cancelled) => plain(None),
            Err(other) => plain(Some(other.explain(&key))),
        }
    }

    /// For the approvals page of the connected gateway.
    pub fn open_connected(&self, page: &str) -> anyhow::Result<Opening> {
        match self.current() {
            Some(pages) if pages.page(page).is_some() => self.opening(&pages, page.into()),
            _ => Ok(Opening {
                url: page.into(),
                trouble: None,
            }),
        }
    }

    /// For the approval page of a pairing.
    pub fn open_pairing(&self, pairing: &super::Pairing) -> anyhow::Result<Opening> {
        let page = pairing.shown.verify_url.clone();
        match pairing.pages() {
            Some(pages) => self.opening(&pages, page),
            None => Ok(Opening {
                url: page,
                trouble: None,
            }),
        }
    }

    /// The gateway with a saved key that `wanted` is a page of.
    pub(super) fn find(&self, wanted: &str) -> Option<(Pages, String)> {
        self.origins().ok()?.iter().find_map(|origin| {
            let pages = self.pages(origin);
            let page = pages.page(wanted)?;
            Some((pages, page))
        })
    }
}

/// The address to connect to: the one given, or the one this machine knows.
pub fn address(env: &Env, url: Option<&str>) -> anyhow::Result<String> {
    Owner::here(env).address(url)
}

impl Owner<'_> {
    pub fn address(&self, url: Option<&str>) -> anyhow::Result<String> {
        if let Some(url) = url {
            return Ok(url.into());
        }
        if let Some(usual) = self.usual() {
            return Ok(usual);
        }
        let saved = self.origins().unwrap_or_default();
        ensure!(
            saved.len() < 2,
            "Owner keys are saved for several gateways: {}. Name one with `nikothine gateway connect <url>`",
            listed(&saved)
        );
        bail!(
            "Name the address of your gateway: `nikothine gateway connect <url>`\nNo gateway yet? `nikothine gateway deploy` shows how to host your own.\nGuide: {DOCS_URL}"
        )
    }
}
