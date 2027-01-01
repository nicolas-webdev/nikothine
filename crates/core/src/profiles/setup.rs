//! One file that carries profiles to another Mac, with your own skills when you want that. What
//! leaves this Mac is checked for secrets, and a file that comes in is treated as hostile.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use anyhow::{Context, anyhow, bail, ensure};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{Profile, list, put, same_name, tidy, update};
use crate::ask::is_plain;
use crate::env::Env;
use crate::manifest;
use crate::model::{Load, OffReason, Owner, Scan, SkillCopy};
use crate::repair::{Edit, Label, Receipt, apply_edits, stamp, undo};

const VERSION: u64 = 1;
/// The whole file.
pub const LARGEST: usize = 20 << 20;
/// All files of one skill.
const SKILL: u64 = 512 << 10;
/// Files of all skills together.
pub(crate) const FILES: usize = 2000;
const PROFILES: usize = 1000;

#[derive(Serialize, Deserialize)]
struct Setup {
    nikothine: u64,
    #[serde(default)]
    profiles: Vec<Shared>,
    #[serde(default)]
    skills: BTreeMap<String, SharedSkill>,
}

/// A profile without its id, which means nothing on another Mac.
#[derive(Serialize, Deserialize)]
struct Shared {
    name: String,
    #[serde(default)]
    about: String,
    skills: Vec<String>,
}

pub(crate) type Files = BTreeMap<String, String>;

#[derive(Serialize, Deserialize)]
struct SharedSkill {
    /// Where to get it, in words.
    #[serde(default)]
    from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    files: Option<Files>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Exported {
    pub text: String,
    /// Skills whose files are in the text.
    pub included: Vec<String>,
    /// `name: reason`, for the skills whose files were asked for and are not in the text.
    pub left_out: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Import {
    pub profiles: Vec<ImportedProfile>,
    /// The skills whose files are in the text, also when they are not wanted.
    pub skills: Vec<ImportedSkill>,
    pub edits: Vec<Edit>,
    /// Names the text, the edits and the profiles that get replaced.
    pub stamp: String,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ImportedProfile {
    pub name: String,
    pub skills: usize,
    /// Skills that this Mac will not have after the import.
    pub missing: Vec<Missing>,
    /// A profile with this name is here and gets replaced.
    pub exists: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Missing {
    pub skill: String,
    pub from: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ImportedSkill {
    pub name: String,
    pub state: ImportState,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ImportState {
    New,
    Same,
    /// The one that is here stays.
    Different,
    Refused {
        why: String,
    },
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Imported {
    pub profiles: Vec<Profile>,
    /// Takes the new skills away again. The profiles stay.
    pub receipt: Option<Receipt>,
}

pub fn export(
    env: &Env,
    scan: &Scan,
    ids: &[String],
    with_files: bool,
) -> anyhow::Result<Exported> {
    let all = list(env)?;
    let find = |id: &String| {
        let found = all.iter().find(|p| p.id == *id);
        found.with_context(|| format!("there is no profile {id}"))
    };
    let chosen: Vec<&Profile> = ids.iter().map(find).collect::<anyhow::Result<_>>()?;
    let names: BTreeSet<&String> = chosen.iter().flat_map(|p| &p.skills).collect();
    let mut skills = BTreeMap::new();
    let mut included = Vec::new();
    let mut left_out = Vec::new();
    for name in names {
        let copy = best_copy(scan, name);
        let files = match copy {
            _ if !with_files => None,
            None => {
                left_out.push(format!("{name}: it is not on {}", env.machine()));
                None
            }
            Some(copy) => match shareable(env, name, copy) {
                Ok(files) => {
                    included.push(name.clone());
                    Some(files)
                }
                Err(why) => {
                    left_out.push(format!("{name}: {why:#}"));
                    None
                }
            },
        };
        let from = copy.and_then(|c| origin(env, c));
        skills.insert(name.clone(), SharedSkill { from, files });
    }
    let count: usize = skills.values().flat_map(|s| &s.files).map(Files::len).sum();
    let setup = Setup {
        nikothine: VERSION,
        profiles: chosen
            .into_iter()
            .map(|p| Shared {
                name: p.name.clone(),
                about: p.about.clone(),
                skills: p.skills.clone(),
            })
            .collect(),
        skills,
    };
    let text = serde_json::to_string_pretty(&setup)? + "\n";
    ensure!(
        text.len() <= LARGEST && count <= FILES,
        "this is more than one file can carry, so choose fewer profiles or leave the skill files out"
    );
    Ok(Exported {
        text,
        included,
        left_out,
    })
}

/// Your own copy comes first, because nobody else can give it to a stranger. A copy that an agent
/// loads comes before one that is off.
pub(crate) fn best_copy<'a>(scan: &'a Scan, name: &str) -> Option<&'a SkillCopy> {
    let skill = scan.skills.iter().find(|s| s.name == name)?;
    let entries = skill.cells.iter().flat_map(|c| &c.entries);
    let copies = entries.filter_map(|e| {
        let copy = scan
            .copies
            .iter()
            .find(|c| Some(&c.id) == e.copy.as_ref())?;
        Some((e.is_loaded(), copy))
    });
    let best = copies.min_by_key(|(loaded, copy)| (!loaded, copy.owner != Owner::Unknown));
    Some(best?.1)
}

/// The files of a skill that may leave this Mac. `Err` is the reason why not, and never holds what
/// was found.
fn shareable(env: &Env, name: &str, copy: &SkillCopy) -> anyhow::Result<Files> {
    match &copy.owner {
        Owner::Unknown => {}
        Owner::Installer(name) => bail!("it belongs to {name}"),
        Owner::Plugin(name) => bail!("it is part of the plugin {name}"),
        Owner::SkillsCli => bail!("it comes from `npx skills`"),
        Owner::Agent(agent) => bail!("it comes with {}", agent.name()),
        Owner::Account => bail!("it comes from your claude.ai account"),
    }
    check_name(name)?;
    let files = read_files(&copy.id)?;
    let homes = [Some(env.home.clone()), env.home.canonicalize().ok()];
    let homes: Vec<String> = homes
        .iter()
        .flatten()
        .map(|h| h.to_string_lossy().trim_end_matches('/').to_lowercase())
        .collect();
    for (file, text) in &files {
        if let Some(line) = secret_line(text) {
            bail!("it may hold a secret in {file}, line {line}");
        }
        let names_home = |line: &str| homes.iter().any(|h| line.to_lowercase().contains(h));
        if let Some(at) = text.lines().position(names_home) {
            bail!("{file} names your home folder, line {}", at + 1);
        }
    }
    Ok(files)
}

/// Every file in a skill folder, by its path from there. Finder leaves files that do not belong
/// to the skill.
pub(crate) fn read_files(root: &Path) -> anyhow::Result<Files> {
    let mut files = Files::new();
    let mut size = 0;
    let mut left = vec![PathBuf::new()];
    while let Some(at) = left.pop() {
        for entry in fs::read_dir(root.join(&at)).context("a folder in it cannot be read")? {
            let entry = entry.context("a folder in it cannot be read")?;
            if entry.file_name() == ".DS_Store" {
                continue;
            }
            let at = at.join(entry.file_name());
            let name = at.to_str().context("the name of a file is not text")?;
            let about = entry.metadata().context("a file in it cannot be read")?;
            ensure!(!about.is_symlink(), "{name} is a link");
            if about.is_dir() {
                left.push(at);
                continue;
            }
            check_path(name)?;
            ensure!(about.is_file(), "{name} is not a file");
            size += about.len();
            ensure!(size <= SKILL, "it is over 512 KB");
            ensure!(files.len() < FILES, "it has over {FILES} files");
            let bytes = fs::read(root.join(&at)).with_context(|| format!("{name} is locked"))?;
            let text = String::from_utf8(bytes);
            let text = text.map_err(|_| anyhow!("{name} is not a text file"))?;
            files.insert(name.into(), text);
        }
    }
    Ok(files)
}

/// The first line that looks like a password or a key. It would rather be wrong than miss one.
pub(crate) fn secret_line(text: &str) -> Option<usize> {
    static KNOWN: LazyLock<Regex> = LazyLock::new(|| {
        let shapes = [
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY",
            r"\bgh[pousr]_[A-Za-z0-9]{20,}",
            r"\bgithub_pat_[A-Za-z0-9_]{20,}",
            r"\bsk-[A-Za-z0-9_-]{20,}",
            r"\b[sr]k_(live|test)_[A-Za-z0-9]{16,}",
            r"\bxox[a-z]-[A-Za-z0-9-]{10,}",
            r"\bA(KIA|SIA)[0-9A-Z]{16}",
            r"\bAIza[0-9A-Za-z_-]{30,}",
            r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}",
        ];
        Regex::new(&shapes.join("|")).unwrap()
    });
    // A value in quotes, or a bare one. `$NAME`, `<name>` and `{name}` stand for a value.
    static GIVEN: LazyLock<Regex> = LazyLock::new(|| {
        let name =
            r#"(?i)(password|passwd|token|secret|api[_-]?key)[a-z0-9_-]*["']?\s*(:|=|:=)\s*"#;
        let value = r#"("[^"\s$<{]{12,}"|'[^'\s$<{]{12,}'|(?P<bare>[a-z0-9+/=_-]{16,}))"#;
        Regex::new(&format!("{name}{value}")).unwrap()
    });
    let is_given = |line: &str| {
        GIVEN.captures_iter(line).any(|found| {
            // Without a digit, a bare value is a name in code.
            let bare = found.name("bare").map(|m| m.as_str());
            bare.is_none_or(|b| b.contains(|c: char| c.is_ascii_digit()))
        })
    };
    let mut lines = text.lines();
    let at = lines.position(|line| KNOWN.is_match(line) || is_given(line))?;
    Some(at + 1)
}

/// Where a stranger can get the skill. `None` when only you have it.
fn origin(env: &Env, copy: &SkillCopy) -> Option<String> {
    let repo = copy.origin.repo.as_ref();
    let choices = match &copy.owner {
        Owner::Unknown => return None,
        Owner::Installer(name) => vec![name.clone()],
        Owner::SkillsCli => {
            let source = repo.map(|repo| format!("npx skills, from {repo}"));
            source.into_iter().chain(["npx skills".into()]).collect()
        }
        Owner::Plugin(name) => {
            let plugin = format!("the plugin {name}");
            let source = repo.map(|repo| format!("{plugin}, {repo}"));
            source
                .into_iter()
                .chain([plugin, "a plugin".into()])
                .collect()
        }
        Owner::Agent(agent) => vec![format!("comes with {}", agent.name())],
        Owner::Account => vec!["a claude.ai account".into()],
    };
    let you = env.home.file_name().unwrap_or_default().to_string_lossy();
    let you = format!(r"(?i)(^|[^a-z0-9]){}($|[^a-z0-9])", regex::escape(&you));
    let you = Regex::new(&you).ok()?;
    choices.into_iter().find(|from| !you.is_match(from))
}

/// A name that is safe as the name of a folder on every Mac.
pub(crate) fn check_name(name: &str) -> anyhow::Result<()> {
    let is_known = |c: char| c.is_ascii_alphanumeric() || "-_.".contains(c);
    ensure!(
        !name.is_empty() && name.len() <= 128 && name.chars().all(is_known),
        "its name holds something other than letters, digits, `-`, `_` and `.`"
    );
    ensure!(!name.starts_with('.'), "its name starts with a dot");
    Ok(())
}

/// A path that stays in the folder and that you can see in Finder. Hidden files are settings of
/// other programs, and some of those can start a command.
fn check_path(path: &str) -> anyhow::Result<()> {
    ensure!(
        is_plain(path) && path.len() <= 512,
        "a file in it has a name that cannot be shown"
    );
    ensure!(!path.starts_with('/'), "a file in it has a full path");
    for part in path.split('/') {
        ensure!(
            !part.is_empty() && part != "." && part != "..",
            "a file in it has a path that leads out of the folder"
        );
        ensure!(!part.starts_with('.'), "it holds hidden files");
    }
    Ok(())
}

/// A file chosen on this Mac must be a setup before it can cross SSH.
/// Drop extra fields and run the export check on the decoded skill text.
pub fn for_transfer(text: &str) -> anyhow::Result<String> {
    let setup = read_setup(text)?;
    read_profiles(&setup)?;
    for skill in setup.skills.values() {
        for contents in skill.files.iter().flat_map(|files| files.values()) {
            ensure!(
                secret_line(contents).is_none(),
                "a skill may hold a secret, so it cannot be sent"
            );
        }
    }
    let text = serde_json::to_string(&setup)?;
    ensure!(text.len() <= LARGEST, "the file is over 20 MB");
    Ok(text)
}

fn read_setup(text: &str) -> anyhow::Result<Setup> {
    #[derive(Deserialize)]
    struct Header {
        nikothine: Option<u64>,
    }
    ensure!(text.len() <= LARGEST, "the file is over 20 MB");
    // The error of the parser can quote the file.
    let damaged = |e: serde_json::Error| {
        anyhow!(
            "the file is not a setup of nikothine, see line {}",
            e.line()
        )
    };
    let header: Header = serde_json::from_str(text).map_err(damaged)?;
    match header.nikothine {
        Some(VERSION | crate::cloud::VERSION) => {}
        Some(_) => bail!("the file is from another version of nikothine"),
        None => bail!("the file is not a setup of nikothine"),
    }
    let setup: Setup = serde_json::from_str(text).map_err(damaged)?;
    let files = setup.skills.values().flat_map(|s| &s.files);
    ensure!(
        files.map(|f| f.len().max(1)).sum::<usize>() <= FILES,
        "the file holds over {FILES} files"
    );
    ensure!(
        setup.profiles.len() <= PROFILES,
        "the file holds over {PROFILES} profiles"
    );
    Ok(setup)
}

/// The profiles of the file, checked like one that you type.
fn read_profiles(setup: &Setup) -> anyhow::Result<Vec<Profile>> {
    let mut out: Vec<Profile> = Vec::new();
    for (i, shared) in setup.profiles.iter().enumerate() {
        let profile = tidy(Profile {
            id: String::new(),
            name: shared.name.clone(),
            about: shared.about.clone(),
            skills: shared.skills.clone(),
        });
        let profile = profile.with_context(|| format!("profile {} of the file", i + 1))?;
        ensure!(
            !out.iter().any(|p| same_name(&p.name, &profile.name)),
            "two profiles of the file have the same name"
        );
        out.push(profile);
    }
    Ok(out)
}

/// The folders on this Mac that hold a skill with this name. `None` when the name is free.
fn here(env: &Env, scan: &Scan, name: &str) -> Option<BTreeSet<PathBuf>> {
    let skill = scan.skills.iter().find(|s| s.name == name);
    let entries = skill.into_iter().flat_map(|s| &s.cells);
    let mut found: BTreeSet<PathBuf> = entries
        .flat_map(|c| &c.entries)
        .filter(|e| e.load != Load::Off(OffReason::HiddenFolder))
        .filter_map(|e| e.copy.clone())
        .collect();
    let own = target(env, name);
    if own.symlink_metadata().is_ok() {
        found.insert(own);
    }
    (!found.is_empty()).then_some(found)
}

pub(crate) fn target(env: &Env, name: &str) -> PathBuf {
    env.home.join(".agents/skills").join(name)
}

/// `Err` is the reason to refuse the skill.
fn state(env: &Env, scan: &Scan, name: &str, files: &Files) -> anyhow::Result<ImportState> {
    check_files(name, files)?;
    let main = &files["SKILL.md"];
    if let Some(found) = here(env, scan, name) {
        let is_same = found
            .iter()
            .any(|dir| read_files(dir).is_ok_and(|own| own == *files));
        return Ok(match is_same {
            true => ImportState::Same,
            false => ImportState::Different,
        });
    }
    // Some agents go by the name in the header, so it could pose as a skill that you have.
    let inner = manifest::parse(main).name;
    ensure!(
        inner.is_none_or(|n| n == name || here(env, scan, &n).is_none()),
        "its header has the name of another skill that is here"
    );
    Ok(ImportState::New)
}

/// A folder that can be written here, whoever made it.
pub(crate) fn check_files(name: &str, files: &Files) -> anyhow::Result<()> {
    check_name(name)?;
    let mut seen: BTreeMap<String, bool> = BTreeMap::new();
    for path in files.keys() {
        check_path(path)?;
        // Capitals do not count here either, and a file cannot be a folder too.
        let path = path.to_lowercase();
        for (at, _) in path.match_indices('/') {
            let is_file = seen.insert(path[..at].into(), false);
            ensure!(is_file != Some(true), "two files in it have the same path");
        }
        let old = seen.insert(path, true);
        ensure!(old.is_none(), "two files in it have the same path");
    }
    ensure!(files.contains_key("SKILL.md"), "it has no SKILL.md");
    Ok(())
}

pub fn preview_import(
    env: &Env,
    scan: &Scan,
    text: &str,
    take_skills: bool,
) -> anyhow::Result<Import> {
    let setup = read_setup(text)?;
    let profiles = read_profiles(&setup)?;
    let mut skills = Vec::new();
    let mut edits = Vec::new();
    let mut comes = BTreeSet::new();
    // A Mac does not tell capitals apart in the name of a folder.
    let mut seen = BTreeSet::new();
    for (name, skill) in &setup.skills {
        let Some(files) = &skill.files else {
            continue;
        };
        let is_first = seen.insert(name.to_lowercase());
        let state = state(env, scan, name, files).and_then(|state| {
            ensure!(is_first, "the file has it twice");
            if take_skills && state == ImportState::New {
                edits.push(Edit::folder(
                    env,
                    &target(env, name),
                    files,
                    &BTreeSet::new(),
                    "the imported file",
                )?);
                comes.insert(name.as_str());
            }
            Ok(state)
        });
        skills.push(ImportedSkill {
            name: match is_plain(name) {
                true => name.chars().take(128).collect(),
                false => "a name that cannot be shown".into(),
            },
            state: state.unwrap_or_else(|why| ImportState::Refused {
                why: format!("{why:#}"),
            }),
        });
    }
    let missing = |skill: &&String| {
        !comes.contains(skill.as_str()) && !scan.skills.iter().any(|s| s.name == **skill)
    };
    let from = |skill: &String| {
        let from = setup.skills.get(skill)?.from.clone()?;
        (is_plain(&from) && from.len() <= 300).then_some(from)
    };
    let old = list(env)?;
    let replaced = |name: &str| old.iter().find(|p| same_name(&p.name, name));
    let mut hash = Sha256::new();
    hash.update(stamp(&edits));
    hash.update(Sha256::digest(text));
    for profile in &profiles {
        hash.update(serde_json::to_vec(&replaced(&profile.name))?);
    }
    Ok(Import {
        profiles: profiles
            .iter()
            .map(|p| ImportedProfile {
                name: p.name.clone(),
                skills: p.skills.len(),
                missing: p
                    .skills
                    .iter()
                    .filter(missing)
                    .map(|skill| Missing {
                        skill: skill.clone(),
                        from: from(skill),
                    })
                    .collect(),
                exists: replaced(&p.name).is_some(),
            })
            .collect(),
        skills,
        edits,
        stamp: crate::hash::sha256_finish(hash),
    })
}

/// Writes the new skills, then the profiles. When the profiles cannot be saved, the skills go away
/// again. `stamp` is the one of the preview.
pub fn import(env: &Env, text: &str, take_skills: bool, stamp: &str) -> anyhow::Result<Imported> {
    let preview = preview_import(env, &crate::scan(env), text, take_skills)?;
    ensure!(
        preview.stamp == stamp,
        "something has changed since the preview"
    );
    let profiles = read_profiles(&read_setup(text)?)?;
    let names: Vec<&str> = profiles.iter().map(|p| p.name.as_str()).collect();
    let names = match names.is_empty() {
        true => "a shared setup".into(),
        false => names.join(", "),
    };
    let label = Label {
        fix: "import",
        title: &match preview.edits.len() {
            1 => format!("Add 1 skill from {names}"),
            n => format!("Add {n} skills from {names}"),
        },
        skill: Some(&names),
    };
    let receipt = match preview.edits.is_empty() {
        true => None,
        false => Some(apply_edits(env, label, &preview.edits)?),
    };
    let saved = match profiles.is_empty() {
        true => Ok(Vec::new()),
        false => update(env, |all| replace(all, profiles)),
    };
    match (saved, receipt) {
        (Ok(profiles), receipt) => Ok(Imported { profiles, receipt }),
        (Err(error), None) => Err(error.context("nothing was imported")),
        (Err(error), Some(receipt)) => {
            undo(env, &receipt.id).context(
                "the profiles could not be saved, and the new skills could not be taken away",
            )?;
            Err(error.context("nothing was imported"))
        }
    }
}

/// All of them or none, because `update` writes only after the last one.
fn replace(all: &mut Vec<Profile>, profiles: Vec<Profile>) -> anyhow::Result<Vec<Profile>> {
    let profiles = profiles.into_iter().map(|mut profile| {
        if let Some(old) = all.iter().find(|p| same_name(&p.name, &profile.name)) {
            profile.id = old.id.clone();
        }
        put(all, profile)
    });
    profiles.collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_line_of_a_secret() {
        // In parts, so that a scanner of this repository does not find them.
        let long = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
        for secret in [
            format!("-----BEGIN OPENSSH {} KEY-----", "PRIVATE"),
            format!("-----BEGIN {} KEY-----", "PRIVATE"),
            format!("use {}{long}", "ghp_"),
            format!("use {}{long}", "gho_"),
            format!("use {}{long}", "github_pat_"),
            format!("use {}{long}", "sk-"),
            format!("use {}{long}", "sk-ant-api03-"),
            format!("use {}{long}", "xoxb-"),
            format!("use {}ABCDEFGH12345678", "AKIA"),
            format!("use {}{long}", "AIza"),
            format!("Bearer {}{long}.{long}.{long}", "eyJ"),
            format!("export MY_API_KEY={long}"),
            format!("password: \"{}\"", "correct-horse-battery"),
            format!("{{\"client_secret\": \"{long}\"}}"),
            format!("auth_token = '{long}'"),
        ] {
            let text = format!("# Title\n\n{secret}\n");
            assert_eq!(secret_line(&text), Some(3), "{secret}");
        }
    }

    #[test]
    fn a_text_about_secrets_is_not_a_secret() {
        for plain in [
            "Set `OPENAI_API_KEY` before you start.",
            "export API_KEY=$(security find-generic-password -s x)",
            "token: ${{ secrets.GITHUB_TOKEN }}",
            "const token = process.env.GITHUB_TOKEN",
            "password = \"<your password here>\"",
            "api_key: \"$OPENAI_API_KEY_FROM_ENV\"",
            "secret = load_secret_from_keychain(name)",
            "Keys start with sk- or ghp_.",
            "max_tokens: 4096",
            "a task-that-has-a-very-long-name-with-dashes",
        ] {
            assert_eq!(secret_line(plain), None, "{plain}");
        }
    }
}
