//! Read Markdown from a chosen private repository. Only a reviewed pull request writes to it.
use std::collections::BTreeMap;

use anyhow::{Context, ensure};
use base64::Engine;
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::{Version, github, hash, personal};
use crate::Env;
use crate::compare::{Hunk, hunks};

const MAX_BYTES: usize = 512 * 1024;

fn segment(part: &str) -> bool {
    !matches!(part, "" | "." | "..")
        && part
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

pub fn valid_repo(repo: &str) -> bool {
    repo.split_once('/').is_some_and(|(owner, name)| {
        !owner.is_empty()
            && owner
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && segment(name)
    })
}

fn markdown(path: &str) -> bool {
    path.split('/').all(|part| !matches!(part, "" | "." | ".."))
        && !path.chars().any(char::is_control)
        && !path.contains(['\\', '?', '#', '%'])
        && matches!(path.rsplit_once('.'), Some((_, "md" | "mdc")))
}

fn encoded(path: &str) -> String {
    const ESCAPE: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'/')
        .remove(b'-')
        .remove(b'.')
        .remove(b'_');
    utf8_percent_encode(path, ESCAPE).to_string()
}

struct Repository {
    base: String,
    head: String,
    files: BTreeMap<String, String>,
}

impl Repository {
    fn version(&self, path: &str) -> anyhow::Result<&str> {
        self.files
            .get(path)
            .map(String::as_str)
            .context("Choose a Markdown file from this repository")
    }
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Source {
    pub draft: Draft,
    pub history: Vec<Version>,
}

fn api(env: &Env, repo: &str, path: &str, body: Option<Value>) -> anyhow::Result<Value> {
    let url = format!("repos/{repo}/{path}");
    let method = if body.is_some() { "POST" } else { "GET" };
    github::parse(
        github::ask(env, &["-X", method, &url], body.as_ref())?,
        "repository response",
    )
}

fn repository(env: &Env, repo: &str) -> anyhow::Result<Repository> {
    ensure!(
        valid_repo(repo),
        "Enter a GitHub repository as owner/repository"
    );
    let found = github::ask(env, &[&format!("repos/{repo}")], None)?;
    let found = github::parse(found, "accessible repository by that name")?;
    github::check(repo, &found)?;
    let base = found["default_branch"]
        .as_str()
        .filter(|b| b.split('/').all(segment))
        .context("Unsupported default branch name")?;
    let reference = api(env, repo, &format!("git/ref/heads/{base}"), None)?;
    let head = reference["object"]["sha"]
        .as_str()
        .filter(|s| github::is_hash(s))
        .context("missing default branch")?;
    let tree = api(env, repo, &format!("git/trees/{head}?recursive=1"), None)?;
    ensure!(
        tree["truncated"] == false,
        "The repository is too large to list all files"
    );
    let entries = tree["tree"]
        .as_array()
        .context("GitHub gave no file list")?;
    let files = entries
        .iter()
        .filter_map(|entry| {
            let path = entry["path"].as_str()?;
            let sha = entry["sha"].as_str()?;
            (entry["mode"] == "100644"
                && markdown(path)
                && github::is_hash(sha)
                && entry["size"].as_u64()? <= MAX_BYTES as u64)
                .then(|| (path.to_owned(), sha.to_owned()))
        })
        .collect();
    Ok(Repository {
        base: base.into(),
        head: head.into(),
        files,
    })
}

pub fn paths(env: &Env, repo: &str) -> anyhow::Result<Vec<String>> {
    Ok(repository(env, repo)?.files.into_keys().collect())
}

pub fn source(env: &Env, repo: &str, path: &str) -> anyhow::Result<Source> {
    ensure!(markdown(path), "Invalid Markdown path");
    let chosen = repository(env, repo)?;
    let version = chosen.version(path)?.to_owned();
    let text = github::blob(env, repo, &version)?;
    ensure!(
        !text.contains(['\0', '\u{fffd}']),
        "Choose a UTF-8 text file"
    );
    Ok(Source {
        draft: Draft {
            repo: repo.into(),
            base: chosen.base,
            account: github::login(env)?,
            path: path.into(),
            version,
            text,
        },
        history: github::history(env, repo, &encoded(path))?,
    })
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Draft {
    pub repo: String,
    pub base: String,
    pub account: String,
    pub path: String,
    pub version: String,
    pub text: String,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Review {
    pub stamp: String,
    pub lines: Vec<Hunk>,
}

struct Checked {
    before: String,
    head: String,
}

fn check(env: &Env, draft: &Draft) -> anyhow::Result<Checked> {
    ensure!(
        draft.text.len() <= MAX_BYTES
            && !draft.text.trim().is_empty()
            && !draft.text.contains('\0'),
        "use a nonempty text file under 512 KB"
    );
    ensure!(markdown(&draft.path), "Invalid Markdown path");
    let chosen = repository(env, &draft.repo)?;
    ensure!(
        github::login(env)? == draft.account,
        "the GitHub account changed"
    );
    ensure!(
        chosen.base == draft.base && chosen.version(&draft.path)? == draft.version,
        "the source changed on GitHub. Reload it first"
    );
    let before = github::blob(env, &draft.repo, &draft.version)?;
    ensure!(before != draft.text, "nothing changed");
    let added = hunks(&before, &draft.text, 0);
    ensure!(
        !added.iter().flat_map(|h| &h.lines).any(
            |line| line.side == crate::compare::Side::Second && personal::sensitive(&line.text)
        ),
        "a new line may contain a credential"
    );
    Ok(Checked {
        before,
        head: chosen.head,
    })
}

pub fn preview(env: &Env, draft: &Draft) -> anyhow::Result<Review> {
    let checked = check(env, draft)?;
    Ok(Review {
        stamp: hash(draft)?,
        lines: hunks(&checked.before, &draft.text, 2),
    })
}

/// A retry after a lost response may find our branch, commit or pull request already there.
pub fn propose(env: &Env, draft: &Draft, stamp: &str) -> anyhow::Result<String> {
    ensure!(hash(draft)? == stamp, "the edit changed since preview");
    let repo = &draft.repo;
    let Checked { before, head: sha } = check(env, draft)?;
    let branch = format!("nikothine/{}", &stamp[..20]);
    let owner = repo.split_once('/').context("invalid repository")?.0;
    let base = &draft.base;
    let query = format!("pulls?state=open&head={owner}:{branch}&base={base}");
    let existing = api(env, repo, &query, None)?;
    let link = |pr: &Value| -> anyhow::Result<String> {
        let number = pr["number"]
            .as_u64()
            .context("missing pull request number")?;
        Ok(format!("https://github.com/{repo}/pull/{number}"))
    };
    if let Some(pr) = existing
        .as_array()
        .context("invalid pull request list")?
        .first()
    {
        return link(pr);
    }
    let reference = format!("repos/{repo}/git/ref/heads/{branch}");
    let path = encoded(&draft.path);
    let title = format!("Update {}", draft.path);
    let write = match github::ask(env, &[&reference], None)? {
        None => {
            api(
                env,
                repo,
                "git/refs",
                Some(json!({"ref":format!("refs/heads/{branch}"),"sha":sha})),
            )?;
            true
        }
        Some(found) => {
            let head = github::parse(Some(found), "branch")?;
            let current = github::file(env, repo, &path, &format!("?ref={branch}"))?;
            let text = current.text.context("missing branch file")?;
            ensure!(
                text == draft.text || (text == before && head["object"]["sha"] == sha),
                "another edit is on this branch"
            );
            text != draft.text
        }
    };
    if write {
        let body = json!({"branch":branch, "message":title, "sha":draft.version,
            "content":base64::engine::general_purpose::STANDARD.encode(&draft.text)});
        let url = format!("repos/{repo}/contents/{path}");
        github::ask(env, &["-X", "PUT", &url], Some(&body))?.context("branch unavailable")?;
    }
    let pr = api(
        env,
        repo,
        "pulls",
        Some(json!({
            "head":branch, "base":base, "title":title,
            "body":"Proposed in nikothine. The installed files are unchanged."
        })),
    )?;
    link(&pr)
}
