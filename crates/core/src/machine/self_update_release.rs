//! Updates nikothine from signed releases. Nothing in a release is trusted
//! before its signature is checked, and no build tools are needed.
use std::io::Read;

use url::Url;

use super::super::{
    HELPER_IDS, helper_installed, install_file, mac_arches, other_app, regular_file,
};
use super::manifest::{self, Asset, Manifest};
use super::*;

const KEYS: &str = env!("NIKOTHINE_RELEASE_KEYS");
const DOWNLOAD_LIMIT: Duration = Duration::from_secs(30 * 60);
const MOST_REDIRECTS: usize = 5;
/// Where GitHub sends downloads of release files.
const GITHUB_ASSETS: &[&str] = &[
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
    "github-releases.githubusercontent.com",
];

/// The newest release, as its signed manifest describes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Release {
    pub version: String,
    pub date: String,
    pub notes_url: String,
    /// Bytes to download for this update.
    pub size: u64,
    /// Where the command-line tool will be added, when there is none yet.
    pub adds_cli: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Platform {
    /// `aarch64` or `x86_64`.
    Mac(&'static str),
    Linux(&'static str),
}

impl Platform {
    pub(super) fn here() -> Result<Self, String> {
        Self::of(env::consts::OS, env::consts::ARCH, translated())
    }

    /// `translated` is an Intel build running under Rosetta, which moves to the native one.
    pub(super) fn of(os: &str, arch: &str, translated: bool) -> Result<Self, String> {
        match (os, arch) {
            ("macos", "aarch64") => Ok(Platform::Mac("aarch64")),
            ("macos", "x86_64") if translated => Ok(Platform::Mac("aarch64")),
            ("macos", "x86_64") => Ok(Platform::Mac("x86_64")),
            ("linux", "aarch64") => Ok(Platform::Linux("aarch64")),
            ("linux", "x86_64") => Ok(Platform::Linux("x86_64")),
            (os, arch) => Err(format!(
                "There are no nikothine releases for {os} on {arch}. Build from source instead: {SITE}/docs/updates"
            )),
        }
    }

    fn is_mac(self) -> bool {
        matches!(self, Platform::Mac(_))
    }

    pub(super) fn cli_asset(self) -> &'static str {
        match self {
            Platform::Mac("x86_64") => "nikothine-cli-macos-x64.tar.gz",
            Platform::Mac(_) => "nikothine-cli-macos-arm64.tar.gz",
            Platform::Linux(arch) => linux_asset(arch),
        }
    }

    pub(super) fn app_asset(self) -> Option<&'static str> {
        match self {
            Platform::Mac(arch) => Some(app_asset(arch)),
            Platform::Linux(_) => None,
        }
    }
}

fn app_asset(arch: &str) -> &'static str {
    if arch == "x86_64" {
        "nikothine-macos-x64.app.tar.gz"
    } else {
        "nikothine-macos-arm64.app.tar.gz"
    }
}

/// Whether this Intel build runs under Rosetta on Apple silicon.
fn translated() -> bool {
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        let mut value: libc::c_int = 0;
        let mut size = size_of::<libc::c_int>();
        // SAFETY: the name is terminated and `value` has room for `size` bytes.
        let status = unsafe {
            libc::sysctlbyname(
                c"sysctl.proc_translated".as_ptr(),
                (&raw mut value).cast(),
                &raw mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        status == 0 && value == 1
    }
    #[cfg(not(all(target_os = "macos", target_arch = "x86_64")))]
    false
}

fn linux_asset(arch: &str) -> &'static str {
    if arch.ends_with("aarch64") {
        "nikothine-cli-linux-arm64.tar.gz"
    } else {
        "nikothine-cli-linux-x64.tar.gz"
    }
}

pub(super) struct Channel {
    pub base: Url,
    pub keys: Vec<Vec<u8>>,
    pub platform: Platform,
    /// Tests serve releases over plain HTTP on this machine.
    pub loopback: bool,
}

/// `https://host/owner/repo` from any address Git accepts for it.
pub(super) fn web_address(repository: &str) -> Option<String> {
    let clean = clean_source_url(repository)?;
    let (host, path) = if let Some(rest) = clean.strip_prefix("https://") {
        rest.split_once('/')?
    } else if let Some(rest) = clean.strip_prefix("ssh://") {
        let (authority, path) = rest.split_once('/')?;
        let host = authority.rsplit('@').next()?;
        (host.split(':').next()?, path)
    } else if clean.starts_with('/') || clean.starts_with("file:") {
        return None;
    } else {
        let (left, path) = clean.split_once(':')?;
        (left.rsplit('@').next()?, path)
    };
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let plain = !path.is_empty()
        && path.split('/').all(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        });
    plain.then(|| format!("https://{host}/{path}"))
}

impl Channel {
    pub(super) fn new(repository: &str) -> Result<Self, String> {
        let address = web_address(repository).ok_or_else(|| {
            format!(
                "Releases need an https repository address. Check \"repository\" in ~/{CONFIG}."
            )
        })?;
        let keys = manifest::public_keys(KEYS)?;
        if keys.is_empty() {
            return Err("This build trusts no release key, so it cannot verify releases.".into());
        }
        Ok(Channel {
            base: Url::parse(&address).map_err(|_| "The repository address is not valid.")?,
            keys,
            platform: Platform::here()?,
            loopback: false,
        })
    }

    fn repository(&self) -> String {
        self.base.as_str().trim_end_matches('/').to_owned()
    }

    /// Where to get a new version by hand.
    pub(super) fn site(&self) -> String {
        let repository = self.repository();
        if repository.eq_ignore_ascii_case(PROJECT) {
            return SITE.to_owned();
        }
        pages_address(&repository).unwrap_or(repository)
    }

    fn latest(&self, name: &str) -> String {
        format!("{}/releases/latest/download/{name}", self.repository())
    }

    fn pinned(&self, version: &str, name: &str) -> String {
        format!("{}/releases/download/v{version}/{name}", self.repository())
    }

    /// Whether a download may go to `url`, at the start or after a redirect.
    pub(super) fn allows(&self, url: &Url) -> bool {
        if !url.username().is_empty() || url.password().is_some() {
            return false;
        }
        let Some(host) = url.host_str() else {
            return false;
        };
        let same = url.host_str() == self.base.host_str();
        if self.loopback {
            return url.scheme() == "http" && same && url.port() == self.base.port();
        }
        url.scheme() == "https"
            && url.port() == self.base.port()
            && (same
                || (self.base.host_str() == Some("github.com") && GITHUB_ASSETS.contains(&host)))
    }

    fn agent(&self) -> ureq::Agent {
        let mut config = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .max_redirects(0)
            .https_only(!self.loopback)
            .timeout_resolve(Some(Duration::from_secs(10)))
            .timeout_connect(Some(Duration::from_secs(15)))
            .timeout_recv_response(Some(Duration::from_secs(30)))
            .timeout_per_read(Some(Duration::from_secs(60)))
            .user_agent(concat!("nikothine/", env!("CARGO_PKG_VERSION")));
        if self.loopback {
            config = config.proxy(None);
        }
        crate::gateway::http_agent(config.build())
    }

    /// The body at `address`, or `None` when it does not exist.
    fn get(
        &self,
        address: &str,
        limit: u64,
        wait: Duration,
        stop: Option<&AtomicBool>,
    ) -> Result<Option<Vec<u8>>, String> {
        let mut pauses = [400, 1500].into_iter();
        loop {
            match self.once(address, limit, wait, stop) {
                Ok(body) => return Ok(body),
                Err(Failure::Final(why)) => return Err(why),
                Err(Failure::Passing(why)) => match pauses.next() {
                    Some(pause) if !self.loopback => {
                        std::thread::sleep(Duration::from_millis(pause));
                    }
                    _ => {
                        return Err(format!(
                            "Could not download from {}. Check your connection and try again. ({why})",
                            self.base.host_str().unwrap_or("the release server")
                        ));
                    }
                },
            }
        }
    }

    fn once(
        &self,
        address: &str,
        limit: u64,
        wait: Duration,
        stop: Option<&AtomicBool>,
    ) -> Result<Option<Vec<u8>>, Failure> {
        let fail = |why: &str| Failure::Final(why.to_owned());
        let agent = self.agent();
        let mut url =
            Url::parse(address).map_err(|_| fail("The download address is not valid."))?;
        let mut hops = 0;
        let response = loop {
            if !self.allows(&url) {
                return Err(Failure::Final(format!(
                    "The download was sent to {}, which nikothine does not trust.",
                    url.host_str().unwrap_or("an unknown host")
                )));
            }
            let response = agent
                .get(url.as_str())
                .config()
                .timeout_global(Some(wait))
                .build()
                .call()
                .map_err(|e| Failure::Passing(e.to_string()))?;
            match response.status().as_u16() {
                200 => break response,
                301 | 302 | 303 | 307 | 308 => {
                    hops += 1;
                    if hops > MOST_REDIRECTS {
                        return Err(fail("The download was redirected too often."));
                    }
                    url = response
                        .headers()
                        .get("location")
                        .and_then(|l| l.to_str().ok())
                        .and_then(|l| url.join(l).ok())
                        .ok_or_else(|| fail("The download was redirected nowhere."))?;
                }
                404 | 410 => return Ok(None),
                status @ (429 | 500..=599) => {
                    return Err(Failure::Passing(format!("HTTP {status}")));
                }
                status => {
                    return Err(Failure::Final(format!(
                        "The release server refused the download (HTTP {status})."
                    )));
                }
            }
        };
        let too_large = || fail("The download is larger than expected. Nothing was installed.");
        let body = response.into_body();
        if body.content_length().is_some_and(|n| n > limit) {
            return Err(too_large());
        }
        let mut reader = body.into_reader();
        let mut bytes = Vec::new();
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            if stop.is_some_and(|s| s.load(Ordering::Relaxed)) {
                return Err(fail("The update was stopped."));
            }
            let n = match reader.read(&mut chunk) {
                Ok(0) => return Ok(Some(bytes)),
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(Failure::Passing(e.to_string())),
            };
            if (bytes.len() + n) as u64 > limit {
                return Err(too_large());
            }
            bytes.extend_from_slice(&chunk[..n]);
        }
    }

    /// The signed manifest of the newest release, or of `version`.
    pub(super) fn manifest(&self, version: Option<&str>) -> Result<Manifest, String> {
        let at = |name: &str| match version {
            Some(v) => self.pinned(v, name),
            None => self.latest(name),
        };
        let body = self
            .get(
                &at(manifest::MANIFEST),
                manifest::MANIFEST_LIMIT,
                CHECK_LIMIT,
                None,
            )?
            .ok_or_else(|| match version {
                Some(v) => format!("Release {v} was not found at {}.", self.repository()),
                None => format!("No release was found at {}.", self.repository()),
            })?;
        let signature = self
            .get(
                &at(manifest::SIGNATURE),
                manifest::SIGNATURE_LIMIT,
                CHECK_LIMIT,
                None,
            )?
            .unwrap_or_default();
        let found = manifest::verify(&body, &signature, &self.keys)?;
        if version.is_some_and(|v| v != found.version) {
            return Err("The server sent a different release than asked for.".into());
        }
        Ok(found)
    }

    fn asset<'a>(release: &'a Manifest, name: &str) -> Result<&'a Asset, String> {
        release
            .asset(name)
            .ok_or_else(|| format!("Release {} has no {name}.", release.version))
    }

    fn download(
        &self,
        release: &Manifest,
        name: &str,
        stop: Option<&AtomicBool>,
        log: &mut Log,
    ) -> Result<Vec<u8>, String> {
        let asset = Self::asset(release, name)?;
        log.line(&format!("Downloading {name} ({} bytes)", asset.size));
        let bytes = self
            .get(
                &self.pinned(&release.version, name),
                asset.size,
                DOWNLOAD_LIMIT,
                stop,
            )
            .map_err(|e| {
                if e.contains("larger than expected") {
                    mismatch(name)
                } else {
                    e
                }
            })?
            .ok_or_else(|| format!("{name} of release {} is missing.", release.version))?;
        if bytes.len() as u64 != asset.size || crate::hash::sha256_hex(&bytes) != asset.sha256 {
            return Err(mismatch(name));
        }
        log.line(&format!("Verified sha256 {}", asset.sha256));
        Ok(bytes)
    }
}

enum Failure {
    Passing(String),
    Final(String),
}

fn mismatch(name: &str) -> String {
    format!("{name} does not match the signed release. Nothing was installed.")
}

/// A private folder for one download, removed afterwards.
struct Staging(PathBuf);

impl Staging {
    fn new(home: &Path) -> Result<Self, String> {
        let dir = cache(home).join("download");
        if fs::symlink_metadata(&dir).is_ok() {
            fs::remove_dir_all(&dir).map_err(|_| format!("Could not clear {}.", dir.display()))?;
        }
        private_dir(&dir)?;
        Ok(Staging(dir))
    }

    fn unpack(&self, into: &str, bytes: &[u8], root: &str) -> Result<PathBuf, String> {
        let dir = self.0.join(into);
        private_dir(&dir)?;
        archive::unpack(bytes, &dir, root, root == "nikothine")?;
        Ok(dir.join(root))
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn number(build: &Build) -> Option<[u64; 3]> {
    build.version.as_deref().and_then(release)
}

fn plain(version: &str) -> &str {
    version.split('+').next().unwrap_or(version)
}

/// The embedded version of a downloaded executable, which must be the release's.
fn carried(exe: &Path, release: &Manifest, label: &str) -> Result<String, String> {
    embedded_version(exe)
        .filter(|v| {
            plain(v) == release.version && version_commit(v) == Some(short(&release.commit))
        })
        .ok_or_else(|| {
            format!(
                "The downloaded {label} is not version {}. Nothing was installed.",
                release.version
            )
        })
}

fn helper_bytes(exe: &Path, id: &str) -> Result<Vec<u8>, String> {
    let arch = id.trim_start_matches("linux-");
    fs::read(exe)
        .ok()
        .filter(|b| helpers::linux_executable(b, arch))
        .ok_or_else(|| format!("The download holds no Linux {arch} executable."))
}

/// What an update to one release replaces.
struct Plan {
    app: bool,
    cli: bool,
    helpers: Vec<&'static str>,
}

impl Plan {
    fn assets(&self, platform: Platform) -> Vec<&'static str> {
        let mut names = Vec::new();
        if self.app {
            names.extend(platform.app_asset());
        }
        if self.cli {
            names.push(platform.cli_asset());
        }
        names.extend(self.helpers.iter().map(|id| linux_asset(id)));
        names
    }
}

fn behind(piece: &Piece, next: [u64; 3]) -> bool {
    piece
        .build
        .as_ref()
        .and_then(number)
        .is_none_or(|have| have < next)
}

/// The command-line tool that a release update replaces on Linux: the running one.
fn linux_cli(env: &LocalEnv) -> Result<PathBuf, String> {
    let exe = env
        .running_exe
        .as_ref()
        .and_then(|exe| fs::canonicalize(exe).ok())
        .filter(|exe| regular_file(exe))
        .ok_or_else(|| {
            format!(
                "Could not find the running nikothine. Install the new version with install.sh: curl -fsSL {} | sh",
                installer()
            )
        })?;
    if exe.file_name().is_none_or(|n| n != "nikothine") {
        return Err(format!(
            "{} is not named nikothine, so it cannot update itself. Rename it or install again with install.sh.",
            exe.display()
        ));
    }
    Ok(exe)
}

fn installation_for(env: &LocalEnv, platform: Platform) -> Result<Installation, String> {
    match platform {
        Platform::Mac(_) => installation_with(env, ".local/bin/nikothine"),
        Platform::Linux(_) => {
            let cli = linux_cli(env)?;
            let hash = file_hash(&cli)?;
            Ok(Installation {
                app: Piece {
                    label: "The installed app",
                    path: PathBuf::new(),
                    hash: None,
                    build: None,
                },
                cli: Piece {
                    label: "The installed command-line tool",
                    build: Some(Build::read(&cli, embedded_version(&cli))),
                    path: cli,
                    hash,
                },
                helpers: Vec::new(),
            })
        }
    }
}

pub(super) fn current(env: &LocalEnv) -> Result<Current, String> {
    let installed = installation_for(env, Platform::here()?)?;
    let running = Build::running();
    let shown = shown_build(&installed, &running);
    Ok(Current {
        version: shown.version.clone(),
        dirty: shown.dirty,
        log: text(&log_path(&env.home)),
        channel: Some(Kind::Release),
    })
}

/// On a Mac only the command-line tool in the usual folders is managed. Running
/// another copy must not update or roll back a different one.
pub(super) fn own_cli(env: &LocalEnv) -> Result<(), String> {
    let Some(running) = &env.running_exe else {
        return Ok(());
    };
    if env.running_app.is_some() {
        return Ok(());
    }
    let managed = cli_installed_path(env);
    if managed.as_ref().is_some_and(|cli| same_path(cli, running)) {
        return Ok(());
    }
    let dir = running.parent().unwrap_or(running).display();
    Err(format!(
        "{} is outside ~/.local/bin and ~/.cargo/bin, so it cannot update or roll back itself. Nothing was changed. \
         To update it, run the installer again with the same folder: \
         curl -fsSL {} | NIKOTHINE_BIN_DIR=\"{dir}\" sh -s -- --cli-only",
        running.display(),
        installer()
    ))
}

/// Refuses places where a replacement would fail or land somewhere else.
fn placed(env: &LocalEnv, installed: &Installation, channel: &Channel) -> Result<(), String> {
    let platform = channel.platform;
    if platform.is_mac() {
        own_cli(env)?;
    }
    if platform.is_mac()
        && let Some(running) = &env.running_app
        && !same_path(running, &installed.app.path)
    {
        return Err(
            "Move nikothine to the Applications folder and open it from there to update it.".into(),
        );
    }
    writable(installed).map_err(|e| match platform {
        Platform::Mac(_) => format!("{e} Download the new version from {} instead.",
            channel.site()
        ),
        Platform::Linux(_) => format!(
            "{e} Update nikothine as the user who installed it, or reinstall it with: curl -fsSL {} | sh",
            installer()
        ),
    })
}

impl Updater {
    pub(super) fn for_release(env: LocalEnv, repository: &str) -> Result<Self, String> {
        let channel = Channel::new(repository)?;
        Ok(Updater {
            env,
            repository: channel.repository(),
            branch: "release".into(),
            bins: Vec::new(),
            running: Build::running(),
            tools: None,
            isolated: false,
            channel: Some(channel),
        })
    }

    fn compare_release(
        &self,
        channel: &Channel,
        installed: &Installation,
        found: &Manifest,
    ) -> Result<(Check, Plan), String> {
        let next = manifest::semver(&found.version).ok_or("The release has no valid version.")?;
        let shown = shown_build(installed, &self.running);
        let pieces = compared(installed, &self.running);
        let mut check = Check {
            state: State::UpToDate,
            current: shown.version.clone(),
            dirty: shown.dirty,
            latest: found.commit.clone(),
            repository: self.repository.clone(),
            branch: String::new(),
            guards: Vec::new(),
            skipped: false,
            helpers: Vec::new(),
            release: None,
        };
        let mut plan = Plan {
            app: false,
            cli: false,
            helpers: Vec::new(),
        };
        if pieces
            .iter()
            .any(|(_, b)| number(b).is_some_and(|n| n > next))
        {
            check.state = State::Ahead;
        } else {
            for (label, build) in &pieces {
                match number(build) {
                    Some(have) if have == next => continue,
                    Some(_) if build.dirty => check
                        .guards
                        .push(format!("{label} was built with uncommitted changes.")),
                    Some(_) => {}
                    None => check
                        .guards
                        .push(format!("{label} does not say which version it is.")),
                }
                check.state = State::Available;
            }
            if check.state == State::Available {
                check.skipped = skipped(&self.env.home, &found.commit);
                // Someone who installed only the command-line tool keeps it that way.
                plan.app = channel.platform.is_mac()
                    && (installed.app.hash.is_some() || installed.cli.hash.is_none())
                    && behind(&installed.app, next);
                plan.cli = behind(&installed.cli, next);
            }
            plan.helpers = installed
                .helpers
                .iter()
                .filter(|h| number(&h.build).is_none_or(|have| have < next))
                .map(|h| h.id)
                .collect();
            check.helpers = plan.helpers.iter().map(|id| (*id).to_owned()).collect();
        }
        let mut size = 0;
        for name in plan.assets(channel.platform) {
            size += Channel::asset(found, name)?.size;
        }
        check.release = Some(Release {
            version: found.version.clone(),
            date: found.date.clone(),
            notes_url: found.notes_url.clone(),
            size,
            adds_cli: (plan.cli && installed.cli.hash.is_none()).then(|| text(&installed.cli.path)),
        });
        Ok((check, plan))
    }

    pub(super) fn check_release(&self, channel: &Channel) -> Result<Check, String> {
        // Otherwise the answer would describe another copy.
        if channel.platform.is_mac() {
            own_cli(&self.env)?;
        }
        let installed = installation_for(&self.env, channel.platform)?;
        let found = channel.manifest(None)?;
        Ok(self.compare_release(channel, &installed, &found)?.0)
    }

    pub(super) fn install_release(
        &self,
        channel: &Channel,
        commit: &str,
        force: bool,
        stop: Option<&AtomicBool>,
        stage: &dyn Fn(Stage),
        log: &mut Log,
    ) -> Result<Installed, String> {
        let enter = |log: &mut Log, next: Stage| -> Result<(), String> {
            if stop.is_some_and(|s| s.load(Ordering::Relaxed)) {
                return Err("The update was stopped.".into());
            }
            log.line(&format!("\n== {} ==", next.label()));
            stage(next);
            Ok(())
        };
        enter(log, Stage::Download)?;
        let before = installation_for(&self.env, channel.platform)?;
        let found = channel.manifest(None)?;
        if found.commit != commit {
            return Err(format!(
                "Release {} came out since you checked. Check for updates again.",
                found.version
            ));
        }
        log.line(&format!("Release {} of {}", found.version, found.date));
        let (check, plan) = self.compare_release(channel, &before, &found)?;
        let version = &found.version;
        match check.state {
            State::UpToDate if plan.helpers.is_empty() => {
                return Err("nikothine is already up to date.".into());
            }
            State::Ahead => {
                return Err(format!(
                    "The installed version is newer than {version}. nikothine never downgrades."
                ));
            }
            State::Available if !force && check.skipped => {
                return Err(format!(
                    "You rolled back from {version}. Confirm that you want to install it again."
                ));
            }
            State::Available if !force && !check.guards.is_empty() => {
                return Err(format!(
                    "{} Confirm that you want to replace it.",
                    check.guards.join(" ")
                ));
            }
            State::Available | State::UpToDate => {}
        }
        placed(&self.env, &before, channel)?;

        let staging = Staging::new(&self.env.home)?;
        let fetch = |name: &str, log: &mut Log| channel.download(&found, name, stop, log);
        let app = channel
            .platform
            .app_asset()
            .filter(|_| plan.app)
            .map(|name| fetch(name, log))
            .transpose()?;
        let cli = plan
            .cli
            .then(|| fetch(channel.platform.cli_asset(), log))
            .transpose()?;
        let mut helpers = Vec::new();
        for id in &plan.helpers {
            helpers.push((*id, fetch(linux_asset(id), log)?));
        }

        enter(log, Stage::VerifyDownload)?;
        let mut starts = |exe: &Path, label: &str| -> Result<String, String> {
            let built = carried(exe, &found, label)?;
            if !machine_handshake(exe) {
                return Err(format!("The downloaded {label} did not start correctly."));
            }
            log.line(&format!("{label} {built}"));
            Ok(built)
        };
        let app = match app {
            Some(bytes) => {
                let app = staging.unpack("app", &bytes, "nikothine.app")?;
                if !app_ready(&app) {
                    return Err("The download holds no nikothine app.".into());
                }
                let built = starts(&executable(&app), "app")?;
                Some((app, built))
            }
            None => None,
        };
        let cli = match cli {
            Some(bytes) => {
                let cli = staging.unpack("cli", &bytes, "nikothine")?;
                let built = starts(&cli, "command-line tool")?;
                if cli_version(&cli).as_deref() != Some(built.as_str()) {
                    return Err(
                        "The downloaded command-line tool reports a different version.".into(),
                    );
                }
                Some((cli, built))
            }
            None => None,
        };
        let mut parts = Vec::new();
        for (id, bytes) in helpers {
            let exe = staging.unpack(&format!("helpers/{id}"), &bytes, "nikothine")?;
            let hash = crate::hash::sha256_hex(&helper_bytes(&exe, id)?);
            let built = carried(&exe, &found, &format!("{id} helper"))?;
            log.line(&format!("{id} {built}"));
            let old = before.helpers.iter().find(|h| h.id == id);
            parts.push(Part {
                id: id.into(),
                path: text(&helper_installed(&self.env, id)),
                installed: old.map(|h| h.hash.clone()),
                version: old.and_then(|h| h.build.version.clone()),
                available: Some(hash),
                built: build_epoch(&built),
                available_version: Some(built),
            });
        }

        enter(log, Stage::Install)?;
        if installation_for(&self.env, channel.platform)? != before {
            return Err("The installation changed during the download. Check again.".into());
        }
        let was = |piece: &Piece| piece.build.as_ref().and_then(|b| b.version.clone());
        let mut local = Local {
            path: text(&before.app.path),
            installed: before.app.hash.clone(),
            version: was(&before.app),
            available: before.app.hash.clone(),
            available_version: None,
            built: None,
            cli: None,
            helpers: parts,
            restart: false,
        };
        if let Some((app, built)) = &app {
            local.available = app_hash(app)?;
            local.built = build_epoch(built);
            local.available_version = Some(built.clone());
        }
        if let Some((cli, built)) = &cli {
            local.cli = Some(Part {
                id: "cli".into(),
                path: text(&before.cli.path),
                installed: before.cli.hash.clone(),
                version: was(&before.cli),
                available: file_hash(cli)?,
                available_version: Some(built.clone()),
                built: None,
            });
        }
        let env = LocalEnv {
            home: self.env.home.clone(),
            system_apps: self.env.system_apps.clone(),
            build_root: PathBuf::new(),
            running_app: self.env.running_app.clone(),
            running_exe: None,
            override_app: app.as_ref().map(|(p, _)| p.clone()),
            override_cli: cli.as_ref().map(|(p, _)| p.clone()),
            override_helpers: Some(staging.0.join("helpers")),
            released: true,
        };
        apply_local_in(
            &env,
            &local,
            self.tools.as_deref(),
            cli.as_ref().map(|(p, _)| p.as_path()),
        )?;
        let after = installation_for(&self.env, channel.platform)?;
        let app_updated = local.installed != local.available;
        let cli_updated = local.cli.as_ref().is_some_and(super::super::part_outdated);
        let now = |part: &Part, installed: Option<String>| Part {
            id: part.id.clone(),
            path: part.path.clone(),
            installed,
            version: None,
            available: None,
            available_version: None,
            built: None,
        };
        let mut done_helpers = Vec::new();
        for part in &local.helpers {
            done_helpers.push(now(part, file_hash(Path::new(&part.path))?));
        }
        let done = Local {
            path: local.path.clone(),
            installed: after.app.hash.clone(),
            version: None,
            available: None,
            available_version: None,
            built: None,
            cli: local.cli.as_ref().map(|p| now(p, after.cli.hash.clone())),
            helpers: done_helpers,
            restart: false,
        };
        if channel.platform.is_mac() {
            verify_local_updates(&env, &local, &done, app_updated)?;
        } else if let Some(part) = &local.cli {
            super::super::verify_part_update(part, done.cli.as_ref(), &after.cli.path)?;
        }
        log.line(&format!("\n== {} ==", Stage::Done.label()));
        stage(Stage::Done);
        Ok(Installed {
            commit: commit.to_owned(),
            version: app
                .or(cli)
                .map(|(_, built)| built)
                .or(check.current)
                .unwrap_or_default(),
            restart: app_updated
                && self
                    .env
                    .running_app
                    .as_ref()
                    .is_some_and(|r| same_path(r, &before.app.path)),
            app: text(&before.app.path),
            cli: text(&before.cli.path),
            app_updated,
            cli_updated,
            helpers_updated: local.helpers.iter().map(|p| p.path.clone()).collect(),
            helpers_skipped: None,
            log: text(&log_path(&self.env.home)),
        })
    }

    /// Fetches the Linux helper `id` of the installed release and keeps it on this Mac.
    pub(super) fn fetch_helper(&self, channel: &Channel, id: &str) -> Result<PathBuf, String> {
        let id = HELPER_IDS
            .into_iter()
            .find(|known| *known == id)
            .ok_or("Unknown Linux helper.")?;
        let version = self
            .running
            .version
            .as_deref()
            .map(plain)
            .filter(|v| manifest::semver(v).is_some())
            .ok_or("This build has no version to fetch a helper for.")?;
        let _lock = Lock::take(&self.env.home)?;
        let live = helper_installed(&self.env, id);
        if regular_file(&live) {
            return Ok(live);
        }
        let found = channel.manifest(Some(version))?;
        let staging = Staging::new(&self.env.home)?;
        let bytes = channel.download(&found, linux_asset(id), None, &mut Log(None))?;
        let exe = staging.unpack(id, &bytes, "nikothine")?;
        let bytes = helper_bytes(&exe, id)?;
        carried(&exe, &found, &format!("{id} helper"))?;
        let hash = crate::hash::sha256_hex(&bytes);
        let backup = live.with_file_name(".nikothine-backups").join("previous");
        install_file(
            &live,
            &backup,
            &bytes,
            &hash,
            false,
            &format!("{id} helper"),
        )?;
        Ok(live)
    }
}

pub(in super::super) fn fetch_helper(id: &str) -> Result<PathBuf, String> {
    let updater = Updater::current()?;
    let channel = updater
        .channel
        .as_ref()
        .filter(|c| c.platform.is_mac())
        .ok_or("Linux helpers are kept on a Mac.")?;
    updater.fetch_helper(channel, id)
}

impl Updater {
    /// Fetches the app for Macs with the other processor, from the release of the
    /// build stamp `wanted`, and keeps it in the cache. It is never run here.
    pub(super) fn fetch_mac_app(
        &self,
        channel: &Channel,
        arch: &str,
        wanted: &str,
    ) -> Result<PathBuf, String> {
        let version = plain(wanted);
        let (Some(commit), Some(_)) = (version_commit(wanted), manifest::semver(version)) else {
            return Err("This build has no version to fetch an app for.".into());
        };
        let _lock = Lock::take(&self.env.home)?;
        let live = other_app(&self.env.home, arch);
        let same = |app: &Path| {
            embedded_version(&executable(app))
                .is_some_and(|v| plain(&v) == version && version_commit(&v) == Some(commit))
        };
        if app_ready(&live) && same(&live) {
            return Ok(live);
        }
        let found = channel.manifest(Some(version))?;
        if short(&found.commit) != commit {
            return Err(format!("This build is not the one published as {version}."));
        }
        let staging = Staging::new(&self.env.home)?;
        let bytes = channel.download(&found, app_asset(arch), None, &mut Log(None))?;
        let app = staging.unpack("app", &bytes, "nikothine.app")?;
        if !app_ready(&app) || !mac_arches(&executable(&app)).contains(&arch) {
            return Err(format!("The download holds no nikothine app for {arch}."));
        }
        carried(&executable(&app), &found, "app")?;
        let dir = live.parent().ok_or("Missing cache folder.")?;
        if fs::symlink_metadata(dir).is_ok() {
            fs::remove_dir_all(dir).map_err(|_| format!("Could not clear {}.", dir.display()))?;
        }
        private_dir(dir)?;
        fs::rename(&app, &live)
            .map_err(|_| format!("Could not keep the download in {}.", dir.display()))?;
        Ok(live)
    }
}

pub(in super::super) fn fetch_mac_app(arch: &str, wanted: &str) -> Result<PathBuf, String> {
    let updater = Updater::current()?;
    let channel = updater
        .channel
        .as_ref()
        .filter(|c| c.platform.is_mac())
        .ok_or("Apps for other Macs are fetched on a Mac.")?;
    updater.fetch_mac_app(channel, arch, wanted)
}
