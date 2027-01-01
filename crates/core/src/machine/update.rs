//! Copy this Mac's nikothine build to another machine over SSH.
//! The webview never supplies a remote command. Only the destination is named.
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

#[path = "self_update.rs"]
pub mod self_update;

const SCRIPT: &str = include_str!("manage.sh");

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum Deployment {
    Install,
    Rollback,
    Uninstall,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Updated {
    pub host: String,
    pub port: Option<u16>,
    pub os: String,
    pub arch: String,
    pub path: String,
    pub installed: Option<String>,
    pub version: Option<String>,
    pub available: Option<String>,
    pub backup: Option<String>,
    pub other_copy: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Part {
    pub id: String,
    pub path: String,
    pub installed: Option<String>,
    pub version: Option<String>,
    pub available: Option<String>,
    pub available_version: Option<String>,
    pub built: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Local {
    pub path: String,
    pub installed: Option<String>,
    pub version: Option<String>,
    pub available: Option<String>,
    pub available_version: Option<String>,
    pub built: Option<u64>,
    pub cli: Option<Part>,
    pub helpers: Vec<Part>,
    pub restart: bool,
}

impl Local {
    pub fn outdated(&self) -> bool {
        let part = |part: &Part| part.available.is_some() && part.installed != part.available;
        (self.available.is_some() && self.installed != self.available)
            || self.cli.as_ref().is_some_and(part)
            || self.helpers.iter().any(part)
    }
}

pub fn valid_destination(host: &str, port: Option<u16>) -> Result<(), String> {
    let name = |s: &str| {
        s.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    };
    let (user, machine) = match host.split_once('@') {
        Some((user, machine)) => (Some(user), machine),
        None => (None, host),
    };
    if host.len() > 320
        || user.is_some_and(|s| !name(s))
        || !(name(machine) || machine.parse::<std::net::Ipv6Addr>().is_ok())
        || port == Some(0)
    {
        return Err("Enter an SSH alias, host or user@host and a valid port.".into());
    }
    Ok(())
}

pub fn ssh_command(host: &str, port: Option<u16>, remote: &str) -> Result<Command, String> {
    valid_destination(host, port)?;
    let mut ssh = Command::new("/usr/bin/ssh");
    ssh.args([
        "-T",
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oUpdateHostKeys=no",
        "-oForwardAgent=no",
        "-oForwardX11=no",
        "-oClearAllForwardings=yes",
        "-oPermitLocalCommand=no",
        "-oControlMaster=no",
        "-oControlPath=none",
        "-oConnectTimeout=8",
        "-oConnectionAttempts=1",
        "-oServerAliveInterval=15",
        "-oServerAliveCountMax=2",
    ]);
    if let Some(port) = port {
        ssh.arg("-p").arg(port.to_string());
    }
    ssh.arg("--").arg(host).arg(remote);
    Ok(ssh)
}

pub fn update(host: &str, port: Option<u16>) -> Result<Updated, String> {
    let mut report = inspect(host, port)?;
    if report.available.is_none()
        && report.os == "Linux"
        && let Some(id) = helper_id(&report.arch)
        && self_update::channel() == self_update::Channel::Release
    {
        self_update::fetch_helper(id)
            .map_err(|e| format!("Could not download the {id} helper. {e} {}", elsewhere()))?;
        report = inspect(host, port)?;
    }
    deploy(report, Deployment::Install)
}

fn elsewhere() -> String {
    format!(
        "You can also run `curl -fsSL {} | sh` on that machine.",
        self_update::installer()
    )
}

fn helper_id(arch: &str) -> Option<&'static str> {
    match arch {
        "aarch64" | "arm64" => Some("linux-aarch64"),
        "x86_64" | "amd64" => Some("linux-x86_64"),
        _ => None,
    }
}

fn mac_arch(arch: &str) -> Option<&'static str> {
    match arch {
        "arm64" | "aarch64" => Some("aarch64"),
        "x86_64" => Some("x86_64"),
        _ => None,
    }
}

fn mac_name(arch: &str) -> &'static str {
    if arch == "x86_64" {
        "Intel"
    } else {
        "Apple silicon"
    }
}

/// The processors that a Mach-O executable, thin or universal, was built for.
fn mac_arches(exe: &Path) -> Vec<&'static str> {
    use std::io::Read;
    let mut head = Vec::new();
    if let Ok(file) = fs::File::open(exe) {
        let _ = file.take(8 + 32 * 8).read_to_end(&mut head);
    }
    let word = |at: usize| -> Option<[u8; 4]> { head.get(at..at + 4)?.try_into().ok() };
    let name = |cpu: u32| match cpu {
        0x0100_000c => Some("aarch64"),
        0x0100_0007 => Some("x86_64"),
        _ => None,
    };
    match word(0).map(u32::from_be_bytes) {
        Some(0xcffa_edfe) => word(4)
            .and_then(|w| name(u32::from_le_bytes(w)))
            .into_iter()
            .collect(),
        Some(magic @ (0xcafe_babe | 0xcafe_babf)) => {
            let size = if magic == 0xcafe_babe { 20 } else { 32 };
            let count = word(4).map_or(0, u32::from_be_bytes).min(8) as usize;
            (0..count)
                .filter_map(|i| name(u32::from_be_bytes(word(8 + i * size)?)))
                .collect()
        }
        _ => Vec::new(),
    }
}

/// Whether the app at `app` was built for Macs with `arch`. A file that is no
/// Mach-O executable counts as one for this machine.
fn app_fits(app: &Path, arch: &str) -> bool {
    let arches = mac_arches(&executable(app));
    if arches.is_empty() {
        arch == env::consts::ARCH
    } else {
        arches.contains(&arch)
    }
}

/// Where the downloaded app for Macs with the other processor is kept.
fn other_app(home: &Path, arch: &str) -> PathBuf {
    self_update::cache(home)
        .join("other-macs")
        .join(arch)
        .join("nikothine.app")
}

/// Stands in `available` for an app that is downloaded once the update is confirmed.
const PENDING: &str = "release:";

#[derive(Debug, PartialEq)]
enum Offer {
    Built(PathBuf),
    /// The app of the same release as this build stamp, for `arch`.
    Pending {
        arch: &'static str,
        version: String,
    },
}

fn same_release(a: &str, b: &str) -> bool {
    let id = |v: &str| v.split_once(".built.").map(|(id, _)| id.to_owned());
    stamp_commit(a).is_some() && id(a) == id(b)
}

/// The app to copy to another Mac with `arch`. `running` is the stamp of this build.
fn mac_offer(env: &LocalEnv, arch: &'static str, running: &str) -> Result<Offer, String> {
    if let Some(app) = &env.override_app
        && app_ready(app)
        && app_fits(app, arch)
    {
        return Ok(Offer::Built(app.clone()));
    }
    let local = latest_app_in(env);
    if let Ok(app) = &local
        && app_fits(app, arch)
    {
        return local.map(Offer::Built);
    }
    let name = mac_name(arch);
    if env.released && (cfg!(target_os = "macos") || cfg!(test)) {
        let version = local
            .ok()
            .and_then(|app| embedded_version(&executable(&app)))
            .unwrap_or_else(|| running.to_owned());
        if stamp_commit(&version).is_none() {
            return Err(format!(
                "This build has no version to fetch the {name} app for. {}",
                elsewhere()
            ));
        }
        let kept = other_app(&env.home, arch);
        if app_ready(&kept)
            && app_fits(&kept, arch)
            && embedded_version(&executable(&kept)).is_some_and(|v| same_release(&v, &version))
        {
            return Ok(Offer::Built(kept));
        }
        return Ok(Offer::Pending { arch, version });
    }
    if has_checkout(env) && !env.build_root.as_os_str().is_empty() {
        let built = [
            format!("{arch}-apple-darwin"),
            "universal-apple-darwin".into(),
        ]
        .into_iter()
        .map(|t| {
            env.build_root
                .join("target")
                .join(t)
                .join("release/bundle/macos/nikothine.app")
        })
        .find(|app| app_ready(app) && app_fits(app, arch) && offered(env, &executable(app), None));
        if let Some(app) = built {
            return Ok(Offer::Built(app));
        }
    }
    if arch == env::consts::ARCH
        && let Err(why) = local
    {
        return Err(why);
    }
    Err(format!(
        "That Mac needs the {name} build, and this Mac has none. {} To copy a build from here, run `rustup target add {arch}-apple-darwin` and `pnpm --dir apps/desktop tauri build --bundles app --target {arch}-apple-darwin` in a clean checkout.",
        elsewhere()
    ))
}

fn offer(os: &str, arch: &str) -> Result<Offer, String> {
    match (os, mac_arch(arch)) {
        ("Darwin", Some(arch)) => mac_offer(&LocalEnv::current()?, arch, super::BUILD_VERSION),
        _ => source(os, arch).map(Offer::Built),
    }
}

fn source(os: &str, arch: &str) -> Result<PathBuf, String> {
    match (os, arch) {
        ("Linux", "aarch64" | "arm64") => linux_helper("linux-aarch64"),
        ("Linux", "x86_64" | "amd64") => linux_helper("linux-x86_64"),
        _ => Err("Unsupported operating system or architecture.".into()),
    }
}

fn script(arguments: &str) -> String {
    format!("exec /bin/sh -c '{SCRIPT}' nikothine {arguments}")
}

fn digest(value: &str) -> Result<Option<String>, String> {
    if value == "missing" {
        Ok(None)
    } else if value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()) {
        Ok(Some(value.into()))
    } else {
        Err("Invalid build fingerprint.".into())
    }
}

/// What to report for an app that is not downloaded yet. Nothing is offered
/// when the other Mac already runs that release.
fn pending(next: &str, installed: Option<&str>, have: Option<&str>) -> Option<String> {
    match (installed, have) {
        (Some(installed), Some(have)) if same_release(have, next) => Some(installed.to_owned()),
        _ => Some(format!("{PENDING}{next}")),
    }
}

pub fn inspect(host: &str, port: Option<u16>) -> Result<Updated, String> {
    let output = ssh_command(host, port, &script("inspect"))?
        .output()
        .map_err(|_| "Could not start OpenSSH.".to_string())?;
    if !output.status.success() {
        return Err(
            "Could not inspect the installation. Check SSH access, platform and file permissions."
                .into(),
        );
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let fields: Vec<_> = text.split_whitespace().collect();
    let [os, arch, current, previous, other, version] = fields[..] else {
        return Err("Unexpected installation report.".into());
    };
    let mac = os == "Darwin";
    let installed = digest(current)?;
    let version = (version != "unknown").then(|| version.to_owned());
    let available = match offer(os, arch) {
        Ok(Offer::Built(p)) => fs::read(if mac { executable(&p) } else { p })
            .ok()
            .map(|b| crate::hash::sha256_hex(&b)),
        Ok(Offer::Pending { version: next, .. }) => {
            pending(&next, installed.as_deref(), version.as_deref())
        }
        Err(_) => None,
    };
    Ok(Updated {
        host: host.into(),
        port,
        os: os.into(),
        arch: arch.into(),
        path: if mac {
            "~/Applications/nikothine.app"
        } else {
            "~/.local/bin/nikothine"
        }
        .into(),
        installed,
        version,
        backup: digest(previous)?,
        available,
        other_copy: other != "no",
    })
}

fn pack_app(path: &Path) -> Result<Vec<u8>, String> {
    if path.file_name().and_then(|name| name.to_str()) != Some("nikothine.app") {
        return Err("The app bundle must be named nikothine.app.".into());
    }
    let packed = Command::new("/usr/bin/tar")
        .env("COPYFILE_DISABLE", "1")
        .current_dir(path.parent().ok_or("Missing app folder.")?)
        .args(["-cf", "-", "nikothine.app"])
        .output()
        .map_err(|_| "Could not pack the app.")?;
    packed
        .status
        .success()
        .then_some(packed.stdout)
        .ok_or("Could not pack the app.".into())
}

/// The bytes to send and the fingerprint that the other machine must end up with.
fn package(report: &Updated) -> Result<(Vec<u8>, String), String> {
    let (path, expected) = match offer(&report.os, &report.arch)? {
        Offer::Built(path) => (path, report.available.clone().unwrap_or_default()),
        Offer::Pending { arch, version } => {
            check_upgrade(report.version.as_deref(), Some(&version))?;
            let path = self_update::fetch_mac_app(arch, &version).map_err(|e| {
                format!(
                    "Could not download the app for {} Macs. {e} {}",
                    mac_name(arch),
                    elsewhere()
                )
            })?;
            let hash = app_hash(&path)?.ok_or("The downloaded app is missing.")?;
            (path, hash)
        }
    };
    let candidate = if report.os == "Linux" {
        embedded_version(&path)
    } else {
        app_version(&path)
    };
    check_upgrade(report.version.as_deref(), candidate.as_deref())?;
    if report.os == "Linux" {
        let bytes = fs::read(path).map_err(|_| "Could not read the Linux helper.")?;
        return Ok((bytes, expected));
    }
    Ok((pack_app(&path)?, expected))
}

pub fn deploy(preview: Updated, action: Deployment) -> Result<Updated, String> {
    let now = inspect(&preview.host, preview.port)?;
    if now != preview {
        return Err("The installation changed. Check again before continuing.".into());
    }
    let (verb, mut expected) = match action {
        Deployment::Install => (
            "install",
            Some(
                now.available
                    .clone()
                    .ok_or_else(|| match offer(&now.os, &now.arch) {
                        Err(why)
                            if now.os == "Darwin"
                                || (now.os == "Linux"
                                    && self_update::channel() == self_update::Channel::Release) =>
                        {
                            why
                        }
                        _ => "Build unavailable on this Mac.".to_string(),
                    })?,
            ),
        ),
        Deployment::Rollback => (
            "rollback",
            Some(now.backup.clone().ok_or("No previous build.")?),
        ),
        Deployment::Uninstall => ("uninstall", None),
    };
    if expected == now.installed {
        return Ok(now);
    }
    let content = if action == Deployment::Install {
        let (content, hash) = package(&now)?;
        expected = Some(hash);
        content
    } else {
        Vec::new()
    };
    let key = |v: Option<&String>| v.cloned().unwrap_or_else(|| "missing".into());
    let args = format!(
        "{verb} {} {} {}",
        key(now.installed.as_ref()),
        key(now.backup.as_ref()),
        key(expected.as_ref())
    );
    let mut child = ssh_command(&now.host, now.port, &script(&args))?
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "Could not start SSH.")?;
    let sent = child
        .stdin
        .take()
        .ok_or("Missing SSH pipe.")?
        .write_all(&content);
    let status = child
        .wait()
        .map_err(|_| "Lost SSH. Check the installation again.")?;
    if sent.is_err() || !status.success() {
        return Err(
            "Change failed or connection lost. Check the installation and backup before retrying."
                .into(),
        );
    }
    let after = inspect(&now.host, now.port)?;
    if after.installed != expected || (now.installed.is_some() && after.backup != now.installed) {
        return Err("Could not verify the installation and backup. Check again.".into());
    }
    Ok(after)
}

struct LocalEnv {
    home: PathBuf,
    system_apps: PathBuf,
    build_root: PathBuf,
    running_app: Option<PathBuf>,
    running_exe: Option<PathBuf>,
    override_app: Option<PathBuf>,
    override_cli: Option<PathBuf>,
    override_helpers: Option<PathBuf>,
    /// Updates come from signed releases.
    released: bool,
}

impl LocalEnv {
    fn current() -> Result<Self, String> {
        let home = env::home_dir().ok_or("Home folder not found.")?;
        let running_exe = env::current_exe().ok();
        let running_app = running_exe.as_deref().and_then(enclosing_app);
        // A download must not carry the folder it was built in.
        #[cfg(nikothine_release)]
        let build_root = PathBuf::new();
        #[cfg(not(nikothine_release))]
        let build_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .ancestors()
            .nth(2)
            .map(Path::to_path_buf)
            .unwrap_or_default();
        Ok(Self {
            home,
            system_apps: PathBuf::from("/Applications"),
            build_root,
            running_app,
            running_exe,
            override_app: env::var_os("NIKOTHINE_APP").map(PathBuf::from),
            override_cli: env::var_os("NIKOTHINE_CLI").map(PathBuf::from),
            override_helpers: env::var_os("NIKOTHINE_HELPERS").map(PathBuf::from),
            released: self_update::channel() == self_update::Channel::Release,
        })
    }
}

fn executable(path: &Path) -> PathBuf {
    path.join("Contents/MacOS/nikothine-desktop")
}

fn app_ready(path: &Path) -> bool {
    let regular = |path: &Path, directory: bool| {
        fs::symlink_metadata(path).is_ok_and(|metadata| {
            !metadata.file_type().is_symlink()
                && if directory {
                    metadata.is_dir()
                } else {
                    metadata.is_file()
                }
        })
    };
    regular(path, true) && regular(&executable(path), false)
}

fn enclosing_app(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|path| path.extension().is_some_and(|ext| ext == "app") && app_ready(path))
        .map(Path::to_path_buf)
}

fn app_hash(path: &Path) -> Result<Option<String>, String> {
    if !app_ready(path) {
        return Ok(None);
    }
    let bytes =
        fs::read(executable(path)).map_err(|_| "Could not read the app build.".to_string())?;
    Ok(Some(crate::hash::sha256_hex(&bytes)))
}

// A self-contained record survives copying and signing. Inspect even foreign-architecture
// helpers without running them. Never use filesystem timestamps as proof of an upgrade.
fn embedded_version(path: &Path) -> Option<String> {
    if !regular_file(path) {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    const RECORD: &str = concat!("nikothine-build:", env!("NIKOTHINE_VERSION"), ";");
    // Linux helpers never read source records, but the Mac that offers them does.
    std::hint::black_box(self_update::SOURCE_RECORD);
    if memchr::memmem::find(&bytes, RECORD.as_bytes()).is_some() {
        return Some(super::BUILD_VERSION.into());
    }
    static STAMP: std::sync::LazyLock<regex::bytes::Regex> = std::sync::LazyLock::new(|| {
        regex::bytes::Regex::new(r"nikothine-build:([0-9]+\.[0-9]+\.[0-9]+\+git\.(?:[0-9a-f]{12}|unknown)\.built\.[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]{1,12});").unwrap()
    });
    let stamp = STAMP.captures(&bytes)?;
    std::str::from_utf8(&stamp[1]).ok().map(str::to_owned)
}

fn release(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('+').next()?.split('.');
    let result = [
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ];
    parts.next().is_none().then_some(result)
}

fn build_epoch(version: &str) -> Option<u64> {
    let (_, stamp) = version.split_once(".built.")?;
    stamp.split_once('.')?.1.parse().ok()
}

fn build_rank(
    version: Option<&str>,
    modified: Option<SystemTime>,
) -> (Option<[u64; 3]>, Option<u64>, Option<SystemTime>) {
    (
        version.and_then(release),
        version.and_then(build_epoch),
        modified,
    )
}

fn check_upgrade(installed: Option<&str>, candidate: Option<&str>) -> Result<(), String> {
    if let (Some(from), Some(to)) = (installed, candidate)
        && let (Some(current), Some(next)) = (release(from), release(to))
        && (next < current
            || (next == current
                && matches!((build_epoch(from), build_epoch(to)), (Some(a), Some(b)) if b < a)))
    {
        return Err("The selected build is older. Choose a newer build or use rollback.".into());
    }
    Ok(())
}

fn app_version(path: &Path) -> Option<String> {
    if let Some(version) = embedded_version(&executable(path)) {
        return Some(version);
    }
    let text = fs::read_to_string(path.join("Contents/Info.plist")).ok()?;
    let rest = &text[text.find("CFBundleShortVersionString")?..];
    let open = rest.find("<string>")? + "<string>".len();
    let close = rest[open..].find("</string>")? + open;
    let value = rest[open..close].trim();
    (!value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".+-_".contains(&b)))
    .then(|| value.to_owned())
}

fn built_time(path: &Path) -> Option<std::time::SystemTime> {
    fs::metadata(executable(path)).ok()?.modified().ok()
}

fn built_secs(path: &Path) -> Option<u64> {
    built_time(path)?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_secs())
}

fn regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|metadata| !metadata.file_type().is_symlink() && metadata.is_file())
}

fn executable_file(path: &Path) -> bool {
    regular_file(path)
        && fs::symlink_metadata(path)
            .is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0)
}

fn file_modified(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).ok()?.modified().ok()
}

fn file_built_secs(path: &Path) -> Option<u64> {
    file_modified(path)?
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_secs())
}

fn file_hash(path: &Path) -> Result<Option<String>, String> {
    if !regular_file(path) {
        return Ok(None);
    }
    let bytes = fs::read(path).map_err(|_| "Could not read the build file.".to_string())?;
    Ok(Some(crate::hash::sha256_hex(&bytes)))
}

fn run_output(path: &Path, argument: &str) -> Option<std::process::Output> {
    Command::new(path)
        .arg(argument)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()
}

fn cli_version(path: &Path) -> Option<String> {
    let output = run_output(path, "--version")?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let first = stdout.lines().next()?.trim();
    first.strip_prefix("nikothine-cli ").map(str::to_owned)
}

fn machine_handshake(path: &Path) -> bool {
    run_output(path, "machine")
        .is_some_and(|output| String::from_utf8_lossy(&output.stdout).trim() == super::HELLO)
}

fn cli_installed_path(env: &LocalEnv) -> Option<PathBuf> {
    let cargo = env.home.join(".cargo/bin/nikothine");
    let local = env.home.join(".local/bin/nikothine");
    if env.released {
        let running = env
            .running_exe
            .as_ref()
            .filter(|_| env.running_app.is_none())
            .and_then(|exe| fs::canonicalize(exe).ok());
        if let Some(running) = running {
            if !cfg!(target_os = "macos") {
                return regular_file(&running).then_some(running);
            }
            if let Some(found) = [&local, &cargo]
                .into_iter()
                .find(|p| regular_file(p) && same_path(p, &running))
            {
                return Some(found.clone());
            }
        }
        return [local, cargo].into_iter().find(|p| regular_file(p));
    }
    if regular_file(&cargo) {
        return Some(cargo);
    }
    regular_file(&local).then_some(local)
}

/// Whether builds in the checkout may be looked for. A download has no checkout.
fn has_checkout(env: &LocalEnv) -> bool {
    !cfg!(nikothine_release) || !env.build_root.as_os_str().is_empty()
}

/// The short commit in a build stamp.
fn stamp_commit(version: &str) -> Option<&str> {
    let commit = version.split_once("+git.")?.1.split('.').next()?;
    (commit.len() == 12 && commit.bytes().all(|b| b.is_ascii_hexdigit())).then_some(commit)
}

/// Whether a build found in a checkout may be offered in place of `installed`.
/// Only a clean build of another commit that is known to be newer qualifies.
/// With nothing installed, any clean build does.
fn offered(env: &LocalEnv, candidate: &Path, installed: Option<Option<&str>>) -> bool {
    let Some(next) = embedded_version(candidate) else {
        return false;
    };
    let Some(commit) = stamp_commit(&next) else {
        return false;
    };
    if !self_update::clean_build(candidate, &next) || self_update::skipped(&env.home, commit) {
        return false;
    }
    let Some(installed) = installed else {
        return true;
    };
    let Some(have) = installed else {
        return false;
    };
    let (Some(from), Some(to)) = (release(have), release(&next)) else {
        return false;
    };
    if to != from {
        return to > from;
    }
    stamp_commit(have) != Some(commit)
        && matches!((build_epoch(have), build_epoch(&next)), (Some(a), Some(b)) if b > a)
}

fn latest_cli_in(env: &LocalEnv, installed: &Path) -> Option<PathBuf> {
    if let Some(path) = &env.override_cli
        && executable_file(path)
    {
        return Some(path.clone());
    }
    let have = regular_file(installed);
    // Debug builds are for development and never offered as updates.
    let path = env.build_root.join("target/release/nikothine");
    if has_checkout(env) && executable_file(&path) {
        let version = embedded_version(installed).or_else(|| cli_version(installed));
        if offered(env, &path, have.then_some(version.as_deref())) {
            return Some(path);
        }
    }
    have.then(|| installed.to_path_buf())
}

fn inspect_cli(env: &LocalEnv) -> Result<Option<Part>, String> {
    let Some(installed) = cli_installed_path(env) else {
        return Ok(None);
    };
    let installed_hash = file_hash(&installed)?;
    let version = cli_version(&installed);
    let (available, available_version, built) = match latest_cli_in(env, &installed) {
        Some(source) => {
            let available = file_hash(&source)?;
            let available_version = if source == installed {
                version.clone()
            } else {
                cli_version(&source)
            };
            let built = available_version
                .as_deref()
                .and_then(build_epoch)
                .or_else(|| file_built_secs(&source));
            (available, available_version, built)
        }
        None => (None, None, None),
    };
    Ok(Some(Part {
        id: "cli".into(),
        path: installed.to_string_lossy().into_owned(),
        installed: installed_hash,
        version,
        available,
        available_version,
        built,
    }))
}

const HELPER_IDS: [&str; 2] = ["linux-aarch64", "linux-x86_64"];

fn helper_triples(id: &str) -> &'static [&'static str] {
    match id {
        "linux-aarch64" => &["aarch64-unknown-linux-musl", "aarch64-unknown-linux-gnu"],
        "linux-x86_64" => &["x86_64-unknown-linux-musl", "x86_64-unknown-linux-gnu"],
        _ => &[],
    }
}

fn helper_installed(env: &LocalEnv, id: &str) -> PathBuf {
    crate::store::folder_in(&env.home)
        .join("helpers")
        .join(id)
        .join("nikothine")
}

/// Whether a path lies in the checkout that this build came from.
fn in_checkout(env: &LocalEnv, path: &Path) -> bool {
    !env.build_root.as_os_str().is_empty() && path.starts_with(env.build_root.join("target"))
}

fn helper_candidates(env: &LocalEnv, id: &str) -> Vec<PathBuf> {
    let installed = helper_installed(env, id);
    let have = regular_file(&installed);
    let version = embedded_version(&installed);
    let mut paths = vec![installed];
    let mut found = Vec::new();
    let mut exes = Vec::new();
    if let Some(exe) = &env.running_exe {
        exes.push(exe.clone());
    }
    if let Some(app) = &env.running_app {
        exes.push(executable(app));
    } else if env.released {
        // The command-line tool uses the helpers inside the installed app.
        let app = installed_target(env);
        if app_ready(&app) {
            exes.push(executable(&app));
        }
    }
    for exe in exes {
        let mut beside = Vec::new();
        if let Some(app) = exe
            .ancestors()
            .find(|path| path.extension().is_some_and(|ext| ext == "app"))
        {
            beside.push(
                app.join("Contents/Resources/helpers")
                    .join(id)
                    .join("nikothine"),
            );
        }
        if let Some(dir) = exe.parent() {
            beside.push(dir.join("helpers").join(id).join("nikothine"));
        }
        if in_checkout(env, &exe) {
            found.extend(beside);
        } else {
            paths.extend(beside);
        }
    }
    for &triple in helper_triples(id).iter().filter(|_| has_checkout(env)) {
        found.push(
            env.build_root
                .join("target")
                .join(triple)
                .join("release/nikothine"),
        );
    }
    paths.retain(|path| regular_file(path));
    paths.extend(
        found
            .into_iter()
            .filter(|path| offered(env, path, have.then_some(version.as_deref()))),
    );
    paths
}

fn latest_helper_in(env: &LocalEnv, id: &str) -> Option<PathBuf> {
    if let Some(helpers) = &env.override_helpers {
        let path = helpers.join(id).join("nikothine");
        if regular_file(&path) {
            return Some(path);
        }
    }
    helper_candidates(env, id)
        .into_iter()
        .max_by_key(|path| build_rank(embedded_version(path).as_deref(), file_modified(path)))
}

fn inspect_helpers(env: &LocalEnv) -> Result<Vec<Part>, String> {
    let mut parts = Vec::new();
    for id in HELPER_IDS {
        let Some(source) = latest_helper_in(env, id) else {
            continue;
        };
        let mut installed = helper_installed(env, id);
        let mut installed_hash = file_hash(&installed)?;
        let available = file_hash(&source)?;
        let available_version = embedded_version(&source);
        // Helpers inside a downloaded app are used where they are.
        if env.released
            && source.ends_with(
                Path::new("Contents/Resources/helpers")
                    .join(id)
                    .join("nikothine"),
            )
        {
            installed = source.clone();
            installed_hash = available.clone();
        }
        let built = available_version
            .as_deref()
            .and_then(build_epoch)
            .or_else(|| file_built_secs(&source));
        parts.push(Part {
            id: id.into(),
            path: installed.to_string_lossy().into_owned(),
            installed: installed_hash,
            version: embedded_version(&installed),
            available,
            available_version,
            built,
        });
    }
    Ok(parts)
}

fn latest_app_in(env: &LocalEnv) -> Result<PathBuf, String> {
    if let Some(path) = &env.override_app
        && app_ready(path)
    {
        return Ok(path.clone());
    }
    let target = installed_target(env);
    let have = app_ready(&target);
    let version = if have { app_version(&target) } else { None };
    let fits = |app: &Path| offered(env, &executable(app), have.then_some(version.as_deref()));
    let mut candidates = Vec::new();
    if let Some(app) = &env.running_app {
        let installed = app
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|name| name == "Applications");
        // An app opened from elsewhere still serves other machines when none is installed.
        if installed || !have || fits(app) {
            candidates.push(app.clone());
        }
    }
    let built = env
        .build_root
        .join("target/release/bundle/macos/nikothine.app");
    if has_checkout(env) && app_ready(&built) && fits(&built) {
        candidates.push(built);
    }
    candidates.push(env.home.join("Applications/nikothine.app"));
    candidates.push(env.system_apps.join("nikothine.app"));
    candidates
        .into_iter()
        .filter(|path| app_ready(path))
        .max_by_key(|path| build_rank(app_version(path).as_deref(), built_time(path)))
        .ok_or_else(|| "Could not find a nikothine build on this Mac.".to_string())
}

fn installed_target(env: &LocalEnv) -> PathBuf {
    if let Some(running) = &env.running_app
        && running
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|name| name == "Applications")
    {
        return running.clone();
    }
    let system = env.system_apps.join("nikothine.app");
    let user = env.home.join("Applications/nikothine.app");
    if system.exists() {
        return system;
    }
    if user.exists() {
        return user;
    }
    if rustix::fs::access(&env.system_apps, rustix::fs::Access::WRITE_OK).is_ok() {
        system
    } else {
        user
    }
}

fn inspect_local_in(env: &LocalEnv) -> Result<Local, String> {
    let target = installed_target(env);
    let installed = app_hash(&target)?;
    let version = if installed.is_some() {
        app_version(&target)
    } else {
        None
    };
    let source = latest_app_in(env)?;
    let available = app_hash(&source)?;
    let available_version = app_version(&source);
    let built = available_version
        .as_deref()
        .and_then(build_epoch)
        .or_else(|| built_secs(&source));
    let restart = env
        .running_app
        .as_ref()
        .is_some_and(|running| same_path(running, &target));
    Ok(Local {
        path: target.to_string_lossy().into_owned(),
        installed,
        version,
        available,
        available_version,
        built,
        cli: inspect_cli(env)?,
        helpers: inspect_helpers(env)?,
        restart,
    })
}

fn same_path(first: &Path, second: &Path) -> bool {
    match (fs::canonicalize(first), fs::canonicalize(second)) {
        (Ok(a), Ok(b)) => a == b,
        _ => first == second,
    }
}

pub fn inspect_local() -> Result<Local, String> {
    inspect_local_in(&LocalEnv::current()?)
}

fn key(value: Option<&String>) -> String {
    value.cloned().unwrap_or_else(|| "missing".into())
}

fn part_outdated(part: &Part) -> bool {
    part.available.is_some() && part.installed != part.available
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

fn unique_path(dir: &Path, prefix: &str) -> PathBuf {
    let count = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    dir.join(format!(
        ".nikothine-{prefix}-{}-{nanos}-{count}",
        std::process::id()
    ))
}

fn create_staged(dir: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    for _ in 0..100 {
        let path = unique_path(dir, "stage");
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o755)
            .open(&path)
        {
            Ok(mut file) => {
                let written = file.write_all(bytes);
                drop(file);
                if written.is_err()
                    || fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).is_err()
                {
                    let _ = fs::remove_file(&path);
                    return Err("The new build could not be staged.".into());
                }
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err("The new build could not be staged.".into()),
        }
    }
    Err("The new build could not be staged.".into())
}

fn restore_after_failure(
    live: &Path,
    backup: &Path,
    moved_live: bool,
    placed: bool,
    rotated: Option<&Path>,
    staged: Option<&Path>,
    error: String,
) -> Result<(), String> {
    if let Some(staged) = staged {
        let _ = fs::remove_file(staged);
    }
    if placed {
        let _ = fs::remove_file(live);
    }
    if moved_live && fs::rename(backup, live).is_err() {
        if let Some(rotated) = rotated {
            let _ = fs::rename(rotated, backup);
        }
        return Err(format!("{error} The previous build could not be restored."));
    }
    if let Some(rotated) = rotated {
        let _ = fs::rename(rotated, backup);
    }
    Err(error)
}

fn install_file(
    live: &Path,
    backup: &Path,
    bytes: &[u8],
    expected: &str,
    handshake: bool,
    label: &str,
) -> Result<(), String> {
    let error = |reason: &str| format!("The {label} update failed: {reason}");
    let dir = live
        .parent()
        .ok_or_else(|| error("the installation folder is missing"))?;
    fs::create_dir_all(dir).map_err(|_| error("the installation folder could not be created"))?;
    let staged =
        create_staged(dir, bytes).map_err(|_| error("the new build could not be staged"))?;
    let live_meta = fs::symlink_metadata(live).ok();
    if live_meta
        .as_ref()
        .is_some_and(|metadata| metadata.file_type().is_symlink() || !metadata.is_file())
    {
        let _ = fs::remove_file(&staged);
        return Err(error("the installed file is not a regular file"));
    }
    let had_live = live_meta.is_some();
    let mut rotated = None;
    let mut moved_live = false;
    let mut placed = false;
    let result: Result<(), String> = (|| {
        if had_live {
            let backup_dir = backup
                .parent()
                .ok_or_else(|| error("the backup folder is missing"))?;
            fs::create_dir_all(backup_dir)
                .map_err(|_| error("the backup folder could not be created"))?;
            if fs::symlink_metadata(backup).is_ok() {
                let old = unique_path(backup_dir, "backup");
                fs::rename(backup, &old)
                    .map_err(|_| error("the old backup could not be moved aside"))?;
                rotated = Some(old);
            }
            fs::rename(live, backup)
                .map_err(|_| error("the previous build could not be backed up"))?;
            moved_live = true;
        }
        fs::rename(&staged, live)
            .map_err(|_| error("the new build could not be moved into place"))?;
        placed = true;
        if file_hash(live)
            .map_err(|_| error("the installed file could not be read"))?
            .as_deref()
            != Some(expected)
        {
            return Err(error("the installed file did not match the build"));
        }
        if handshake && !machine_handshake(live) {
            return Err(error("the installed file did not answer the handshake"));
        }
        Ok(())
    })();
    if let Err(error) = result {
        return restore_after_failure(
            live,
            backup,
            moved_live,
            placed,
            rotated.as_deref(),
            (!placed).then_some(staged.as_path()),
            error,
        );
    }
    if let Some(rotated) = rotated {
        let _ = fs::remove_file(rotated);
    }
    Ok(())
}

fn update_cli_in(env: &LocalEnv, part: &Part) -> Result<(), String> {
    let expected = part
        .available
        .as_deref()
        .ok_or_else(|| "The CLI update failed: no build is available.".to_string())?;
    let installed = cli_installed_path(env)
        .ok_or_else(|| "The CLI update failed: the installation is missing.".to_string())?;
    let source = latest_cli_in(env, &installed)
        .ok_or_else(|| "The CLI update failed: no build could be found.".to_string())?;
    install_cli(&source, &installed, expected)
}

fn install_cli(source: &Path, installed: &Path, expected: &str) -> Result<(), String> {
    let bytes = fs::read(source)
        .map_err(|_| "The CLI update failed: the build could not be read.".to_string())?;
    if crate::hash::sha256_hex(&bytes) != expected {
        return Err("The CLI update failed: the build changed.".into());
    }
    if !machine_handshake(source) {
        return Err("The CLI update failed: the build did not answer the handshake.".into());
    }
    let dir = installed
        .parent()
        .ok_or_else(|| "The CLI update failed: the installation folder is missing.".to_string())?;
    let backup = dir.join(".nikothine-backups/previous");
    install_file(installed, &backup, &bytes, expected, true, "CLI")
}

fn update_helper_in(env: &LocalEnv, part: &Part) -> Result<(), String> {
    let id = part.id.as_str();
    let label = format!("{id} helper");
    let installed = helper_installed(env, id);
    let expected = part
        .available
        .as_deref()
        .ok_or_else(|| format!("The {label} update failed: no build is available."))?;
    let source = latest_helper_in(env, id)
        .ok_or_else(|| format!("The {label} update failed: no build could be found."))?;
    install_helper(&source, &installed, expected, &label)
}

fn install_helper(
    source: &Path,
    installed: &Path,
    expected: &str,
    label: &str,
) -> Result<(), String> {
    let bytes = fs::read(source)
        .map_err(|_| format!("The {label} update failed: the build could not be read."))?;
    if crate::hash::sha256_hex(&bytes) != expected {
        return Err(format!("The {label} update failed: the build changed."));
    }
    let parent = installed
        .parent()
        .ok_or_else(|| format!("The {label} update failed: the installation folder is missing."))?;
    fs::create_dir_all(parent).map_err(|_| {
        format!("The {label} update failed: the installation folder could not be created.")
    })?;
    let backup = parent.join(".nikothine-backups/previous");
    install_file(installed, &backup, &bytes, expected, false, label)
}

fn update_app_in(env: &LocalEnv, now: &Local, tools: Option<&Path>) -> Result<(), String> {
    let expected = now
        .available
        .as_ref()
        .ok_or("No local build is available.")?;
    let source = latest_app_in(env)?;
    if app_hash(&source)?.as_ref() != Some(expected) {
        return Err("The build changed. Check again before continuing.".into());
    }
    let target = installed_target(env);
    let backup_path = target
        .parent()
        .ok_or("Missing app folder.")?
        .join(".nikothine-backups/previous");
    let backup = app_hash(&backup_path)?;
    let content = pack_app(&source)?;
    let args = format!(
        "install {} {} {}",
        key(now.installed.as_ref()),
        key(backup.as_ref()),
        expected
    );
    run_local_script(&target, &args, &content, tools)
}

/// Runs the install script for the app at `target` on this Mac.
fn run_local_script(
    target: &Path,
    args: &str,
    content: &[u8],
    tools: Option<&Path>,
) -> Result<(), String> {
    let apps = target.parent().ok_or("Missing app folder.")?;
    let root = apps.parent().unwrap_or(Path::new(""));
    let home = if root == Path::new("/") {
        ""
    } else {
        root.to_str()
            .ok_or("The app folder has an unsupported name.")?
    };
    let local_script = if cfg!(target_os = "macos") {
        script(args)
    } else {
        script(args).replace("os=$(uname -s)", "os=Darwin")
    };
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(local_script)
        .env("HOME", home)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(tools) = tools {
        let path = env::var("PATH").unwrap_or_default();
        command.env("PATH", format!("{}:{path}", tools.display()));
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the local update.".to_string())?;
    let sent = child
        .stdin
        .take()
        .ok_or("Missing update pipe.")?
        .write_all(content);
    let status = child
        .wait()
        .map_err(|_| "Lost the local update. Check the installation again.".to_string())?;
    if sent.is_err() || !status.success() {
        return Err(
            "Update failed or was interrupted. Check the installed app and backup before retrying."
                .into(),
        );
    }
    Ok(())
}

fn verify_part_update(before: &Part, after: Option<&Part>, installed: &Path) -> Result<(), String> {
    let expected = before
        .available
        .as_ref()
        .ok_or("No local build is available.")?;
    let Some(after) = after else {
        return Err("Could not verify the update and backup. Check again.".into());
    };
    if after.installed.as_ref() != Some(expected) {
        return Err("Could not verify the update and backup. Check again.".into());
    }
    if before.installed.is_some() {
        let backup = installed
            .parent()
            .ok_or("Missing installation folder.")?
            .join(".nikothine-backups/previous");
        if file_hash(&backup)? != before.installed {
            return Err("Could not verify the update and backup. Check again.".into());
        }
    }
    Ok(())
}

fn verify_local_updates(
    env: &LocalEnv,
    before: &Local,
    after: &Local,
    app_updated: bool,
) -> Result<(), String> {
    if app_updated {
        let expected = before
            .available
            .as_ref()
            .ok_or("No local build is available.")?;
        let target = installed_target(env);
        let backup_path = target
            .parent()
            .ok_or("Missing app folder.")?
            .join(".nikothine-backups/previous");
        let backup = app_hash(&backup_path)?;
        if after.installed.as_ref() != Some(expected)
            || (before.installed.is_some() && backup != before.installed)
        {
            return Err("Could not verify the update and backup. Check again.".into());
        }
    }
    if let Some(cli) = &before.cli
        && part_outdated(cli)
    {
        let Some(installed) = cli_installed_path(env) else {
            return Err("Could not verify the update and backup. Check again.".into());
        };
        verify_part_update(cli, after.cli.as_ref(), &installed)?;
    }
    for helper in &before.helpers {
        if !part_outdated(helper) {
            continue;
        }
        let installed = helper_installed(env, &helper.id);
        let after_part = after.helpers.iter().find(|part| part.id == helper.id);
        verify_part_update(helper, after_part, &installed)?;
    }
    Ok(())
}

fn deploy_local_in(env: &LocalEnv, preview: Local, tools: Option<&Path>) -> Result<Local, String> {
    let now = inspect_local_in(env)?;
    if now != preview {
        return Err("The installation changed. Check again before continuing.".into());
    }
    if !now.outdated() {
        return Ok(now);
    }
    apply_local_in(env, &now, tools, None)?;
    let after = inspect_local_in(env)?;
    let app_updated = now.available.is_some() && now.installed != now.available;
    verify_local_updates(env, &now, &after, app_updated)?;
    Ok(after)
}

/// Installs the parts of `now` that differ. `cli_source` pins the CLI build.
fn apply_local_in(
    env: &LocalEnv,
    now: &Local,
    tools: Option<&Path>,
    cli_source: Option<&Path>,
) -> Result<(), String> {
    // Reject a downgrade before touching any part of a mixed plan.
    if now.installed != now.available {
        check_upgrade(now.version.as_deref(), now.available_version.as_deref())?;
    }
    for part in now
        .cli
        .iter()
        .chain(&now.helpers)
        .filter(|p| part_outdated(p))
    {
        check_upgrade(part.version.as_deref(), part.available_version.as_deref())?;
    }
    if let Some(cli) = &now.cli
        && part_outdated(cli)
    {
        match (cli_source, cli.available.as_deref()) {
            (Some(source), Some(expected)) => install_cli(source, Path::new(&cli.path), expected)?,
            _ => update_cli_in(env, cli)?,
        }
    }
    for helper in &now.helpers {
        if part_outdated(helper) {
            update_helper_in(env, helper)?;
        }
    }
    let app_updated = now.available.is_some() && now.installed != now.available;
    if app_updated {
        update_app_in(env, now, tools)?;
    }
    self_update::remember_update(env, now);
    Ok(())
}

pub fn deploy_local(preview: Local) -> Result<Local, String> {
    deploy_local_in(&LocalEnv::current()?, preview, None)
}

fn linux_helper(name: &str) -> Result<PathBuf, String> {
    let env = LocalEnv::current()?;
    latest_helper_in(&env, name).ok_or_else(|| {
        if env.released {
            return format!(
                "This Mac has no {name} helper. `nikothine update <host>` downloads it from the signed release. {}",
                elsewhere()
            );
        }
        format!(
            "This Mac has no {name} helper. Build and install it with `scripts/build-linux-helpers.sh --install {}` in a nikothine checkout.",
            name.trim_start_matches("linux-")
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn write_app(path: &Path, body: &str, version: &str) {
        let macos = path.join("Contents/MacOS");
        fs::create_dir_all(&macos).unwrap();
        let exe = macos.join("nikothine-desktop");
        fs::write(&exe, body).unwrap();
        let mut permissions = fs::metadata(&exe).unwrap().permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&exe, permissions).unwrap();
        fs::write(
            path.join("Contents/Info.plist"),
            format!(
                "<plist><dict><key>CFBundleShortVersionString</key><string>{version}</string></dict></plist>"
            ),
        )
        .unwrap();
    }

    fn app_script(mark: &str) -> String {
        format!(
            "#!/bin/sh\nif [ \"$1\" = machine ]; then echo nikothine/1; exit 0; fi\necho {mark}\n"
        )
    }

    fn fake_tools(root: &Path) -> PathBuf {
        let tools = root.join("tools");
        fs::create_dir_all(&tools).unwrap();
        let codesign = tools.join("codesign");
        fs::write(&codesign, "#!/bin/sh\nexit 0\n").unwrap();
        fs::set_permissions(&codesign, fs::Permissions::from_mode(0o755)).unwrap();
        tools
    }

    fn local_env(root: &Path) -> LocalEnv {
        let home = root.join("home");
        let system_apps = root.join("Applications");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&system_apps).unwrap();
        LocalEnv {
            home,
            system_apps,
            build_root: root.join("repo"),
            running_app: None,
            running_exe: None,
            override_app: None,
            override_cli: None,
            override_helpers: None,
            released: false,
        }
    }

    fn cli_script(mark: &str, version: &str) -> String {
        format!(
            "#!/bin/sh\nif [ \"$1\" = --version ]; then\n  printf '  nikothine-cli {version}  \\nignored\\n'\n  exit 0\nfi\nif [ \"$1\" = machine ]; then echo nikothine/1; exit 0; fi\necho {mark}\n"
        )
    }

    fn write_executable(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn write_bytes(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn modified_secs(path: &Path) -> u64 {
        fs::metadata(path)
            .unwrap()
            .modified()
            .unwrap()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
    }

    fn sha(bytes: &[u8]) -> String {
        crate::hash::sha256_hex(bytes)
    }

    fn mode(path: &Path) -> u32 {
        fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    fn stamp(release: &str, n: u64) -> String {
        format!("{release}+git.{n:012x}.built.2027-01-01.{}", 1000 + n)
    }

    /// Records that mark a build of `release` as the `n`th commit.
    fn records(release: &str, n: u64, state: &str) -> String {
        format!(
            "# nikothine-build:{};\n# nikothine-source:{n:012x}{}:{state};\n",
            stamp(release, n),
            "0".repeat(28)
        )
    }

    fn clean(body: &str, release: &str, n: u64) -> String {
        format!("{body}{}", records(release, n, "clean"))
    }

    fn up_to_date_app(env: &LocalEnv) {
        let live = env.system_apps.join("nikothine.app");
        let built = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let body = app_script("app");
        write_app(&live, &body, "0.1.0");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_app(&built, &body, "0.1.0");
    }

    #[test]
    fn embedded_build_beats_a_later_copy_and_retains_the_real_build_time() {
        let temp = tempfile::tempdir().unwrap();
        let env = local_env(temp.path());
        let live = env.system_apps.join("nikothine.app");
        let built = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let new = "0.1.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600";
        let old = "0.1.0+git.bbbbbbbbbbbb.built.2026-12-31.1798675200";
        write_app(
            &built,
            &format!(
                "nikothine-build:{new};nikothine-source:{}:clean;",
                "a".repeat(40)
            ),
            "0.1.0",
        );
        write_app(&live, &format!("nikothine-build:{old};"), "0.1.0");
        let report = inspect_local_in(&env).unwrap();
        // The SSH inspection script reports the same stamp in its existing sixth field.
        let remote_home = &env.home;
        write_app(
            &remote_home.join("Applications/nikothine.app"),
            &format!("nikothine-build:{new};"),
            "0.1.0",
        );
        let output = Command::new("/bin/sh")
            .arg("-c")
            .arg(script("inspect").replace("os=$(uname -s)", "os=Darwin"))
            .env("HOME", remote_home)
            .output()
            .unwrap();
        assert!(output.status.success());
        let stdout = String::from_utf8(output.stdout).unwrap();
        let fields = stdout.split_whitespace().collect::<Vec<_>>();
        assert_eq!(fields.len(), 6);
        assert_eq!(fields[5], new);
        assert_eq!(report.version.as_deref(), Some(old));
        assert_eq!(report.available_version.as_deref(), Some(new));
        assert_eq!(report.built, Some(1798761600));
        write_app(&live, "later release", "0.10.0");
        assert!(!inspect_local_in(&env).unwrap().outdated());
        assert_eq!(
            embedded_version(&env::current_exe().unwrap()).as_deref(),
            Some(super::super::BUILD_VERSION)
        );
    }

    #[test]
    fn downgrade_in_a_mixed_plan_is_rejected_before_any_write() {
        let temp = tempfile::tempdir().unwrap();
        let mut env = local_env(temp.path());
        let live = env.system_apps.join("nikothine.app");
        let source = temp.path().join("override/nikothine.app");
        write_app(&live, "installed", "0.10.0");
        write_app(&source, "downgrade", "0.9.0");
        env.override_app = Some(source);
        let cli = env.home.join(".local/bin/nikothine");
        let original = cli_script("original", "0.1.0");
        write_executable(&cli, &original);
        write_executable(
            &env.build_root.join("target/release/nikothine"),
            &cli_script("candidate", "0.2.0"),
        );
        let report = inspect_local_in(&env).unwrap();
        assert!(
            deploy_local_in(&env, report, None)
                .unwrap_err()
                .contains("older")
        );
        assert_eq!(fs::read_to_string(cli).unwrap(), original);
        assert_eq!(fs::read_to_string(executable(&live)).unwrap(), "installed");
        assert!(
            check_upgrade(
                Some("0.1.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600"),
                Some("0.1.0+git.bbbbbbbbbbbb.built.2026-12-31.1798675200")
            )
            .is_err()
        );
    }

    #[test]
    fn finds_the_newest_local_build_and_installed_target() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let env = local_env(root);
        let live = env.system_apps.join("nikothine.app");
        let built = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let old = app_script("old");
        let new = clean(&app_script("new"), "0.2.0", 1);
        write_app(&live, &old, "0.1.0");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_app(&built, &new, "0.2.0");

        let report = inspect_local_in(&env).unwrap();
        assert_eq!(report.path, live.to_string_lossy());
        assert_eq!(
            report.installed,
            Some(crate::hash::sha256_hex(old.as_bytes()))
        );
        assert_eq!(report.version.as_deref(), Some("0.1.0"));
        assert_eq!(
            report.available,
            Some(crate::hash::sha256_hex(new.as_bytes()))
        );
        assert_eq!(report.available_version, Some(stamp("0.2.0", 1)));
        assert!(report.built.is_some());
        assert!(!report.restart);

        let running = LocalEnv {
            home: env.home.clone(),
            system_apps: env.system_apps.clone(),
            build_root: env.build_root.clone(),
            running_app: Some(live.clone()),
            running_exe: Some(executable(&live)),
            override_app: None,
            override_cli: None,
            override_helpers: None,
            released: false,
        };
        assert!(inspect_local_in(&running).unwrap().restart);

        let overridden = LocalEnv {
            home: env.home.clone(),
            system_apps: env.system_apps.clone(),
            build_root: env.build_root.clone(),
            running_app: None,
            running_exe: None,
            override_app: Some(live.clone()),
            override_cli: None,
            override_helpers: None,
            released: false,
        };
        assert_eq!(
            inspect_local_in(&overridden).unwrap().available,
            Some(crate::hash::sha256_hex(old.as_bytes()))
        );
    }

    #[test]
    fn inspect_includes_cli_and_helpers_and_parses_cli_versions() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let env = local_env(root);
        up_to_date_app(&env);

        let cargo = env.home.join(".cargo/bin/nikothine");
        let local = env.home.join(".local/bin/nikothine");
        let cargo_body = cli_script("cargo", "1.2.3");
        let local_body = cli_script("local", "9.9.9");
        write_executable(&cargo, &cargo_body);
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_executable(&local, &local_body);

        let helper = crate::store::folder_in(&env.home).join("helpers/linux-aarch64/nikothine");
        let helper_body: &[u8] = b"helper-a";
        write_bytes(&helper, helper_body);

        let report = inspect_local_in(&env).unwrap();
        assert!(!report.outdated());
        let cli = report.cli.unwrap();
        assert_eq!(cli.id, "cli");
        assert_eq!(cli.path, cargo.to_string_lossy());
        assert_eq!(cli.installed, Some(sha(cargo_body.as_bytes())));
        assert_eq!(cli.version.as_deref(), Some("1.2.3"));
        assert_eq!(cli.available, cli.installed);
        assert_eq!(cli.available_version.as_deref(), Some("1.2.3"));
        assert_eq!(cli.built, Some(modified_secs(&cargo)));

        assert_eq!(report.helpers.len(), 1);
        let helper_part = &report.helpers[0];
        assert_eq!(helper_part.id, "linux-aarch64");
        assert_eq!(helper_part.path, helper.to_string_lossy());
        assert_eq!(helper_part.installed, Some(sha(helper_body)));
        assert_eq!(helper_part.available, helper_part.installed);
        assert_eq!(helper_part.version, None);
        assert_eq!(helper_part.available_version, None);
        assert_eq!(helper_part.built, Some(modified_secs(&helper)));
    }

    #[test]
    fn inspect_picks_named_and_newer_clean_sources() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let mut env = local_env(root);
        up_to_date_app(&env);

        let installed_cli = env.home.join(".local/bin/nikothine");
        let old_cli = cli_script("installed", "0.1.0");
        write_executable(&installed_cli, &old_cli);
        let release = env.build_root.join("target/release/nikothine");
        let release_body = clean(&cli_script("release", "0.3.0"), "0.3.0", 1);
        let debug = env.build_root.join("target/debug/nikothine");
        let debug_body = clean(&cli_script("debug", "0.4.0"), "0.4.0", 2);
        let override_cli = root.join("cli/newest");
        let override_body = cli_script("env", "0.5.0");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_executable(&release, &release_body);
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_executable(&debug, &debug_body);
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_executable(&override_cli, &override_body);
        env.override_cli = Some(override_cli.clone());

        let installed_a =
            crate::store::folder_in(&env.home).join("helpers/linux-aarch64/nikothine");
        let old_a: &[u8] = b"installed-a";
        write_bytes(&installed_a, old_a);
        let musl_a = env
            .build_root
            .join("target/aarch64-unknown-linux-musl/release/nikothine");
        let gnu_a = env
            .build_root
            .join("target/aarch64-unknown-linux-gnu/release/nikothine");
        let override_dir = root.join("helpers-override");
        let override_a = override_dir.join("linux-aarch64/nikothine");
        let override_a_body: &[u8] = b"override-a";
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_bytes(&musl_a, b"musl-a");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_bytes(&gnu_a, b"gnu-a");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_bytes(&override_a, override_a_body);
        env.override_helpers = Some(override_dir);

        let gnu_x = env
            .build_root
            .join("target/x86_64-unknown-linux-gnu/release/nikothine");
        let bundle_x = root.join("Fake.app/Contents/Resources/helpers/linux-x86_64/nikothine");
        let bundle_x_body: &[u8] = b"bundle-x";
        write_bytes(&gnu_x, b"gnu-x");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_bytes(&bundle_x, bundle_x_body);
        env.running_exe = Some(root.join("Fake.app/Contents/MacOS/nikothine-desktop"));

        let report = inspect_local_in(&env).unwrap();
        assert!(report.outdated());
        let cli = report.cli.as_ref().unwrap();
        assert_eq!(cli.path, installed_cli.to_string_lossy());
        assert_eq!(cli.installed, Some(sha(old_cli.as_bytes())));
        assert_eq!(cli.version.as_deref(), Some("0.1.0"));
        assert_eq!(cli.available, Some(sha(override_body.as_bytes())));
        assert_eq!(cli.available_version.as_deref(), Some("0.5.0"));
        assert_eq!(cli.built, Some(modified_secs(&override_cli)));

        let ids: Vec<_> = report.helpers.iter().map(|part| part.id.as_str()).collect();
        assert_eq!(ids, vec!["linux-aarch64", "linux-x86_64"]);
        let a = &report.helpers[0];
        assert_eq!(a.path, installed_a.to_string_lossy());
        assert_eq!(a.installed, Some(sha(old_a)));
        assert_eq!(a.available, Some(sha(override_a_body)));
        assert_eq!(a.built, Some(modified_secs(&override_a)));

        // A newer debug build is not offered.
        env.override_cli = None;
        assert_eq!(latest_cli_in(&env, &installed_cli), Some(release));
        let debug_app = env
            .build_root
            .join("target/debug/bundle/macos/nikothine.app");
        write_app(&debug_app, "debug", "9.0.0");
        assert_ne!(latest_app_in(&env).unwrap(), debug_app);

        let installed_x = crate::store::folder_in(&env.home).join("helpers/linux-x86_64/nikothine");
        let x = &report.helpers[1];
        assert_eq!(x.path, installed_x.to_string_lossy());
        assert_eq!(x.installed, None);
        assert_eq!(x.available, Some(sha(bundle_x_body)));
        assert_eq!(x.built, Some(modified_secs(&bundle_x)));
    }

    #[test]
    fn local_deploy_updates_cli_helpers_and_app_with_backups() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let env = local_env(root);
        let tools = fake_tools(root);
        let live_app = env.system_apps.join("nikothine.app");
        let built_app = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let old_app = app_script("old");
        let new_app = clean(&app_script("new"), "0.2.0", 1);
        write_app(&live_app, &old_app, "0.1.0");

        let live_cli = env.home.join(".local/bin/nikothine");
        let old_cli = cli_script("oldcli", "0.1.0");
        write_executable(&live_cli, &old_cli);
        let live_a = crate::store::folder_in(&env.home).join("helpers/linux-aarch64/nikothine");
        let old_a = clean("old-a\n", "0.1.0", 0);
        let old_a = old_a.as_bytes();
        write_bytes(&live_a, old_a);

        let build_cli = env.build_root.join("target/release/nikothine");
        let new_cli = clean(&cli_script("newcli", "0.2.0"), "0.2.0", 1);
        let build_a = env
            .build_root
            .join("target/aarch64-unknown-linux-musl/release/nikothine");
        let new_a = clean("new-a\n", "0.2.0", 1);
        let new_a = new_a.as_bytes();
        let build_x = env
            .build_root
            .join("target/x86_64-unknown-linux-gnu/release/nikothine");
        let new_x = clean("new-x\n", "0.2.0", 1);
        let new_x = new_x.as_bytes();
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_app(&built_app, &new_app, "0.2.0");
        write_executable(&build_cli, &new_cli);
        write_bytes(&build_a, new_a);
        write_bytes(&build_x, new_x);

        let preview = inspect_local_in(&env).unwrap();
        assert!(preview.outdated());
        assert_eq!(
            preview.cli.as_ref().unwrap().version.as_deref(),
            Some("0.1.0")
        );
        assert_eq!(
            preview.cli.as_ref().unwrap().available_version.as_deref(),
            Some("0.2.0")
        );
        let preview_x = preview
            .helpers
            .iter()
            .find(|part| part.id == "linux-x86_64")
            .unwrap();
        assert_eq!(preview_x.installed, None);
        assert_eq!(preview_x.available, Some(sha(new_x)));

        let updated = deploy_local_in(&env, preview, Some(&tools)).unwrap();
        assert_eq!(updated.installed, Some(sha(new_app.as_bytes())));
        assert_eq!(updated.available, updated.installed);
        assert_eq!(fs::read(executable(&live_app)).unwrap(), new_app.as_bytes());
        let app_backup = env.system_apps.join(".nikothine-backups/previous");
        assert_eq!(
            fs::read(executable(&app_backup)).unwrap(),
            old_app.as_bytes()
        );

        let cli = updated.cli.unwrap();
        assert_eq!(cli.installed, Some(sha(new_cli.as_bytes())));
        assert_eq!(cli.available, cli.installed);
        assert_eq!(cli.version.as_deref(), Some("0.2.0"));
        assert_eq!(cli.available_version.as_deref(), Some("0.2.0"));
        assert_eq!(fs::read(&live_cli).unwrap(), new_cli.as_bytes());
        assert_eq!(mode(&live_cli), 0o755);
        let cli_backup = live_cli
            .parent()
            .unwrap()
            .join(".nikothine-backups/previous");
        assert_eq!(fs::read(&cli_backup).unwrap(), old_cli.as_bytes());

        let ids: Vec<_> = updated
            .helpers
            .iter()
            .map(|part| part.id.as_str())
            .collect();
        assert_eq!(ids, vec!["linux-aarch64", "linux-x86_64"]);
        let a = updated
            .helpers
            .iter()
            .find(|part| part.id == "linux-aarch64")
            .unwrap();
        assert_eq!(a.installed, Some(sha(new_a)));
        assert_eq!(a.available, a.installed);
        assert_eq!(fs::read(&live_a).unwrap(), new_a);
        assert_eq!(mode(&live_a), 0o755);
        let a_backup = live_a.parent().unwrap().join(".nikothine-backups/previous");
        assert_eq!(fs::read(&a_backup).unwrap(), old_a);

        let live_x = crate::store::folder_in(&env.home).join("helpers/linux-x86_64/nikothine");
        let x = updated
            .helpers
            .iter()
            .find(|part| part.id == "linux-x86_64")
            .unwrap();
        assert_eq!(x.installed, Some(sha(new_x)));
        assert_eq!(x.available, x.installed);
        assert_eq!(fs::read(&live_x).unwrap(), new_x);
        assert_eq!(mode(&live_x), 0o755);
        assert!(
            !live_x
                .parent()
                .unwrap()
                .join(".nikothine-backups/previous")
                .exists()
        );

        std::thread::sleep(std::time::Duration::from_millis(30));
        write_bytes(&build_a, clean("newer-a\n", "0.2.0", 2).as_bytes());
        let stale = inspect_local_in(&env).unwrap();
        assert!(stale.outdated());
        write_bytes(&build_a, clean("future-a\n", "0.2.0", 3).as_bytes());
        let error = deploy_local_in(&env, stale, Some(&tools)).unwrap_err();
        assert!(error.contains("changed"), "{error}");
        assert_eq!(fs::read(&live_a).unwrap(), new_a);
    }

    #[test]
    fn bad_cli_handshake_and_broken_source_leave_live_files_intact() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let env = local_env(root);
        up_to_date_app(&env);
        let live = env.home.join(".local/bin/nikothine");
        let old = cli_script("old", "0.1.0");
        write_executable(&live, &old);
        let backup = live.parent().unwrap().join(".nikothine-backups/previous");
        let source = env.build_root.join("target/release/nikothine");
        std::thread::sleep(std::time::Duration::from_millis(30));
        let bad = "#!/bin/sh\nif [ \"$1\" = --version ]; then echo nikothine-cli 0.9.0; exit 0; fi\necho nope\n";
        write_executable(&source, &clean(bad, "0.9.0", 1));

        let preview = inspect_local_in(&env).unwrap();
        let error = deploy_local_in(&env, preview, None).unwrap_err();
        assert!(
            error.contains("failed") || error.contains("could not"),
            "{error}"
        );
        assert_eq!(fs::read(&live).unwrap(), old.as_bytes());
        assert!(!backup.exists());

        std::thread::sleep(std::time::Duration::from_millis(30));
        let sneaky = "#!/bin/sh\nif [ \"$1\" = --version ]; then echo nikothine-cli 0.9.1; exit 0; fi\nif [ \"$1\" = machine ]; then\n  case \"$0\" in */target/release/nikothine) echo nikothine/1 ;; *) echo bad ;; esac\n  exit 0\nfi\necho nope\n";
        write_executable(&source, &clean(sneaky, "0.9.1", 2));

        let preview = inspect_local_in(&env).unwrap();
        let error = deploy_local_in(&env, preview, None).unwrap_err();
        assert!(
            error.contains("failed") || error.contains("could not"),
            "{error}"
        );
        assert_eq!(fs::read(&live).unwrap(), old.as_bytes());
        assert!(!backup.exists());
        let after = inspect_local_in(&env).unwrap();
        assert_eq!(after.cli.unwrap().installed, Some(sha(old.as_bytes())));
    }

    #[test]
    fn local_update_swaps_keeps_backup_and_rejects_stale_or_broken_builds() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let env = local_env(root);
        let tools = fake_tools(root);
        let live = env.system_apps.join("nikothine.app");
        let built = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let old = app_script("old");
        let new = clean(&app_script("new"), "0.2.0", 1);
        write_app(&live, &old, "0.1.0");
        std::thread::sleep(std::time::Duration::from_millis(30));
        write_app(&built, &new, "0.2.0");

        let preview = inspect_local_in(&env).unwrap();
        let updated = deploy_local_in(&env, preview, Some(&tools)).unwrap();
        assert_eq!(
            updated.installed,
            Some(crate::hash::sha256_hex(new.as_bytes()))
        );
        assert_eq!(updated.available, updated.installed);
        assert_eq!(
            fs::read(executable(&live)).unwrap(),
            new.as_bytes().to_vec()
        );
        let backup = env.system_apps.join(".nikothine-backups/previous");
        assert_eq!(
            fs::read(executable(&backup)).unwrap(),
            old.as_bytes().to_vec()
        );

        let latest = clean(&app_script("latest"), "0.2.0", 2);
        let future = clean(&app_script("future"), "0.2.0", 3);
        fs::write(executable(&built), &latest).unwrap();
        let stale = inspect_local_in(&env).unwrap();
        fs::write(executable(&built), &future).unwrap();
        let error = deploy_local_in(&env, stale, Some(&tools)).unwrap_err();
        assert!(error.contains("changed"), "{error}");
        assert_eq!(
            fs::read(executable(&live)).unwrap(),
            new.as_bytes().to_vec()
        );

        let broken = clean("#!/bin/sh\necho stale\n", "0.2.0", 4);
        fs::write(executable(&built), broken).unwrap();
        let preview = inspect_local_in(&env).unwrap();
        let error = deploy_local_in(&env, preview, Some(&tools)).unwrap_err();
        assert!(error.contains("failed"), "{error}");
        assert_eq!(
            fs::read(executable(&live)).unwrap(),
            new.as_bytes().to_vec()
        );
        assert!(!env.system_apps.join(".nikothine-backups/lock").exists());
    }

    #[test]
    fn only_newer_clean_checkout_builds_are_offered() {
        let temp = tempfile::tempdir().unwrap();
        let mut env = local_env(temp.path());
        let live = env.system_apps.join("nikothine.app");
        let built = env
            .build_root
            .join("target/release/bundle/macos/nikothine.app");
        let cli = env.home.join(".cargo/bin/nikothine");
        let built_cli = env.build_root.join("target/release/nikothine");
        let helper = helper_installed(&env, "linux-aarch64");
        let built_helper = env
            .build_root
            .join("target/aarch64-unknown-linux-musl/release/nikothine");
        let have = clean(&cli_script("have", &stamp("0.2.0", 5)), "0.2.0", 5);
        write_app(&live, &have, "0.2.0");
        write_executable(&cli, &have);
        write_executable(&helper, &have);
        let put = |body: &str| {
            write_app(&built, body, "0.2.0");
            write_executable(&built_cli, body);
            write_executable(&built_helper, body);
        };
        let chosen = |env: &LocalEnv| {
            [
                latest_app_in(env).unwrap() == built,
                latest_cli_in(env, &cli).unwrap() == built_cli,
                latest_helper_in(env, "linux-aarch64").unwrap() == built_helper,
            ]
        };
        let body = cli_script("other", "0.3.0");
        let rebuilt = clean(&body, "0.2.0", 5).replace(".1005;", ".9000;");
        for refused in [
            body.clone(),
            format!("{body}# nikothine-build:{};\n", stamp("0.3.0", 6)),
            format!("{body}{}", records("0.3.0", 6, "dirty")),
            format!("{body}{}", records("0.3.0", 6, "unknown")),
            clean(&body, "0.2.0", 4),
            clean(&body, "0.1.0", 9),
            rebuilt,
        ] {
            put(&refused);
            assert_eq!(chosen(&env), [false; 3], "{refused}");
            assert!(!inspect_local_in(&env).unwrap().outdated());
        }
        put(&clean(&body, "0.2.0", 6));
        assert_eq!(chosen(&env), [true; 3]);

        // An app opened from the checkout follows the same rule.
        put(&format!("{body}{}", records("0.3.0", 6, "dirty")));
        env.running_app = Some(built.clone());
        env.running_exe = Some(executable(&built));
        assert_eq!(chosen(&env), [false; 3]);

        // Named builds are always offered.
        let named = temp.path().join("named");
        write_executable(&named.join("linux-aarch64/nikothine"), &body);
        env.override_app = Some(built.clone());
        env.override_cli = Some(built_cli.clone());
        env.override_helpers = Some(named.clone());
        assert_eq!(latest_app_in(&env).unwrap(), built);
        assert_eq!(latest_cli_in(&env, &cli).unwrap(), built_cli);
        assert_eq!(
            latest_helper_in(&env, "linux-aarch64").unwrap(),
            named.join("linux-aarch64/nikothine")
        );

        // With nothing installed, other machines can still be served.
        env.override_app = None;
        env.override_cli = None;
        env.override_helpers = None;
        fs::remove_dir_all(&live).unwrap();
        fs::remove_file(&helper).unwrap();
        assert_eq!(latest_app_in(&env).unwrap(), built);
        assert_eq!(latest_helper_in(&env, "linux-aarch64"), None);
        put(&clean(&body, "0.2.0", 6));
        assert_eq!(latest_helper_in(&env, "linux-aarch64"), Some(built_helper));
    }

    #[test]
    fn update_restore_remove_and_reject_stale_or_broken_builds() {
        let home = tempfile::tempdir().unwrap();
        let home = home.path();
        let live = home.join(".local/bin/nikothine");
        let run = |args: &str, bytes: &[u8]| {
            let mut child = Command::new("/bin/sh")
                .env("HOME", home)
                .args([
                    "-c",
                    &script(args)
                        .replace("os=$(uname -s)", "os=Linux")
                        .replace("sum=$(sha256sum", "sum=$(shasum -a 256"),
                ])
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            child.stdin.take().unwrap().write_all(bytes).unwrap();
            child.wait().unwrap().success()
        };
        let first = b"#!/bin/sh\necho nikothine/1\n";
        let next = b"#!/bin/sh\necho nikothine/1\nexit 0\n";
        let broken = b"#!/bin/sh\necho stale\n";
        let hash = |b: &[u8]| crate::hash::sha256_hex(b);
        let (a, b) = (hash(first), hash(next));
        assert!(run(&format!("install missing missing {a}"), first));
        assert!(!run(&format!("install missing missing {b}"), next));
        assert!(!run(
            &format!("install {a} missing {}", hash(broken)),
            broken
        ));
        assert_eq!(fs::read(&live).unwrap(), first);
        assert!(run(&format!("install {a} missing {b}"), next));
        assert_eq!(fs::read(&live).unwrap(), next);
        assert!(run(&format!("rollback {b} {a} {a}"), &[]));
        assert_eq!(fs::read(&live).unwrap(), first);
        assert!(run(&format!("uninstall {a} {b} missing"), &[]));
        assert!(!live.exists());
        assert!(run(&format!("rollback missing {a} {a}"), &[]));
        assert_eq!(fs::read(live).unwrap(), first);
    }

    fn macho(arch: &str, body: &str) -> Vec<u8> {
        let cpu: u32 = if arch == "x86_64" {
            0x0100_0007
        } else {
            0x0100_000c
        };
        let mut bytes = vec![0xcf, 0xfa, 0xed, 0xfe];
        bytes.extend(cpu.to_le_bytes());
        bytes.extend(body.bytes());
        bytes
    }

    fn write_macho(app: &Path, arch: &str, body: &str) {
        write_app(app, "", "1.0.0");
        fs::write(executable(app), macho(arch, body)).unwrap();
    }

    #[test]
    fn other_macs_get_a_build_for_their_processor() {
        let temp = tempfile::tempdir().unwrap();
        let mut env = local_env(temp.path());
        let (here, there) = if env::consts::ARCH == "x86_64" {
            ("x86_64", "aarch64")
        } else {
            ("aarch64", "x86_64")
        };
        let live = env.system_apps.join("nikothine.app");
        write_macho(&live, here, &clean("", "1.1.0", 2));
        let now = stamp("1.1.0", 2);
        assert_eq!(mac_arches(&executable(&live)), [here]);
        assert_eq!(mac_offer(&env, here, &now), Ok(Offer::Built(live.clone())));

        // A source build explains, or uses a cross build from the checkout.
        let why = mac_offer(&env, there, &now).unwrap_err();
        assert!(
            why.contains(mac_name(there)) && why.contains("install.sh"),
            "{why}"
        );
        let cross = env.build_root.join(format!(
            "target/{there}-apple-darwin/release/bundle/macos/nikothine.app"
        ));
        write_macho(&cross, there, &clean("", "1.1.0", 2));
        assert_eq!(
            mac_offer(&env, there, &now),
            Ok(Offer::Built(cross.clone()))
        );
        fs::remove_dir_all(&cross).unwrap();

        // A release build offers the same release and downloads it later.
        env.released = true;
        env.build_root = PathBuf::new();
        let later = Offer::Pending {
            arch: there,
            version: now.clone(),
        };
        assert_eq!(mac_offer(&env, there, &now).unwrap(), later);
        let kept = other_app(&env.home, there);
        write_macho(&kept, there, &clean("", "1.0.0", 1));
        assert_eq!(mac_offer(&env, there, &now).unwrap(), later);
        write_macho(&kept, there, &clean("", "1.1.0", 2));
        assert_eq!(mac_offer(&env, there, &now), Ok(Offer::Built(kept)));

        assert_eq!(
            pending(&now, Some("abc"), Some(&now)).as_deref(),
            Some("abc")
        );
        let token = format!("release:{now}");
        assert_eq!(pending(&now, None, None), Some(token.clone()));
        assert_eq!(
            pending(&now, Some("abc"), Some(&stamp("1.0.0", 1))),
            Some(token)
        );

        // A universal app serves both.
        let mut fat = vec![0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 2];
        for cpu in [0x0100_0007u32, 0x0100_000c] {
            fat.extend(cpu.to_be_bytes());
            fat.extend([0; 16]);
        }
        fs::write(executable(&live), fat).unwrap();
        assert!(app_fits(&live, here) && app_fits(&live, there));
    }

    #[test]
    fn rejects_shell_destinations() {
        for host in ["", "-V", "a@-p", "a b", "a;id", "$(id)", "host:22"] {
            assert!(valid_destination(host, None).is_err());
        }
        assert!(valid_destination("mini", None).is_ok());
        assert!(valid_destination("user@2001:db8::1", Some(2222)).is_ok());
    }
}
