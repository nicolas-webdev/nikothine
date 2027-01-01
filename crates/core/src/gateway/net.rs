//! Finds the gateway and opens connections to it, and remembers whether a failure came before
//! anything was sent.

use std::cell::Cell;
use std::io;

use ureq::config::Config;
use ureq::http::Uri;
use ureq::unversioned::resolver::{DefaultResolver, ResolvedSocketAddrs, Resolver};
use ureq::unversioned::transport::{
    ConnectionDetails, Connector, DefaultConnector, NextTimeout, Transport,
};

thread_local! {
    /// ureq connects on the thread that makes the request.
    static UNSENT: Cell<bool> = const { Cell::new(false) };
}

/// Runs one request. The flag is true when it failed before any of it could be sent.
pub fn watch<T>(request: impl FnOnce() -> T) -> (T, bool) {
    UNSENT.set(false);
    let out = request();
    (out, UNSENT.replace(false))
}

/// Marks an error of the name lookup, which Rust reports as a plain I/O error.
#[derive(Debug)]
pub struct NoName;

impl std::fmt::Display for NoName {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("name lookup failed")
    }
}

impl std::error::Error for NoName {}

pub fn is_no_name(error: &io::Error) -> bool {
    error.get_ref().is_some_and(|e| e.is::<NoName>())
}

fn no_name() -> ureq::Error {
    ureq::Error::Io(io::Error::other(NoName))
}

pub fn agent(config: Config) -> ureq::Agent {
    ureq::Agent::with_parts(
        config,
        Watched(DefaultConnector::default()),
        Names::default(),
    )
}

#[derive(Debug)]
struct Watched(DefaultConnector);

impl Connector for Watched {
    type Out = Box<dyn Transport>;

    fn connect(
        &self,
        details: &ConnectionDetails,
        chained: Option<()>,
    ) -> Result<Option<Self::Out>, ureq::Error> {
        let made = self.0.connect(details, chained);
        // A proxy connects through this once more, inside the outer call.
        UNSENT.set(!matches!(made, Ok(Some(_))));
        made
    }
}

#[derive(Debug, Default)]
struct Names(DefaultResolver);

impl Resolver for Names {
    fn resolve(
        &self,
        uri: &Uri,
        config: &Config,
        timeout: NextTimeout,
    ) -> Result<ResolvedSocketAddrs, ureq::Error> {
        #[cfg(target_env = "musl")]
        let found = match split::named(uri) {
            Some((host, port)) => split::cached(&host, port, *timeout.after)
                .map_err(|e| match e {
                    split::Miss::Unknown => ureq::Error::HostNotFound,
                    split::Miss::Failed => no_name(),
                    split::Miss::Late => ureq::Error::Timeout(timeout.reason),
                })
                .map(|all| {
                    let mut out = self.empty();
                    for addr in all.into_iter().take(16) {
                        out.push(addr);
                    }
                    out
                }),
            None => self.0.resolve(uri, config, timeout),
        };
        #[cfg(not(target_env = "musl"))]
        let found = self.0.resolve(uri, config, timeout);
        if found.is_err() {
            UNSENT.set(true);
        }
        found.map_err(|e| match e {
            ureq::Error::Io(_) => no_name(),
            other => other,
        })
    }
}

/// musl asks for IPv4 and IPv6 together and gives up on both when the DNS server fails for one
/// of them, as some do for IPv6. Asking for each alone keeps the answer that did come.
#[cfg(any(target_env = "musl", test))]
mod split {
    use std::collections::HashMap;
    use std::ffi::CString;
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6, UdpSocket};
    use std::sync::mpsc::{self, RecvTimeoutError};
    use std::sync::{Mutex, PoisonError};
    use std::time::{Duration, Instant};

    use ureq::http::Uri;

    /// How long the second family may take after the first answered.
    const PATIENCE: Duration = Duration::from_millis(100);
    const KEEP: Duration = Duration::from_secs(30);

    #[derive(Clone, Copy, Debug, PartialEq)]
    pub enum Miss {
        Unknown,
        Failed,
        Late,
    }

    #[derive(Clone, Copy, Debug, PartialEq)]
    enum Family {
        V4,
        V6,
    }

    type Found = Result<Vec<SocketAddr>, Miss>;

    /// The host and port of a name. Addresses and `localhost` need no lookup of their own.
    pub fn named(uri: &Uri) -> Option<(String, u16)> {
        let host = uri.host()?;
        if host.starts_with('[') || host.parse::<IpAddr>().is_ok() || host == "localhost" {
            return None;
        }
        let port = uri.port_u16().or(match uri.scheme_str()? {
            "https" => Some(443),
            "http" => Some(80),
            _ => None,
        })?;
        Some((host.to_ascii_lowercase(), port))
    }

    type Kept = HashMap<(String, u16), (Instant, Vec<SocketAddr>)>;
    static KEPT: Mutex<Option<Kept>> = Mutex::new(None);

    /// ureq looks the name up before every request, also when it reuses a connection.
    pub fn cached(host: &str, port: u16, most: Duration) -> Found {
        let key = (host.to_owned(), port);
        let kept = || KEPT.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some((at, all)) = kept().as_ref().and_then(|k| k.get(&key))
            && at.elapsed() < KEEP
        {
            return Ok(all.clone());
        }
        let name = host.to_owned();
        let all = both(
            move |family| lookup(&name, port, family),
            routable(),
            most,
            PATIENCE,
        )?;
        kept()
            .get_or_insert_default()
            .insert(key, (Instant::now(), all.clone()));
        Ok(all)
    }

    /// Whether this machine has a way out over IPv6. Connecting UDP sends nothing.
    fn routable() -> bool {
        UdpSocket::bind((Ipv6Addr::UNSPECIFIED, 0))
            .and_then(|s| s.connect((Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 1), 53)))
            .is_ok()
    }

    fn both(
        ask: impl Fn(Family) -> Found + Clone + Send + 'static,
        v6: bool,
        most: Duration,
        patience: Duration,
    ) -> Found {
        let (tell, hear) = mpsc::channel();
        let start = |family: Family| {
            let (ask, tell) = (ask.clone(), tell.clone());
            std::thread::Builder::new()
                .name("lookup".into())
                .spawn(move || {
                    let found = ask(family).and_then(|all| {
                        if all.is_empty() {
                            Err(Miss::Unknown)
                        } else {
                            Ok(all)
                        }
                    });
                    let _ = tell.send((family, found));
                })
                .map_err(|_| Miss::Failed)
        };
        start(Family::V4)?;
        let mut open = 1;
        let mut asked_v6 = v6;
        if v6 {
            start(Family::V6)?;
            open += 1;
        }
        let begin = Instant::now();
        let mut end = begin.checked_add(most);
        let (mut four, mut six) = (Vec::new(), Vec::new());
        let mut miss = Miss::Unknown;
        while open > 0 {
            let left = end.map_or(Duration::MAX, |e| {
                e.saturating_duration_since(Instant::now())
            });
            match hear.recv_timeout(left) {
                Ok((family, found)) => {
                    open -= 1;
                    match found {
                        Ok(all) => {
                            *(if family == Family::V4 {
                                &mut four
                            } else {
                                &mut six
                            }) = all;
                            let soon = Instant::now() + patience;
                            end = Some(end.map_or(soon, |e| e.min(soon)));
                        }
                        Err(why) => {
                            if why == Miss::Failed {
                                miss = why;
                            }
                            // A name may live only on a private IPv6 network.
                            if !asked_v6 {
                                asked_v6 = true;
                                start(Family::V6)?;
                                open += 1;
                            }
                        }
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    miss = Miss::Late;
                    break;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
        if four.is_empty() && six.is_empty() {
            return Err(miss);
        }
        // Take turns, so that one unreachable family does not use up the time.
        let (mut four, mut six) = (four.into_iter(), six.into_iter());
        let mut all = Vec::new();
        loop {
            let pair = [six.next(), four.next()];
            if pair == [None, None] {
                return Ok(all);
            }
            all.extend(pair.into_iter().flatten());
        }
    }

    fn lookup(host: &str, port: u16, family: Family) -> Found {
        let name = CString::new(host).map_err(|_| Miss::Unknown)?;
        // SAFETY: all zeroes is a valid, empty `addrinfo`.
        let mut hints: libc::addrinfo = unsafe { std::mem::zeroed() };
        hints.ai_family = match family {
            Family::V4 => libc::AF_INET,
            Family::V6 => libc::AF_INET6,
        };
        hints.ai_socktype = libc::SOCK_STREAM;
        let mut list: *mut libc::addrinfo = std::ptr::null_mut();
        // SAFETY: the name ends in NUL, and the pointers live through the call.
        let code = unsafe { libc::getaddrinfo(name.as_ptr(), std::ptr::null(), &hints, &mut list) };
        match code {
            0 => {}
            libc::EAI_NONAME => return Err(Miss::Unknown),
            // EAI_NODATA: the name exists without an address of this family.
            #[cfg(target_os = "linux")]
            -5 => return Err(Miss::Unknown),
            _ => return Err(Miss::Failed),
        }
        let mut all = Vec::new();
        let mut at = list;
        // SAFETY: after success `list` is a valid chain until it is freed below, and each
        // address has the layout that its family names.
        unsafe {
            while let Some(info) = at.as_ref() {
                at = info.ai_next;
                if info.ai_addr.is_null() {
                    continue;
                }
                let addr = match info.ai_family {
                    libc::AF_INET => {
                        let a = info.ai_addr.cast::<libc::sockaddr_in>().read_unaligned();
                        SocketAddr::new(
                            Ipv4Addr::from(u32::from_be(a.sin_addr.s_addr)).into(),
                            port,
                        )
                    }
                    libc::AF_INET6 => {
                        let a = info.ai_addr.cast::<libc::sockaddr_in6>().read_unaligned();
                        let ip = Ipv6Addr::from(a.sin6_addr.s6_addr);
                        SocketAddrV6::new(ip, port, a.sin6_flowinfo, a.sin6_scope_id).into()
                    }
                    _ => continue,
                };
                if !all.contains(&addr) {
                    all.push(addr);
                }
            }
            if !list.is_null() {
                libc::freeaddrinfo(list);
            }
        }
        Ok(all)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const LONG: Duration = Duration::from_secs(10);
        const SHORT: Duration = Duration::from_millis(30);

        fn addr(family: Family) -> SocketAddr {
            match family {
                Family::V4 => "192.0.2.1:443",
                Family::V6 => "[2001:db8::1]:443",
            }
            .parse()
            .unwrap()
        }

        #[test]
        fn one_family_is_enough() {
            for v6 in [true, false] {
                let only_four = |f| match f {
                    Family::V4 => Ok(vec![addr(f)]),
                    Family::V6 => Err(Miss::Failed),
                };
                assert_eq!(both(only_four, v6, LONG, SHORT), Ok(vec![addr(Family::V4)]));
                let only_six = |f| match f {
                    Family::V6 => Ok(vec![addr(f)]),
                    Family::V4 => Err(Miss::Unknown),
                };
                assert_eq!(both(only_six, v6, LONG, SHORT), Ok(vec![addr(Family::V6)]));
            }
        }

        #[test]
        fn a_silent_family_does_not_hold_up_the_other() {
            let slow = |f| {
                if f == Family::V6 {
                    std::thread::sleep(Duration::from_secs(5));
                }
                Ok(vec![addr(f)])
            };
            let begin = Instant::now();
            assert_eq!(both(slow, true, LONG, SHORT), Ok(vec![addr(Family::V4)]));
            assert!(begin.elapsed() < Duration::from_secs(3));
        }

        #[test]
        fn families_take_turns_and_failures_are_told_apart() {
            let two = |f| Ok(vec![addr(f), addr(f)]);
            let (four, six) = (addr(Family::V4), addr(Family::V6));
            assert_eq!(both(two, true, LONG, LONG), Ok(vec![six, four, six, four]));
            assert_eq!(
                both(|_| Err(Miss::Unknown), true, LONG, SHORT),
                Err(Miss::Unknown)
            );
            assert_eq!(both(|_| Ok(vec![]), false, LONG, SHORT), Err(Miss::Unknown));
            let half = |f| {
                Err(if f == Family::V4 {
                    Miss::Failed
                } else {
                    Miss::Unknown
                })
            };
            assert_eq!(both(half, true, LONG, SHORT), Err(Miss::Failed));
            let never = |_| {
                std::thread::sleep(Duration::from_secs(2));
                Err(Miss::Failed)
            };
            assert_eq!(both(never, true, SHORT, SHORT), Err(Miss::Late));
        }

        #[test]
        fn the_system_answers_for_each_family() {
            assert_eq!(
                lookup("localhost", 8443, Family::V4),
                Ok(vec!["127.0.0.1:8443".parse().unwrap()])
            );
            assert_eq!(
                lookup("::1", 8443, Family::V6),
                Ok(vec!["[::1]:8443".parse().unwrap()])
            );
            assert!(cached("127.0.0.1", 1, LONG).is_ok());
            assert!(cached("127.0.0.1", 1, LONG).is_ok());
            let named = |u: &'static str| named(&Uri::from_static(u));
            assert_eq!(
                named("https://A.example/x"),
                Some(("a.example".into(), 443))
            );
            assert_eq!(
                named("http://a.example:81/"),
                Some(("a.example".into(), 81))
            );
            for plain in [
                "http://127.0.0.1:1/",
                "https://[::1]/",
                "http://localhost:1/",
            ] {
                assert_eq!(named(plain), None);
            }
        }
    }
}
