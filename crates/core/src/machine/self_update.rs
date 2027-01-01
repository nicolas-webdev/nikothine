//! Updates nikothine on this Mac from the newest commit of its source repository,
//! or from signed releases when the build or `update.json` says so.
//! The repository comes from the build or from a private config file. Callers only
//! name the commit that was reviewed. Remote machines are never touched.
use std::env;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::{
    Local, LocalEnv, Part, app_hash, app_ready, app_version, apply_local_in, build_epoch,
    check_upgrade, cli_installed_path, cli_version, embedded_version, executable, executable_file,
    file_hash, installed_target, machine_handshake, release, same_path, verify_local_updates,
};

include!("source_url.rs");

#[path = "release_archive.rs"]
mod archive;
#[path = "self_update_helpers.rs"]
mod helpers;
#[doc(hidden)]
#[path = "release_manifest.rs"]
pub mod manifest;
#[path = "self_update_restart.rs"]
mod restart;
#[path = "self_update_rollback.rs"]
mod rollback;
#[path = "self_update_release.rs"]
mod signed;

use helpers::Helper;
pub use restart::{app_running, relaunch_after_exit, restart_app};
pub use rollback::{Rollback, RollbackPart, RolledBack, roll_back, rollback_preview};
pub(super) use rollback::{clean_build, remember_update, skipped};
pub use signed::Release;
pub(super) use signed::{fetch_helper, fetch_mac_app};

/// `<commit>:<clean|dirty|unknown>`, beside the version record that older builds parse.
pub(super) const SOURCE_RECORD: &str = concat!("nikothine-source:", env!("NIKOTHINE_SOURCE"), ";");
const REPOSITORY: &str = env!("NIKOTHINE_REPOSITORY");
const BRANCH: &str = env!("NIKOTHINE_BRANCH");
const BUILT_CHANNEL: &str = env!("NIKOTHINE_BUILT_CHANNEL");
/// The repository that publishes releases of this build, and its website.
const PROJECT: &str = env!("NIKOTHINE_PROJECT");
const SITE: &str = env!("NIKOTHINE_SITE");
const CONFIG: &str = if cfg!(target_os = "macos") {
    "Library/Application Support/nikothine/update.json"
} else {
    ".local/share/nikothine/update.json"
};
const BUSY: &str = "Another nikothine update is already running.";

const CHECK_LIMIT: Duration = Duration::from_secs(20);
const FETCH_LIMIT: Duration = Duration::from_secs(300);
const GIT_LIMIT: Duration = Duration::from_secs(60);
const DEPS_LIMIT: Duration = Duration::from_secs(15 * 60);
const BUILD_LIMIT: Duration = Duration::from_secs(90 * 60);

/// Variables that would point Git or the build somewhere else.
const FOREIGN: &[&str] = &[
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_NAMESPACE",
    "GIT_PREFIX",
    "GIT_CONFIG_PARAMETERS",
    "CARGO",
    "CARGO_MANIFEST_DIR",
    "CARGO_BUILD_TARGET",
    "CARGO_BUILD_TARGET_DIR",
    "CARGO_TARGET_DIR",
    "RUSTFLAGS",
    "CARGO_ENCODED_RUSTFLAGS",
    "TAURI_CONFIG",
    "SOURCE_DATE_EPOCH",
    "NIKOTHINE_CHANNEL",
    "NIKOTHINE_RELEASE_REPOSITORY",
    "GITHUB_ACTIONS",
    "NIKOTHINE_SIGNING_KEY",
    "NODE_ENV",
    "NIKOTHINE_APP",
    "NIKOTHINE_CLI",
    "NIKOTHINE_HELPERS",
];

/// Where updates come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    /// Signed releases.
    Release,
    /// The newest commit of a branch, built here.
    Source,
}

use Channel as Kind;

fn built_channel() -> Channel {
    if BUILT_CHANNEL == "release" {
        Channel::Release
    } else {
        Channel::Source
    }
}

/// The address of the installer of this build's releases.
pub(super) fn installer() -> String {
    format!("{PROJECT}/releases/latest/download/install.sh")
}

/// The channel in use on this machine. An unreadable config counts as unset here
/// and is reported by the next check.
pub fn channel() -> Channel {
    env::home_dir()
        .and_then(|home| config(&home).ok())
        .and_then(|c| c.channel)
        .unwrap_or_else(built_channel)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    UpToDate,
    Available,
    /// The installed build is newer than the branch. It is never replaced.
    Ahead,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Check {
    pub state: State,
    pub current: Option<String>,
    pub dirty: bool,
    /// The full commit at the tip of the branch.
    pub latest: String,
    pub repository: String,
    pub branch: String,
    /// Why replacing the installed build needs an extra confirmation.
    pub guards: Vec<String>,
    /// The user rolled back from this commit. It installs only when asked for.
    pub skipped: bool,
    /// Linux helpers on this Mac that an install of `latest` would rebuild.
    pub helpers: Vec<String>,
    /// Set on the release channel. `latest` is then the commit of that release.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release: Option<Release>,
}

impl Check {
    /// Whether to point this update out without being asked.
    pub fn offered(&self) -> bool {
        self.state == State::Available && !self.skipped
    }

    /// Whether `latest` can be installed: an update, or only the helpers left behind.
    pub fn installable(&self) -> bool {
        self.state == State::Available
            || (self.state == State::UpToDate && !self.helpers.is_empty())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Fetch,
    Checkout,
    Dependencies,
    BuildCli,
    BuildApp,
    BuildHelpers,
    Verify,
    Install,
    Done,
    Download,
    VerifyDownload,
}

impl Stage {
    pub fn label(self) -> &'static str {
        match self {
            Stage::Fetch => "Fetching the source",
            Stage::Checkout => "Checking out the reviewed commit",
            Stage::Dependencies => "Installing dependencies",
            Stage::BuildCli => "Building the command-line tool",
            Stage::BuildApp => "Building the app",
            Stage::BuildHelpers => "Building the Linux helpers",
            Stage::Verify => "Verifying the build",
            Stage::Install => "Installing",
            Stage::Done => "Updated",
            Stage::Download => "Downloading",
            Stage::VerifyDownload => "Verifying the download",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Installed {
    pub commit: String,
    pub version: String,
    pub app: String,
    pub cli: String,
    pub app_updated: bool,
    pub cli_updated: bool,
    /// Paths of the Linux helpers that were replaced.
    pub helpers_updated: Vec<String>,
    /// Why Linux helpers were left as they were, and what to do about it.
    pub helpers_skipped: Option<String>,
    /// The running app is the one that was replaced.
    pub restart: bool,
    pub log: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Current {
    pub version: Option<String>,
    pub dirty: bool,
    pub log: String,
    /// Set on the release channel only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel: Option<Channel>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Config {
    repository: Option<String>,
    branch: Option<String>,
    channel: Option<Channel>,
}

#[derive(Debug, Clone, PartialEq)]
struct Build {
    version: Option<String>,
    commit: Option<String>,
    dirty: bool,
}

fn full_commit(value: &str) -> bool {
    matches!(value.len(), 40 | 64)
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn short(commit: &str) -> &str {
    commit.get(..12).unwrap_or(commit)
}

fn version_commit(version: &str) -> Option<&str> {
    let commit = version.split_once("+git.")?.1.split('.').next()?;
    (commit.len() == 12
        && commit
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
    .then_some(commit)
}

fn same_commit(a: &str, b: &str) -> bool {
    a.len() >= 12 && b.len() >= 12 && (a.starts_with(b) || b.starts_with(a))
}

impl Build {
    fn new(version: Option<String>, source: Option<(&str, &str)>) -> Self {
        let mut commit = version
            .as_deref()
            .and_then(version_commit)
            .map(str::to_owned);
        let mut dirty = false;
        if let (Some(known), Some((full, state))) = (&commit, source)
            && full_commit(full)
            && same_commit(known, full)
        {
            commit = Some(full.to_owned());
            dirty = state != "clean";
        }
        Build {
            version,
            commit,
            dirty,
        }
    }

    fn running() -> Self {
        Self::new(
            Some(super::super::BUILD_VERSION.into()),
            env!("NIKOTHINE_SOURCE").split_once(':'),
        )
    }

    fn read(exe: &Path, version: Option<String>) -> Self {
        static RECORD: std::sync::LazyLock<regex::bytes::Regex> = std::sync::LazyLock::new(|| {
            regex::bytes::Regex::new(
                r"nikothine-source:([0-9a-f]{40}|[0-9a-f]{64}|unknown):(clean|dirty|unknown);",
            )
            .unwrap()
        });
        let bytes = fs::read(exe).unwrap_or_default();
        // Using the record here keeps it in the binary.
        if memchr::memmem::find(&bytes, SOURCE_RECORD.as_bytes()).is_some() {
            return Self::new(version, env!("NIKOTHINE_SOURCE").split_once(':'));
        }
        let found = RECORD.captures(&bytes).and_then(|c| {
            Some((
                std::str::from_utf8(c.get(1)?.as_bytes()).ok()?,
                std::str::from_utf8(c.get(2)?.as_bytes()).ok()?,
            ))
        });
        Self::new(version, found)
    }

    fn is(&self, commit: &str) -> bool {
        self.commit
            .as_deref()
            .is_some_and(|c| same_commit(c, commit))
    }
}

#[derive(Debug, Clone, PartialEq)]
struct Piece {
    label: &'static str,
    path: PathBuf,
    hash: Option<String>,
    build: Option<Build>,
}

#[derive(Debug, Clone, PartialEq)]
struct Installation {
    app: Piece,
    cli: Piece,
    helpers: Vec<Helper>,
}

struct Updater {
    env: LocalEnv,
    repository: String,
    branch: String,
    bins: Vec<PathBuf>,
    running: Build,
    /// Stand-ins for the install script in tests.
    tools: Option<PathBuf>,
    isolated: bool,
    /// Set when updates come from signed releases.
    channel: Option<signed::Channel>,
}

pub(super) fn cache(home: &Path) -> PathBuf {
    home.join(if cfg!(target_os = "macos") {
        "Library/Caches/nikothine"
    } else {
        ".cache/nikothine"
    })
}

fn log_path(home: &Path) -> PathBuf {
    home.join(if cfg!(target_os = "macos") {
        "Library/Logs/nikothine/update.log"
    } else {
        ".local/state/nikothine/update.log"
    })
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn valid_branch(branch: &str) -> bool {
    branch.len() <= 200
        && branch.starts_with(|c: char| c.is_ascii_alphanumeric())
        && branch
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
        && !branch.contains("..")
        && !branch.contains("//")
        && !branch.ends_with(['/', '.'])
        && !branch.ends_with(".lock")
}

fn config(home: &Path) -> Result<Config, String> {
    let path = crate::store::folder_in(home).join("update.json");
    let shown = format!("~/{CONFIG}");
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(_) => Err(format!("Could not read {shown}.")),
        Ok(meta) => {
            if !meta.is_file() || meta.len() > 8192 || meta.permissions().mode() & 0o022 != 0 {
                return Err(format!(
                    "{shown} must be a small regular file that only you can write."
                ));
            }
            let bytes = fs::read(&path).map_err(|_| format!("Could not read {shown}."))?;
            serde_json::from_slice(&bytes).map_err(|_| {
                format!("{shown} is not valid. It takes \"repository\", \"branch\" and \"channel\" (\"release\" or \"source\").")
            })
        }
    }
}

fn source(home: &Path, repository: &str, branch: &str) -> Result<(String, String), String> {
    let shown = format!("~/{CONFIG}");
    let config = config(home)?;
    let repository = config.repository.as_deref().unwrap_or(repository);
    if repository.is_empty() {
        return Err(format!(
            "This build does not know its source repository. Set \"repository\" in {shown}."
        ));
    }
    let repository = clean_source_url(repository).ok_or_else(|| {
        format!("The repository in {shown} must be an https, ssh or local Git address.")
    })?;
    let branch = config.branch.unwrap_or_else(|| branch.to_owned());
    if !valid_branch(&branch) {
        return Err(format!("The branch in {shown} is not a valid branch name."));
    }
    Ok((repository, branch))
}

/// Folders that hold build tools, also when the Finder started the app with a short PATH.
fn tool_dirs(home: &Path, inherited: Vec<PathBuf>) -> Vec<PathBuf> {
    const SYSTEM: [&str; 4] = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut add = |dir: PathBuf| {
        if dir.is_absolute() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    };
    let system = |dir: &Path| SYSTEM.iter().any(|s| dir == Path::new(s));
    for dir in inherited.into_iter().filter(|d| !system(d)) {
        add(dir);
    }
    for (var, sub) in [
        ("CARGO_HOME", "bin"),
        ("PNPM_HOME", "bin"),
        ("PNPM_HOME", ""),
    ] {
        if let Some(base) = env::var_os(var) {
            add(PathBuf::from(base).join(sub));
        }
    }
    for dir in [
        ".cargo/bin",
        "Library/pnpm/bin",
        "Library/pnpm",
        ".local/share/pnpm",
        ".local/bin",
        ".volta/bin",
        ".local/share/mise/shims",
        ".asdf/shims",
        ".local/share/fnm/aliases/default/bin",
        "Library/Application Support/fnm/aliases/default/bin",
        ".nodenv/shims",
        ".nix-profile/bin",
    ] {
        add(home.join(dir));
    }
    for dir in [
        "/opt/homebrew/bin",
        "/opt/homebrew/opt/rustup/bin",
        "/usr/local/bin",
        "/usr/local/opt/rustup/bin",
        "/opt/local/bin",
    ] {
        add(dir.into());
    }
    for dir in SYSTEM {
        add(dir.into());
    }
    dirs
}

fn private_dir(dir: &Path) -> Result<(), String> {
    if fs::symlink_metadata(dir).is_ok_and(|m| !m.is_dir()) {
        return Err(format!("{} is not a regular folder.", dir.display()));
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(|_| format!("Could not create {}.", dir.display()))
}

fn private_file(path: &Path, truncate: bool) -> Result<File, String> {
    if fs::symlink_metadata(path).is_ok_and(|m| !m.is_file()) {
        return Err(format!("{} is not a regular file.", path.display()));
    }
    OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(truncate)
        .mode(0o600)
        .open(path)
        .map_err(|_| format!("Could not open {}.", path.display()))
}

struct Lock(File);

impl Lock {
    fn take(home: &Path) -> Result<Self, String> {
        let dir = cache(home);
        private_dir(&dir)?;
        let file = private_file(&dir.join("update.lock"), false)?;
        match file.try_lock() {
            Ok(()) => Ok(Lock(file)),
            Err(fs::TryLockError::WouldBlock) => Err(BUSY.into()),
            Err(_) => Err("Could not lock the update folder.".into()),
        }
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        // A child forked at this moment may briefly share the descriptor.
        let _ = self.0.unlock();
    }
}

struct Ran {
    code: Option<i32>,
    out: String,
    err: String,
}

impl Ran {
    fn ok(&self) -> bool {
        self.code == Some(0)
    }
}

fn collect(from: Option<impl std::io::Read + Send + 'static>) -> std::sync::mpsc::Receiver<String> {
    let (done, result) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut from) = from {
            let _ = from.read_to_end(&mut bytes);
        }
        let _ = done.send(String::from_utf8_lossy(&bytes).into_owned());
    });
    result
}

fn end(child: &mut std::process::Child, group: bool) {
    let pid = rustix::process::Pid::from_child(child);
    let signal = |signal| {
        if group {
            let _ = rustix::process::kill_process_group(pid, signal);
        } else {
            let _ = rustix::process::kill_process(pid, signal);
        }
    };
    signal(rustix::process::Signal::TERM);
    std::thread::sleep(Duration::from_millis(300));
    signal(rustix::process::Signal::KILL);
    let _ = child.kill();
    let _ = child.wait();
}

fn run(
    command: &mut Command,
    name: &str,
    limit: Duration,
    group: bool,
    stop: Option<&AtomicBool>,
) -> Result<Ran, String> {
    if group {
        command.process_group(0);
    }
    let mut child = command
        .stdin(Stdio::null())
        .spawn()
        .map_err(|_| format!("Could not start {name}."))?;
    let out = collect(child.stdout.take());
    let err = collect(child.stderr.take());
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|_| format!("Lost track of {name}."))?
        {
            break status;
        }
        if stop.is_some_and(|s| s.load(Ordering::Relaxed)) {
            end(&mut child, group);
            return Err("The update was stopped.".into());
        }
        if start.elapsed() > limit {
            end(&mut child, group);
            let wait = if limit.as_secs() >= 120 {
                format!("{} minutes", limit.as_secs() / 60)
            } else {
                format!("{} seconds", limit.as_secs())
            };
            return Err(format!("{name} did not finish in {wait}."));
        }
        std::thread::sleep(Duration::from_millis(15));
    };
    let read = |r: std::sync::mpsc::Receiver<String>| {
        r.recv_timeout(Duration::from_secs(2)).unwrap_or_default()
    };
    Ok(Ran {
        code: status.code(),
        out: read(out),
        err: read(err),
    })
}

fn last_line(text: &str) -> String {
    text.lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("no details given")
        .chars()
        .take(300)
        .collect()
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

struct Log(Option<File>);

impl Log {
    fn line(&mut self, line: &str) {
        if let Some(file) = &mut self.0 {
            let _ = writeln!(file, "{line}");
        }
    }
}

impl Updater {
    fn current() -> Result<Self, String> {
        let home = env::home_dir().ok_or("Home folder not found.")?;
        if config(&home)?.channel.unwrap_or_else(built_channel) == Channel::Release {
            let env = local_env()?;
            // A source build from a local folder has no address that serves releases.
            let known = if signed::web_address(REPOSITORY).is_some() {
                REPOSITORY
            } else {
                PROJECT
            };
            let (repository, _) = source(&env.home, known, BRANCH)?;
            return Self::for_release(env, &repository);
        }
        let env = local_env()?;
        let (repository, branch) = source(&env.home, REPOSITORY, BRANCH)?;
        let inherited = crate::Env::current().map_err(|e| e.to_string())?.bin_dirs;
        let bins = tool_dirs(&env.home, inherited);
        Ok(Updater {
            env,
            repository,
            branch,
            bins,
            running: Build::running(),
            tools: None,
            isolated: false,
            channel: None,
        })
    }

    fn clone_dir(&self) -> PathBuf {
        cache(&self.env.home).join("source")
    }

    fn find(&self, name: &str) -> Option<PathBuf> {
        self.bins.iter().map(|d| d.join(name)).find(|p| {
            fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
    }

    fn tool(&self, name: &str) -> Result<PathBuf, String> {
        self.find(name).ok_or_else(|| {
            format!("`{name}` was not found. Install it to update nikothine from source.")
        })
    }

    fn path_var(&self) -> Result<OsString, String> {
        env::join_paths(&self.bins).map_err(|_| "A folder in PATH has an invalid name.".into())
    }

    fn command(&self, program: &Path, dir: &Path) -> Result<Command, String> {
        let mut command = Command::new(program);
        for var in FOREIGN {
            command.env_remove(var);
        }
        command
            .current_dir(dir)
            .env("HOME", &self.env.home)
            .env("PATH", self.path_var()?)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("NO_COLOR", "1");
        Ok(command)
    }

    fn git_command(&self, dir: &Path) -> Result<Command, String> {
        let mut command = self.command(&self.tool("git")?, dir)?;
        command
            .env("GIT_ASKPASS", "")
            .env("SSH_ASKPASS_REQUIRE", "never")
            .env("GCM_INTERACTIVE", "never")
            .env("GH_PROMPT_DISABLED", "1")
            .env("GIT_ALLOW_PROTOCOL", "https:ssh:file")
            .env("GIT_CEILING_DIRECTORIES", dir.parent().unwrap_or(dir))
            .env("LC_ALL", "C")
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "core.fsmonitor=false",
            ])
            .args([
                "-c",
                "advice.detachedHead=false",
                "-c",
                "gc.autoDetach=false",
            ])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if self.isolated {
            command
                .env("GIT_CONFIG_NOSYSTEM", "1")
                .env("GIT_CONFIG_GLOBAL", "/dev/null");
        }
        Ok(command)
    }

    /// A Git command that talks to the remote and never asks for anything.
    fn remote_command(&self, dir: &Path) -> Result<Command, String> {
        let mut command = self.git_command(dir)?;
        if self.repository.starts_with("https://github.com/")
            && let Some(gh) = self.find("gh")
            && let Some(gh) = gh.to_str()
            && !gh.contains('\'')
        {
            // After the helpers already configured, so either sign-in works.
            command.arg("-c").arg(format!(
                "credential.https://github.com.helper=!'{gh}' auth git-credential"
            ));
        }
        if env::var_os("GIT_SSH_COMMAND").is_none() && env::var_os("GIT_SSH").is_none() {
            let configured = self.git(dir, &["config", "--get", "core.sshCommand"])?;
            if configured.out.trim().is_empty() {
                command.env(
                    "GIT_SSH_COMMAND",
                    "ssh -o BatchMode=yes -o ConnectTimeout=15",
                );
            }
        }
        Ok(command)
    }

    fn git(&self, dir: &Path, args: &[&str]) -> Result<Ran, String> {
        run(
            self.git_command(dir)?.args(args),
            "git",
            GIT_LIMIT,
            true,
            None,
        )
    }

    fn git_ok(&self, args: &[&str], log: &mut Log) -> Result<String, String> {
        let ran = self.git(&self.clone_dir(), args)?;
        if ran.ok() {
            return Ok(ran.out.trim().to_owned());
        }
        log.line(&format!("$ git {}\n{}", args.join(" "), ran.err));
        Err(format!("git {} failed: {}", args[0], last_line(&ran.err)))
    }

    fn unreachable(&self, ran: &Ran) -> String {
        format!(
            "Could not reach {}. Check your connection and Git access (`gh auth login`). {}",
            self.repository,
            last_line(&ran.err)
        )
    }

    fn remote_tip(&self) -> Result<String, String> {
        let wanted = format!("refs/heads/{}", self.branch);
        let mut command = self.remote_command(&self.env.home)?;
        command.args(["ls-remote", "--heads", "--", &self.repository, &wanted]);
        let ran = run(&mut command, "The update check", CHECK_LIMIT, true, None)?;
        if !ran.ok() {
            return Err(self.unreachable(&ran));
        }
        ran.out
            .lines()
            .filter_map(|l| l.split_once('\t'))
            .find(|(commit, name)| *name == wanted && full_commit(commit))
            .map(|(commit, _)| commit.to_owned())
            .ok_or_else(|| format!("{} has no branch {}.", self.repository, self.branch))
    }

    /// Brings the private clone up to date and returns the tip of the branch.
    fn fetch(&self, log: &mut Log, stop: Option<&AtomicBool>) -> Result<String, String> {
        let dir = self.clone_dir();
        private_dir(&dir)?;
        let git_dir = dir.join(".git");
        match fs::symlink_metadata(&git_dir) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => {
                return Err(format!(
                    "{} belongs to another checkout. Move it away to continue.",
                    dir.display()
                ));
            }
            Err(_) => {
                self.git_ok(&["init", "--quiet", "--template="], log)?;
            }
        }
        // Only this updater uses the clone, and it holds the lock.
        for stale in ["index.lock", "shallow.lock", "config.lock", "HEAD.lock"] {
            let _ = fs::remove_file(git_dir.join(stale));
        }
        // The built app records this as its own source.
        self.git_ok(&["config", "remote.origin.url", &self.repository], log)?;
        let tracking = format!("refs/remotes/origin/{}", self.branch);
        let spec = format!("+refs/heads/{}:{tracking}", self.branch);
        self.git_ok(&["config", "remote.origin.fetch", &spec], log)?;
        log.line(&format!("$ git fetch origin {spec}"));
        let mut command = self.remote_command(&dir)?;
        command.args([
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-recurse-submodules",
            "origin",
        ]);
        let ran = run(&mut command, "Fetching the source", FETCH_LIMIT, true, stop)?;
        log.line(ran.err.trim_end());
        if !ran.ok() {
            return Err(self.unreachable(&ran));
        }
        let tip = self.git_ok(
            &["rev-parse", "--verify", &format!("{tracking}^{{commit}}")],
            log,
        )?;
        if !full_commit(&tip) {
            return Err("Git returned an unexpected commit.".into());
        }
        Ok(tip)
    }

    fn resolve(&self, commit: &str) -> Result<Option<String>, String> {
        let ran = self.git(
            &self.clone_dir(),
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                &format!("{commit}^{{commit}}"),
            ],
        )?;
        Ok(ran.ok().then(|| ran.out.trim().to_owned()))
    }

    fn ancestor(&self, older: &str, newer: &str) -> Result<bool, String> {
        let ran = self.git(
            &self.clone_dir(),
            &["merge-base", "--is-ancestor", older, newer],
        )?;
        match ran.code {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(format!(
                "Could not compare commits: {}",
                last_line(&ran.err)
            )),
        }
    }

    fn installation(&self) -> Result<Installation, String> {
        installation(&self.env)
    }

    fn compare(&self, installed: &Installation, target: &str) -> Result<Check, String> {
        let shown = shown_build(installed, &self.running);
        let mut check = Check {
            state: State::UpToDate,
            current: shown.version.clone(),
            dirty: shown.dirty,
            latest: target.to_owned(),
            repository: self.repository.clone(),
            branch: self.branch.clone(),
            guards: Vec::new(),
            skipped: false,
            helpers: installed
                .helpers
                .iter()
                .filter(|h| h.behind(target, shown))
                .map(|h| h.id.to_owned())
                .collect(),
            release: None,
        };
        let pieces = compared(installed, &self.running);
        if pieces.iter().all(|(_, b)| b.is(target)) {
            return Ok(check);
        }
        check.state = State::Available;
        check.skipped = skipped(&self.env.home, target);
        let manifest = self.git(
            &self.clone_dir(),
            &["show", &format!("{target}:Cargo.toml")],
        )?;
        let next = manifest
            .out
            .parse::<toml::Table>()
            .ok()
            .and_then(|t| {
                t.get("workspace")?
                    .get("package")?
                    .get("version")?
                    .as_str()
                    .map(str::to_owned)
            })
            .and_then(|v| release(&v));
        let branch = &self.branch;
        for (label, build) in pieces {
            if build.is(target) {
                continue;
            }
            if let (Some(have), Some(next)) = (build.version.as_deref().and_then(release), next)
                && next < have
            {
                check.state = State::Ahead;
            }
            if build.dirty {
                check
                    .guards
                    .push(format!("{label} was built with uncommitted changes."));
            }
            let Some(commit) = &build.commit else {
                check.guards.push(format!(
                    "{label} does not record which commit it was built from."
                ));
                continue;
            };
            let known = self.resolve(commit)?;
            if let Some(known) = &known {
                if self.ancestor(known, target)? {
                    continue;
                }
                if self.ancestor(target, known)? {
                    check.state = State::Ahead;
                    continue;
                }
            }
            check.guards.push(format!(
                "{label} was built from commit {}, which is not part of {branch}.",
                short(commit)
            ));
        }
        if check.state == State::Ahead {
            check.skipped = false;
            check.helpers.clear();
        }
        Ok(check)
    }

    fn check(&self) -> Result<Check, String> {
        if let Some(channel) = &self.channel {
            return self.check_release(channel);
        }
        let installed = self.installation()?;
        let tip = self.remote_tip()?;
        if compared(&installed, &self.running)
            .iter()
            .all(|(_, b)| b.is(&tip))
        {
            return self.compare(&installed, &tip);
        }
        // Telling an update from a downgrade needs the history.
        let _lock = Lock::take(&self.env.home)?;
        let tip = self.fetch(&mut Log(None), None)?;
        self.compare(&installed, &tip)
    }

    fn install(
        &mut self,
        commit: &str,
        force: bool,
        stop: Option<&AtomicBool>,
        stage: &dyn Fn(Stage),
    ) -> Result<Installed, String> {
        if !full_commit(commit) {
            return Err("Check for updates again before installing.".into());
        }
        let _lock = Lock::take(&self.env.home)?;
        let path = log_path(&self.env.home);
        private_dir(path.parent().unwrap_or(&path))?;
        let mut log = Log(Some(private_file(&path, true)?));
        log.line(&format!(
            "nikothine update to {commit} from {} ({}) at {}",
            self.repository,
            self.branch,
            now()
        ));
        let result = match &self.channel {
            Some(channel) => self.install_release(channel, commit, force, stop, stage, &mut log),
            None => self.install_logged(commit, force, stop, stage, &mut log),
        };
        if let Err(error) = &result {
            log.line(&format!("\nFailed: {error}"));
        }
        result
    }

    fn install_logged(
        &mut self,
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
        enter(log, Stage::Fetch)?;
        let before = self.installation()?;
        writable(&before)?;
        let tip = self.fetch(log, stop)?;
        if self.resolve(commit)?.as_deref() != Some(commit) || !self.ancestor(commit, &tip)? {
            return Err(format!(
                "Commit {} is no longer on {}. Check for updates again.",
                short(commit),
                self.branch
            ));
        }
        let check = self.compare(&before, commit)?;
        match check.state {
            State::UpToDate if check.helpers.is_empty() => {
                return Err("nikothine is already up to date.".into());
            }
            State::Available if !force && check.skipped => {
                return Err(format!(
                    "You rolled back from commit {}. Confirm that you want to install it again.",
                    short(commit)
                ));
            }
            State::Ahead => {
                return Err(format!(
                    "The installed build is newer than {}. nikothine never downgrades.",
                    short(commit)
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
        let only_helpers = check.state == State::UpToDate;
        self.complete_tools();
        if !check.helpers.is_empty() {
            self.complete_cross_tools();
        }
        for name in ["cargo", "pnpm", "node"] {
            if !only_helpers || name == "cargo" {
                self.tool(name)?;
            }
        }

        enter(log, Stage::Checkout)?;
        let dir = self.clone_dir();
        self.git_ok(&["checkout", "--quiet", "--force", "--detach", commit], log)?;
        // Build output and dependencies stay for the next update.
        self.git_ok(
            &["clean", "-fdq", "-e", "/target/", "-e", "node_modules/"],
            log,
        )?;
        if self.git_ok(&["rev-parse", "HEAD"], log)? != commit {
            return Err("The checkout does not match the reviewed commit.".into());
        }

        // The install path refuses an older build time, also for a reused build.
        let newest = [&before.app, &before.cli]
            .iter()
            .filter_map(|p| p.build.as_ref())
            .chain(before.helpers.iter().map(|h| &h.build))
            .filter_map(|b| build_epoch(b.version.as_deref()?))
            .max()
            .unwrap_or(0);
        let stamp = now().max(newest + 1).to_string();
        let target = dir.join("target");
        let build = |args: &[&str], what: &str, limit: Duration, log: &mut Log| {
            log.line(&format!("$ {}", args.join(" ")));
            let program = if args[0].starts_with('/') {
                PathBuf::from(args[0])
            } else {
                self.tool(args[0])?
            };
            let mut command = self.command(&program, &dir)?;
            let sink = || {
                log.0
                    .as_ref()
                    .and_then(|f| f.try_clone().ok())
                    .map_or_else(Stdio::null, Stdio::from)
            };
            command
                .args(&args[1..])
                .env("CARGO_TARGET_DIR", &target)
                .env("CARGO_TERM_COLOR", "never")
                .env("SOURCE_DATE_EPOCH", &stamp)
                .stdout(sink())
                .stderr(sink());
            if args.get(1) == Some(&"install") {
                // pnpm then fails instead of asking.
                command.env("CI", "true");
            }
            // In a terminal the build shares its group, so Ctrl-C ends both.
            let ran = run(&mut command, what, limit, stop.is_some(), stop)?;
            if ran.ok() {
                Ok(())
            } else {
                Err(format!("{what} failed. See the log for details."))
            }
        };
        let wanted_helpers: Vec<&Helper> = before
            .helpers
            .iter()
            .filter(|h| check.helpers.iter().any(|id| id == h.id))
            .collect();
        let build_helpers = |log: &mut Log| -> Result<helpers::Built, String> {
            if wanted_helpers.is_empty() {
                return Ok(helpers::Built::default());
            }
            enter(log, Stage::BuildHelpers)?;
            let result = self.build_helpers(&wanted_helpers, commit, &build, log);
            if stop.is_some_and(|s| s.load(Ordering::Relaxed)) {
                return Err("The update was stopped.".into());
            }
            Ok(result)
        };
        if only_helpers {
            let built = build_helpers(log)?;
            if let Some(reason) = built.skipped.clone() {
                return Err(reason);
            }
            enter(log, Stage::Install)?;
            if self.installation()? != before {
                return Err("The installation changed during the build. Check again.".into());
            }
            let plan = Local {
                path: text(&before.app.path),
                installed: before.app.hash.clone(),
                version: None,
                available: before.app.hash.clone(),
                available_version: None,
                built: None,
                cli: None,
                helpers: built.parts(),
                restart: false,
            };
            apply_local_in(&self.pinned(&built), &plan, self.tools.as_deref(), None)?;
            let done = Local {
                helpers: built.installed(&self.env)?,
                path: plan.path.clone(),
                installed: plan.installed.clone(),
                version: None,
                available: None,
                available_version: None,
                built: None,
                cli: None,
                restart: false,
            };
            verify_local_updates(&self.env, &plan, &done, false)?;
            log.line(&format!("\n== {} ==", Stage::Done.label()));
            stage(Stage::Done);
            return Ok(Installed {
                commit: commit.to_owned(),
                version: check.current.clone().unwrap_or_default(),
                app: text(&before.app.path),
                cli: text(&before.cli.path),
                app_updated: false,
                cli_updated: false,
                helpers_updated: built.paths(),
                helpers_skipped: None,
                restart: false,
                log: text(&log_path(&self.env.home)),
            });
        }
        enter(log, Stage::Dependencies)?;
        build(
            &["pnpm", "install", "--frozen-lockfile"],
            "Installing dependencies",
            DEPS_LIMIT,
            log,
        )?;
        enter(log, Stage::BuildCli)?;
        build(
            &[
                "cargo",
                "build",
                "--release",
                "-p",
                "nikothine-cli",
                "--locked",
            ],
            "Building the command-line tool",
            BUILD_LIMIT,
            log,
        )?;
        enter(log, Stage::BuildApp)?;
        build(
            &[
                "pnpm",
                "--dir",
                "apps/desktop",
                "tauri",
                "build",
                "--bundles",
                "app",
            ],
            "Building the app",
            BUILD_LIMIT,
            log,
        )?;
        let built = build_helpers(log)?;

        enter(log, Stage::Verify)?;
        let cli = target.join("release/nikothine");
        let app = target.join("release/bundle/macos/nikothine.app");
        if !executable_file(&cli) || !app_ready(&app) {
            return Err("The build did not produce the app and the command-line tool.".into());
        }
        let verified = |exe: &Path, label: &str| -> Result<String, String> {
            let version = embedded_version(exe)
                .filter(|v| version_commit(v) == Some(short(commit)))
                .ok_or_else(|| {
                    format!("The built {label} does not carry commit {}.", short(commit))
                })?;
            if !machine_handshake(exe) {
                return Err(format!("The built {label} did not start correctly."));
            }
            Ok(version)
        };
        let cli_built = verified(&cli, "command-line tool")?;
        if cli_version(&cli).as_deref() != Some(cli_built.as_str()) {
            return Err("The built command-line tool reports a different version.".into());
        }
        let app_built = verified(&executable(&app), "app")?;
        log.line(&format!("CLI {cli_built}\nApp {app_built}"));

        enter(log, Stage::Install)?;
        if self.installation()? != before {
            return Err("The installation changed during the build. Check again.".into());
        }
        let wanted = |piece: &Piece, built: &str, hash: Option<String>| {
            let current = piece.build.as_ref();
            if current.is_some_and(|b| b.is(commit)) {
                return Ok(piece.hash.clone());
            }
            check_upgrade(current.and_then(|b| b.version.as_deref()), Some(built))?;
            Ok::<_, String>(hash)
        };
        let plan = Local {
            path: text(&before.app.path),
            installed: before.app.hash.clone(),
            version: before.app.build.as_ref().and_then(|b| b.version.clone()),
            available: wanted(&before.app, &app_built, app_hash(&app)?)?,
            available_version: Some(app_built.clone()),
            built: build_epoch(&app_built),
            cli: Some(Part {
                id: "cli".into(),
                path: text(&before.cli.path),
                installed: before.cli.hash.clone(),
                version: before.cli.build.as_ref().and_then(|b| b.version.clone()),
                available: wanted(&before.cli, &cli_built, file_hash(&cli)?)?,
                available_version: Some(cli_built),
                built: None,
            }),
            helpers: built.parts(),
            restart: false,
        };
        let env = LocalEnv {
            override_app: Some(app.clone()),
            override_cli: Some(cli.clone()),
            ..self.pinned(&built)
        };
        apply_local_in(&env, &plan, self.tools.as_deref(), Some(&cli))?;
        let after = self.installation()?;
        let app_updated = plan.installed != plan.available;
        let cli_updated = plan.cli.as_ref().is_some_and(super::part_outdated);
        let done = Local {
            path: plan.path.clone(),
            installed: after.app.hash.clone(),
            version: None,
            available: None,
            available_version: None,
            built: None,
            cli: plan.cli.as_ref().map(|p| Part {
                id: p.id.clone(),
                path: p.path.clone(),
                installed: after.cli.hash.clone(),
                version: None,
                available: None,
                available_version: None,
                built: None,
            }),
            helpers: built.installed(&self.env)?,
            restart: false,
        };
        verify_local_updates(&env, &plan, &done, app_updated)?;
        log.line(&format!("\n== {} ==", Stage::Done.label()));
        stage(Stage::Done);
        Ok(Installed {
            commit: commit.to_owned(),
            version: app_built,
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
            helpers_updated: built.paths(),
            helpers_skipped: built.skipped.clone(),
            log: text(&log_path(&self.env.home)),
        })
    }

    /// Asks the login shell where tools live when the usual folders lack one.
    fn complete_tools(&mut self) {
        if self.isolated
            || ["cargo", "pnpm", "node"]
                .iter()
                .all(|n| self.find(n).is_some())
        {
            return;
        }
        self.ask_login_shell();
    }

    fn complete_cross_tools(&mut self) {
        if !self.isolated
            && ["cargo", "zig", "cargo-zigbuild"]
                .iter()
                .any(|n| self.find(n).is_none())
        {
            self.ask_login_shell();
        }
    }

    fn ask_login_shell(&mut self) {
        let shell = env::var_os("SHELL")
            .map(PathBuf::from)
            .filter(|s| s.is_absolute())
            .unwrap_or_else(|| "/bin/zsh".into());
        let mut command = Command::new(shell);
        command
            .args(["-ilc", "printf '\\nnikothine-path=%s\\n' \"$PATH\""])
            .current_dir(&self.env.home)
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let Ok(ran) = run(
            &mut command,
            "The login shell",
            Duration::from_secs(8),
            true,
            None,
        ) else {
            return;
        };
        if let Some(path) = ran
            .out
            .lines()
            .find_map(|l| l.strip_prefix("nikothine-path="))
        {
            let mut dirs: Vec<PathBuf> = env::split_paths(path).collect();
            dirs.append(&mut self.bins);
            self.bins = tool_dirs(&self.env.home, dirs);
        }
    }
}

fn local_env() -> Result<LocalEnv, String> {
    if cfg!(target_os = "linux") && channel() == Channel::Release {
        return LocalEnv::current();
    }
    if !cfg!(target_os = "macos") {
        return Err("Updating from source is only available on a Mac.".into());
    }
    let env = LocalEnv::current()?;
    if env
        .running_app
        .as_ref()
        .is_some_and(|app| app.file_name().is_none_or(|n| n != "nikothine.app"))
    {
        return Err("This copy of nikothine cannot update itself.".into());
    }
    Ok(env)
}

fn installation(env: &LocalEnv) -> Result<Installation, String> {
    installation_with(env, ".cargo/bin/nikothine")
}

/// `fresh` is where a command-line tool goes when none is installed.
fn installation_with(env: &LocalEnv, fresh: &str) -> Result<Installation, String> {
    let app = installed_target(env);
    let app_id = app_hash(&app)?;
    if app_id.is_none() && fs::symlink_metadata(&app).is_ok() {
        return Err(format!("{} is not a regular app bundle.", app.display()));
    }
    let cli = match cli_installed_path(env) {
        Some(cli) => cli,
        None => {
            let cli = env.home.join(fresh);
            if fs::symlink_metadata(&cli).is_ok() {
                return Err(format!("{} is not a regular file.", cli.display()));
            }
            cli
        }
    };
    let cli_id = file_hash(&cli)?;
    Ok(Installation {
        app: Piece {
            label: "The installed app",
            build: app_id
                .as_ref()
                .map(|_| Build::read(&executable(&app), app_version(&app))),
            path: app,
            hash: app_id,
        },
        cli: Piece {
            label: "The installed command-line tool",
            build: cli_id
                .as_ref()
                .map(|_| Build::read(&cli, embedded_version(&cli).or_else(|| cli_version(&cli)))),
            path: cli,
            hash: cli_id,
        },
        helpers: helpers::installed(env)?,
    })
}

fn shown_build<'a>(installed: &'a Installation, running: &'a Build) -> &'a Build {
    installed
        .app
        .build
        .as_ref()
        .or(installed.cli.build.as_ref())
        .unwrap_or(running)
}

fn compared<'a>(installed: &'a Installation, running: &'a Build) -> Vec<(&'static str, &'a Build)> {
    let pieces: Vec<_> = [&installed.app, &installed.cli]
        .into_iter()
        .filter_map(|p| Some((p.label, p.build.as_ref()?)))
        .collect();
    if pieces.is_empty() {
        vec![("This build", running)]
    } else {
        pieces
    }
}

/// Fails before a long build when the result could not be installed.
fn writable(installed: &Installation) -> Result<(), String> {
    for piece in [&installed.app, &installed.cli] {
        let folder = piece.path.ancestors().skip(1).find(|p| p.exists());
        if let Some(folder) = folder
            && rustix::fs::access(folder, rustix::fs::Access::WRITE_OK).is_err()
        {
            return Err(format!("You cannot write to {}.", folder.display()));
        }
    }
    Ok(())
}

/// What is installed, without asking the network.
pub fn current() -> Result<Current, String> {
    let env = local_env()?;
    if env.released {
        return signed::current(&env);
    }
    let installed = installation(&env)?;
    let running = Build::running();
    let shown = shown_build(&installed, &running);
    Ok(Current {
        version: shown.version.clone(),
        dirty: shown.dirty,
        log: text(&log_path(&env.home)),
        channel: None,
    })
}

pub fn log() -> Option<PathBuf> {
    env::home_dir().map(|home| log_path(&home))
}

pub fn check() -> Result<Check, String> {
    Updater::current()?.check()
}

/// Builds and installs the reviewed `commit`, with the Linux helpers on this Mac.
/// When only helpers are behind, it builds just those. `force` replaces a dirty or
/// diverged build and reinstalls a skipped commit, never an older one. With `stop`, the build can be ended from another thread.
pub fn install(
    commit: &str,
    force: bool,
    stop: Option<&AtomicBool>,
    stage: &dyn Fn(Stage),
) -> Result<Installed, String> {
    Updater::current()?.install(commit, force, stop, stage)
}

#[cfg(test)]
#[path = "signed_update_tests.rs"]
mod signed_tests;
#[cfg(test)]
#[path = "self_update_tests.rs"]
mod tests;
