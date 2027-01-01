//! Settings and optional server sets in one private repository of yours, through the `gh` command that you signed in. So
//! nikothine never sees or keeps a key.

use std::io::Write;
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::Duration;

use anyhow::{Context, bail, ensure};
use base64::Engine;
use serde::Serialize;
use serde_json::{Value as Json, json};

use crate::env::Env;
use crate::process::{self, Finished};

const LIMIT: Duration = Duration::from_secs(60);
const NAME: &str = "nikothine-settings";
const FILE: &str = "nikothine.json";

pub fn is_installed(env: &Env) -> bool {
    env.find_binary("gh").is_some()
}

/// `None` when GitHub says that there is no such thing.
pub(super) fn ask(env: &Env, args: &[&str], body: Option<&Json>) -> anyhow::Result<Option<String>> {
    let gh = env
        .find_binary("gh")
        .context(
            "the GitHub CLI `gh` is not installed. Get it from https://cli.github.com, then run `gh auth login` in a terminal",
        )?;
    let mut command = Command::new(gh);
    // A version manager's shim for `gh` can need its own folder.
    if let Some(path) = env.search_path() {
        command.env("PATH", path);
    }
    let mut child = command
        .arg("api")
        .args(args)
        .args(body.map_or(&[][..], |_| &["--input", "-"]))
        .env("HOME", &env.home)
        .env("GH_HOST", "github.com")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .context("starting `gh`")?;
    let input = body.map(Json::to_string).unwrap_or_default();
    let mut stdin = child.stdin.take().context("starting `gh`")?;
    // On its own thread, because `gh` may answer before it has read everything.
    std::thread::spawn(move || stdin.write_all(input.as_bytes()));
    let Finished { ok, out, err } =
        process::finish(child, "GitHub", LIMIT, &AtomicBool::new(false))?;
    if ok {
        return Ok(Some(out));
    }
    if err.contains("HTTP 404") {
        return Ok(None);
    }
    let lower = err.to_lowercase();
    if lower.contains("rate limit") || err.contains("HTTP 429") {
        bail!("GitHub's limit on requests is used up. Try again later");
    }
    if err.contains("HTTP 401") || err.contains("gh auth login") {
        bail!("you are not signed in to GitHub. Run `gh auth login` in a terminal");
    }
    if err.contains("HTTP 409")
        && err.to_lowercase().contains("repository is empty")
        && args.iter().any(|arg| arg.contains("/commits?path="))
    {
        return Ok(Some("[]".into()));
    }
    if err.contains("HTTP 409") || err.contains("does not match") || err.contains("wasn't supplied")
    {
        bail!(
            "another {} synced at the same moment, so nothing was sent. Try again",
            if cfg!(target_os = "macos") {
                "Mac"
            } else {
                "machine"
            }
        );
    }
    // A failed request can echo the file in stderr.
    bail!("GitHub did not accept the request. Check your connection and repository access")
}

/// Reads something that may be public. Without a working `gh`, GitHub still shows public
/// repositories, about 60 times an hour.
pub(super) fn look(env: &Env, api: &str) -> anyhow::Result<Option<String>> {
    match ask(env, &[api], None) {
        Err(error) => {
            match super::catalog::get_github(env, &format!("https://api.github.com/{api}")) {
                Ok(text) => Ok(Some(text)),
                Err(public)
                    if public.is::<super::catalog::Limited>()
                        && !error.to_string().contains("limit on requests") =>
                {
                    Err(public)
                }
                Err(_) if !is_installed(env) => bail!(
                    "GitHub did not return this repository. Check the name and your connection. A private repository needs the GitHub CLI: get it from https://cli.github.com, then run `gh auth login`"
                ),
                Err(_) => Err(error),
            }
        }
        found => found,
    }
}

/// One file of a commit. The public address has no limit per hour.
pub(super) fn look_file(
    env: &Env,
    repo: &str,
    commit: &str,
    path: &str,
    version: &str,
) -> anyhow::Result<String> {
    let error = match blob(env, repo, version) {
        Ok(text) => return Ok(text),
        Err(error) => error,
    };
    let path = path.split('/').map(super::catalog::encoded);
    let path = path.collect::<Vec<_>>().join("/");
    let url = format!("https://raw.githubusercontent.com/{repo}/{commit}/{path}");
    super::catalog::get(env, &url).map_err(|_| error)
}

pub(super) fn parse(text: Option<String>, what: &str) -> anyhow::Result<Json> {
    let text = text.with_context(|| format!("GitHub has no {what}"))?;
    serde_json::from_str(&text).with_context(|| format!("GitHub gave no {what}"))
}

pub(super) fn login(env: &Env) -> anyhow::Result<String> {
    let user = parse(ask(env, &["user"], None)?, "account")?;
    let login = user["login"].as_str().context("GitHub gave no account")?;
    ensure!(
        !login.is_empty()
            && login
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
        "invalid account"
    );
    Ok(login.into())
}

/// Your repository for the settings, as `you/nikothine-settings`. Makes it when it is not there.
pub fn connect(env: &Env) -> anyhow::Result<String> {
    let login = login(env)?;
    let repo = format!("{login}/{NAME}");
    if let Some(found) = ask(env, &[&format!("repos/{repo}")], None)? {
        check(&repo, &parse(Some(found), "repository")?)?;
        return Ok(repo);
    }
    let new = json!({
        "name": NAME,
        "private": true,
        "description": "Settings of nikothine, synced between your machines",
        "has_issues": false,
        "has_projects": false,
        "has_wiki": false,
    });
    let made = parse(
        ask(env, &["-X", "POST", "user/repos"], Some(&new))?,
        "repository",
    )?;
    check(&repo, &made)?;
    Ok(repo)
}

pub(super) fn check(repo: &str, found: &Json) -> anyhow::Result<()> {
    ensure!(
        found["private"] == true,
        "{repo} is public. Choose a private repository"
    );
    // GitHub follows a renamed repository to its new name.
    ensure!(
        found["full_name"]
            .as_str()
            .is_some_and(|n| n.eq_ignore_ascii_case(repo)),
        "{repo} is now another repository"
    );
    Ok(())
}

pub struct Remote {
    /// Names this version of the file. Empty when there is no file yet.
    pub version: String,
    pub text: Option<String>,
}

pub fn read(env: &Env, repo: &str) -> anyhow::Result<Remote> {
    read_private(env, repo, FILE)
}

pub(super) fn read_private(env: &Env, repo: &str, path: &str) -> anyhow::Result<Remote> {
    let found = ask(env, &[&format!("repos/{repo}")], None)?;
    let found = found.with_context(|| format!("{repo} is not on GitHub any more"))?;
    check(repo, &parse(Some(found), "repository")?)?;
    file(env, repo, path, "")
}

/// The file as it was after a commit.
pub fn read_at(env: &Env, repo: &str, commit: &str) -> anyhow::Result<String> {
    ensure!(is_hash(commit), "there is no such version");
    let found = file(env, repo, FILE, &format!("?ref={commit}"))?;
    found.text.context("GitHub has no such version")
}

pub(super) fn is_hash(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_hexdigit())
}

pub(super) fn file(env: &Env, repo: &str, path: &str, at: &str) -> anyhow::Result<Remote> {
    let about = ask(env, &[&format!("repos/{repo}/contents/{path}{at}")], None)?;
    let Some(about) = about else {
        return Ok(Remote {
            version: String::new(),
            text: None,
        });
    };
    let about = parse(Some(about), "file")?;
    let version = about["sha"].as_str().context("GitHub gave no file")?;
    let text = blob(env, repo, version)?;
    Ok(Remote {
        version: version.into(),
        text: Some(text),
    })
}

pub(super) fn blob(env: &Env, repo: &str, version: &str) -> anyhow::Result<String> {
    ensure!(is_hash(version), "GitHub gave no file");
    // The other answer leaves out the text of a file over 1 MB.
    let raw = "Accept: application/vnd.github.raw+json";
    let blob = format!("repos/{repo}/git/blobs/{version}");
    ask(env, &["-H", raw, &blob], None)?.context("GitHub gave no file")
}

/// One commit, newest first in a list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Version {
    pub id: String,
    /// What changed, in the words of the commit.
    pub about: String,
    /// The time as GitHub writes it, such as `2026-12-27T05:46:46Z`.
    pub at: String,
}

/// The newest 50 versions of the file.
pub fn versions(env: &Env, repo: &str) -> anyhow::Result<Vec<Version>> {
    history(env, repo, FILE)
}

pub(super) fn history(env: &Env, repo: &str, file: &str) -> anyhow::Result<Vec<Version>> {
    let path = format!("repos/{repo}/commits?path={file}&per_page=50");
    let all = parse(ask(env, &[&path], None)?, "history")?;
    let all = all.as_array().context("GitHub gave no history")?;
    let version = |commit: &Json| {
        let text = |value: &Json| value.as_str().map(String::from);
        let about = text(&commit["commit"]["message"])?;
        Some(Version {
            id: text(&commit["sha"]).filter(|id| is_hash(id))?,
            about: about
                .lines()
                .next()
                .unwrap_or_default()
                .chars()
                .take(200)
                .collect(),
            at: text(&commit["commit"]["committer"]["date"])?,
        })
    };
    Ok(all.iter().filter_map(version).collect())
}

/// GitHub refuses it when the file is not at `version` any more.
pub fn write(env: &Env, repo: &str, version: &str, text: &str, about: &str) -> anyhow::Result<()> {
    write_private(env, repo, FILE, version, text, about)
}

pub(super) fn write_private(
    env: &Env,
    repo: &str,
    file: &str,
    version: &str,
    text: &str,
    about: &str,
) -> anyhow::Result<()> {
    let mut body = json!({
        "message": about,
        "content": base64::engine::general_purpose::STANDARD.encode(text),
    });
    if !version.is_empty() {
        body["sha"] = version.into();
    }
    let path = format!("repos/{repo}/contents/{file}");
    ask(env, &["-X", "PUT", &path], Some(&body))?.context("the repository is gone")?;
    Ok(())
}
