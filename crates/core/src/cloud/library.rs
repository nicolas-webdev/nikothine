//! The Mac owns source documents. Only a single reviewed revision travels over SSH.
use std::collections::{BTreeMap, BTreeSet};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, to_value};

use super::{CloudSkill, catalog, github, hash, personal, shared, transfer};
use crate::profiles::setup;
use crate::repair::{self, Edit, Preview, Receipt};
use crate::{AgentId, Colour, Env, Owner, Scan, agents, audit, manifest, scan, store};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Item {
    Skill { name: String },
    Instructions,
}

impl Item {
    fn validate(&self) -> anyhow::Result<()> {
        if let Self::Skill { name } = self {
            setup::check_name(name)?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Upstream {
    pub repo: String,
    pub path: String,
    pub commit: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Document {
    pub item: Item,
    pub files: BTreeMap<String, String>,
    pub programs: BTreeSet<String>,
    pub upstream: Option<Upstream>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Edition {
    pub item: Item,
    pub digest: String,
    pub upstream: Option<Upstream>,
}

impl Document {
    fn validate(&self) -> anyhow::Result<()> {
        ensure!(
            self.files.len() <= setup::FILES
                && self.files.values().map(String::len).sum::<usize>() <= 512 * 1024,
            "Source is too large"
        );
        ensure!(
            self.files.values().all(|s| personal::safe_text(s)),
            "Check the source for credentials or invalid text"
        );
        ensure!(
            self.programs
                .iter()
                .all(|name| self.files.contains_key(name)),
            "Unknown executable"
        );
        match &self.item {
            Item::Instructions => {
                ensure!(
                    self.programs.is_empty()
                        && self.files.len() == 1
                        && self
                            .files
                            .get("AGENTS.md")
                            .is_some_and(|t| !t.trim().is_empty()),
                    "Provide one nonempty instruction file"
                );
            }
            Item::Skill { name } => {
                setup::check_files(name, &self.files)?;
                let header = manifest::parse(&self.files["SKILL.md"]);
                ensure!(
                    header.error.is_none() && header.name.is_none_or(|n| n == *name),
                    "Check the skill name and header"
                );
            }
        }
        Ok(())
    }

    pub(crate) fn digest(&self) -> anyhow::Result<String> {
        hash(&(&self.files, &self.programs))
    }
}

#[derive(Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum LibraryCommand {
    List,
    Inventory,
    Diff {
        document: Document,
    },
    Read {
        item: Item,
    },
    Capture {
        file: transfer::FileKey,
        digest: String,
    },
    Fetch {
        repo: String,
        path: String,
    },
    FetchPinned {
        repo: String,
        path: String,
        commit: String,
    },
    Save {
        document: Document,
        previous: Option<String>,
    },
    Forget {
        item: Item,
        previous: String,
    },
    SearchSkills {
        query: String,
    },
    SearchServers {
        query: String,
        from: Option<String>,
    },
    RepoSkills {
        repo: String,
    },
    /// Looks for risky text before you install.
    Audit {
        document: Document,
    },
    /// Which sources from GitHub have changed there.
    Updates,
}

/// A source from GitHub, and whether its folder is different now.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct SourceState {
    pub item: Item,
    pub changed: bool,
    pub error: Option<String>,
}

const INDEX: &str = "library-index.json";
fn filename(edition: &Edition) -> anyhow::Result<String> {
    Ok(format!("library-{}.json", hash(edition)?))
}
fn index(env: &Env) -> anyhow::Result<Vec<Edition>> {
    Ok(store::read(env, INDEX)?.unwrap_or_default())
}

fn document(env: &Env, edition: &Edition) -> anyhow::Result<Document> {
    let doc: Document = store::read(env, &filename(edition)?)?.context("Missing library source")?;
    doc.validate()?;
    ensure!(
        doc.item == edition.item
            && doc.digest()? == edition.digest
            && doc.upstream == edition.upstream,
        "The library source changed outside nikothine"
    );
    Ok(doc)
}

/// The skills in the Library that come from GitHub, by name.
pub(crate) fn upstream_skills(env: &Env) -> std::collections::HashMap<String, (String, Edition)> {
    let entries = index(env).unwrap_or_default().into_iter();
    entries
        .filter_map(|e| {
            let Item::Skill { name } = &e.item else {
                return None;
            };
            let repo = source(e.upstream.as_ref())?;
            Some((name.clone(), (repo, e)))
        })
        .collect()
}

/// Whether a folder holds exactly this edition.
pub(crate) fn holds(dir: &std::path::Path, edition: &Edition) -> bool {
    read_folder(dir, &edition.item)
        .and_then(|d| d.digest())
        .is_ok_and(|d| d == edition.digest)
}

fn read_folder(path: &std::path::Path, item: &Item) -> anyhow::Result<Document> {
    let files = setup::read_files(path)?;
    let programs = files
        .keys()
        .filter(|file| {
            path.join(file)
                .metadata()
                .is_ok_and(|m| m.permissions().mode() & 0o100 != 0)
        })
        .cloned()
        .collect();
    Ok(Document {
        item: item.clone(),
        files,
        programs,
        upstream: None,
    })
}

fn source(upstream: Option<&Upstream>) -> Option<String> {
    let repo = &upstream?.repo;
    shared::valid_repo(repo).then(|| repo.clone())
}

/// Remembers the repository of the skills that a change wrote. The skill is installed either
/// way, so a failure here does not fail the change.
fn remember(env: &Env, doc: &Document, receipt: &Receipt, edits: &[Edit]) {
    let Item::Skill { name } = &doc.item else {
        return;
    };
    let repo = source(doc.upstream.as_ref()).or_else(|| {
        // A copy of a skill that is already here keeps its source.
        let found = scan(env);
        let skill = found.skills.iter().find(|s| s.name == *name)?;
        let mut ids = skill.cells.iter().flat_map(|c| &c.entries);
        let ids = ids.by_ref().filter_map(|e| e.copy.as_ref());
        ids.filter(|id| !edits.iter().any(|e| e.path == **id))
            .filter_map(|id| found.copy(id))
            .find_map(|c| {
                let repo = c.origin.installed_from.clone()?;
                let same = read_folder(&c.id, &doc.item).ok()?;
                (same.files == doc.files).then_some(repo)
            })
    });
    let folders: Vec<_> = edits
        .iter()
        .map(|e| (e.path.clone(), repo.clone()))
        .collect();
    let _ = crate::origin::record(env, receipt, &folders);
}

pub fn command(env: &Env, request: LibraryCommand) -> anyhow::Result<Value> {
    ensure!(!env.over_ssh, "Manage sources on {}", crate::THIS_MACHINE);
    let draft = match request {
        LibraryCommand::List => return Ok(to_value(index(env)?)?),
        LibraryCommand::Inventory => return Ok(to_value(transfer::inventory(env, &scan(env))?)?),
        LibraryCommand::Diff { document: draft } => {
            draft.validate()?;
            let previous = index(env)?
                .iter()
                .find(|e| e.item == draft.item)
                .map(|entry| document(env, entry))
                .transpose()?;
            let mut changes = BTreeMap::new();
            let empty = BTreeMap::new();
            let before = previous.as_ref().map_or(&empty, |d| &d.files);
            for path in before
                .keys()
                .chain(draft.files.keys())
                .collect::<BTreeSet<_>>()
            {
                let old = before.get(path);
                let next = draft.files.get(path);
                let executable = draft.programs.contains(path);
                if old != next
                    || previous.as_ref().is_some_and(|d| d.programs.contains(path)) != executable
                {
                    let lines = crate::compare::hunks(
                        old.map_or("", String::as_str),
                        next.map_or("", String::as_str),
                        2,
                    );
                    changes.insert(
                        path,
                        serde_json::json!({
                            "lines": lines, "executable": executable, "removed": next.is_none()
                        }),
                    );
                }
            }
            return Ok(to_value(changes)?);
        }
        LibraryCommand::Read { item } => {
            let entries = index(env)?;
            let entry = entries
                .iter()
                .find(|e| e.item == item)
                .context("Missing library source")?;
            document(env, entry)?
        }
        LibraryCommand::Capture { file, digest } => {
            let contents = transfer::share(env, &file, &digest)?;
            match file {
                transfer::FileKey::Skill { name } => {
                    let skill: CloudSkill = serde_json::from_str(&contents)
                        .map_err(|_| anyhow::anyhow!("Invalid skill"))?;
                    Document {
                        item: Item::Skill { name },
                        files: skill.files,
                        programs: skill.programs,
                        upstream: None,
                    }
                }
                transfer::FileKey::Instruction { .. } => Document {
                    item: Item::Instructions,
                    files: BTreeMap::from([("AGENTS.md".into(), contents)]),
                    programs: BTreeSet::new(),
                    upstream: None,
                },
            }
        }
        LibraryCommand::SearchSkills { query } => {
            return Ok(to_value(catalog::skills(env, &query)?)?);
        }
        LibraryCommand::SearchServers { query, from } => {
            return Ok(to_value(catalog::servers(env, &query, from.as_deref())?)?);
        }
        LibraryCommand::RepoSkills { repo } => {
            return Ok(to_value(catalog::repo_skills(env, &repo)?)?);
        }
        LibraryCommand::Audit { document } => {
            document.validate()?;
            return Ok(to_value(audit::check(&document.files, &document.programs))?);
        }
        LibraryCommand::Updates => return Ok(to_value(updates(env)?)?),
        LibraryCommand::Fetch { repo, path } => fetch(env, repo, path, None)?,
        LibraryCommand::FetchPinned { repo, path, commit } => fetch(env, repo, path, Some(commit))?,
        LibraryCommand::Save {
            document: doc,
            previous,
        } => {
            doc.validate()?;
            let _guard = store::lock(env)?;
            let mut entries = index(env)?;
            let current = entries.iter().find(|e| e.item == doc.item);
            ensure!(
                current.map(|e| &e.digest) == previous.as_ref(),
                "Source changed. Reopen the library."
            );
            let edition = Edition {
                item: doc.item.clone(),
                digest: doc.digest()?,
                upstream: doc.upstream.clone(),
            };
            let next = filename(&edition)?;
            let old = current.map(filename).transpose()?;
            if let Some(entry) = current {
                document(env, entry)?;
                if old.as_ref() == Some(&next) {
                    return Ok(to_value(entries)?);
                }
            }
            // Until the index is replaced, a failed save leaves the previous document readable.
            store::write(env, &next, &doc)?;
            if let Some(entry) = entries.iter_mut().find(|e| e.item == doc.item) {
                *entry = edition;
            } else {
                entries.push(edition);
            }
            store::write(env, INDEX, &entries)?;
            if let Some(old) = old {
                store::remove(env, &old)?;
            }
            return Ok(to_value(entries)?);
        }
        LibraryCommand::Forget { item, previous } => {
            let _guard = store::lock(env)?;
            let mut entries = index(env)?;
            let pos = entries
                .iter()
                .position(|e| e.item == item && e.digest == previous)
                .context("Source changed. Reopen the library.")?;
            let entry = entries.remove(pos);
            document(env, &entry)?;
            store::write(env, INDEX, &entries)?;
            store::remove(env, &filename(&entry)?)?;
            return Ok(to_value(entries)?);
        }
    };
    draft.validate()?;
    Ok(to_value(draft)?)
}

fn updates(env: &Env) -> anyhow::Result<Vec<SourceState>> {
    let all = index(env)?;
    let known: Vec<(&Item, &Upstream)> = all
        .iter()
        .filter_map(|e| Some((&e.item, e.upstream.as_ref()?)))
        .collect();
    // GitHub names a folder by its content, so two short answers are enough for each source.
    let folder = |from: &Upstream, at: &str| {
        let path: Vec<_> = from.path.split('/').map(catalog::encoded).collect();
        let path = if from.path.is_empty() {
            String::new()
        } else {
            format!(":{}", path.join("/"))
        };
        let api = format!("repos/{}/git/trees/{at}{path}", from.repo);
        let tree = github::parse(github::look(env, &api)?, "skill at this place any more")?;
        let sha = tree["sha"].as_str().context("GitHub gave no folder")?;
        anyhow::Ok(sha.to_owned())
    };
    Ok(crate::scan::at_once(&known, |(item, from)| {
        let changed = folder(from, "HEAD")
            .and_then(|now| Ok(now != folder(from, &from.commit)?))
            .map_err(|e| e.to_string());
        SourceState {
            item: (*item).clone(),
            changed: *changed.as_ref().unwrap_or(&false),
            error: changed.err(),
        }
    }))
}

fn fetch(
    env: &Env,
    repo: String,
    path: String,
    commit: Option<String>,
) -> anyhow::Result<Document> {
    ensure!(shared::valid_repo(&repo), "Enter owner/repository");
    ensure!(
        path.is_empty()
            || path
                .split('/')
                .all(|s| !matches!(s, "" | "." | "..") && !s.chars().any(char::is_control)),
        "Choose a relative skill directory"
    );
    let get = |api: &str| {
        github::parse(
            github::look(env, &format!("repos/{repo}/{api}"))?,
            "repository revision",
        )
    };
    let commit = match commit {
        Some(commit) => {
            ensure!(
                commit.len() == 40 && github::is_hash(&commit),
                "A full pinned commit is required"
            );
            commit
        }
        None => get("commits/HEAD")?["sha"]
            .as_str()
            .filter(|s| s.len() == 40 && github::is_hash(s))
            .context("Missing commit")?
            .to_owned(),
    };
    let tree = get(&format!("git/trees/{commit}?recursive=1"))?;
    ensure!(tree["truncated"] == false, "Repository tree is incomplete");
    let prefix = if path.is_empty() {
        String::new()
    } else {
        format!("{path}/")
    };
    let mut blobs = BTreeMap::new();
    let mut programs = BTreeSet::new();
    let mut bytes = 0u64;
    for entry in tree["tree"].as_array().context("Missing repository tree")? {
        let Some(file) = entry["path"].as_str().and_then(|s| s.strip_prefix(&prefix)) else {
            continue;
        };
        if entry["type"] == "tree" {
            continue;
        }
        ensure!(
            entry["mode"] == "100644" || entry["mode"] == "100755",
            "Links and submodules cannot be imported"
        );
        bytes = bytes.saturating_add(entry["size"].as_u64().context("Unknown file size")?);
        ensure!(
            bytes <= 512 * 1024 && blobs.len() < 100,
            "Select one skill folder under 512 KB and 100 files"
        );
        if entry["mode"] == "100755" {
            programs.insert(file.to_string());
        }
        ensure!(
            blobs
                .insert(
                    file.to_owned(),
                    entry["sha"]
                        .as_str()
                        .context("Missing file revision")?
                        .to_owned()
                )
                .is_none(),
            "Duplicate GitHub file"
        );
    }
    setup::check_files("source", &blobs)?;
    let wanted: Vec<(String, String)> = blobs.into_iter().collect();
    let read = crate::scan::at_once(&wanted, |(file, version)| {
        let full = format!("{prefix}{file}");
        let text = github::look_file(env, &repo, &commit, &full, version)?;
        anyhow::Ok((file.clone(), text))
    });
    let blobs = read
        .into_iter()
        .collect::<anyhow::Result<BTreeMap<_, _>>>()?;
    let name = manifest::parse(&blobs["SKILL.md"])
        .name
        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or("").to_string());
    Ok(Document {
        item: Item::Skill { name },
        files: blobs,
        programs,
        upstream: Some(Upstream { repo, path, commit }),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Placement {
    pub item: Item,
    pub agent: AgentId,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Presence {
    Missing,
    Present { digest: String },
    Blocked { reason: String },
}

fn target(
    env: &Env,
    found: &Scan,
    place: &Placement,
) -> anyhow::Result<(PathBuf, Option<Document>)> {
    let agent = place.agent;
    place.item.validate()?;
    ensure!(
        found.agents.iter().any(|a| a.id == agent),
        "Agent not detected"
    );
    ensure!(found.problems.is_empty(), "Check unreadable settings first");
    let (path, existing) = match &place.item {
        Item::Instructions => {
            ensure!(
                agent != AgentId::Codex
                    || !env.home.join(".codex/AGENTS.override.md").try_exists()?,
                "Codex reads AGENTS.override.md instead"
            );
            let name = match agent {
                AgentId::Codex => ".codex/AGENTS.md",
                AgentId::ClaudeCode => ".claude/CLAUDE.md",
                AgentId::Grok => ".grok/AGENTS.md",
                AgentId::OpenCode => ".config/opencode/AGENTS.md",
                AgentId::Antigravity => ".gemini/AGENTS.md",
                AgentId::Fx => ".fx/AGENTS.md",
            };
            let existing = personal::local(env, name)?.map(|text| Document {
                item: Item::Instructions,
                files: BTreeMap::from([("AGENTS.md".into(), text)]),
                programs: BTreeSet::new(),
                upstream: None,
            });
            (env.home.join(name), existing)
        }
        Item::Skill { name } => {
            ensure!(
                !crate::installer::Managed::load(env).reserves(name),
                "Reserved by an installer"
            );
            let dir = agents::own_folder(agent, env);
            ensure!(
                agents::reads(agent, env, &dir),
                "Agent does not read this folder"
            );
            let path = dir.join(name);
            transfer::personal_folder(env, &path)?;
            let existing = if path.try_exists()? {
                ensure!(
                    found.copies.iter().any(|c| c.id == path
                        && c.owner == Owner::Unknown
                        && c.origin.repo.is_none()),
                    "Managed or unlisted copy"
                );
                Some(read_folder(&path, &place.item)?)
            } else {
                None
            };
            (path, existing)
        }
    };
    if let Some(d) = &existing {
        d.validate()?;
    }
    Ok((path, existing))
}

pub fn check(env: &Env, places: &[Placement]) -> Vec<Presence> {
    let found = scan(env);
    check_scan(env, &found, places)
}
pub(crate) fn check_scan(env: &Env, found: &Scan, places: &[Placement]) -> Vec<Presence> {
    places
        .iter()
        .map(|p| {
            match target(env, found, p).and_then(|(_, doc)| doc.map(|d| d.digest()).transpose()) {
                Ok(Some(digest)) => Presence::Present { digest },
                Ok(None) => Presence::Missing,
                Err(error) => Presence::Blocked {
                    reason: error.to_string(),
                },
            }
        })
        .collect()
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Delivery {
    pub document: Document,
    pub agent: AgentId,
    pub baseline: Option<String>,
}

impl Delivery {
    pub(crate) fn placement(&self) -> Placement {
        Placement {
            item: self.document.item.clone(),
            agent: self.agent,
        }
    }

    pub fn preview(&self, env: &Env) -> anyhow::Result<Preview> {
        let doc = &self.document;
        doc.validate()?;
        let found = scan(env);
        let (path, existing) = target(env, &found, &self.placement())?;
        if let Some(local) = existing {
            let digest = local.digest()?;
            ensure!(digest != doc.digest()?, "Already matches the library");
            ensure!(
                Some(&digest) == self.baseline.as_ref(),
                "Local edits detected. Keep this copy or import it into the library first."
            );
        }
        let edit = match &doc.item {
            Item::Instructions => Edit::write(env, &path, doc.files["AGENTS.md"].clone())?
                .context("Already identical")?,
            Item::Skill { .. } => Edit::folder(env, &path, &doc.files, &doc.programs, "Library")?,
        };
        let edits = vec![edit];
        Ok(Preview {
            title: format!("Apply library source to {}", self.agent.name()),
            notes: vec!["Check the destination and incoming text. Other agents may inherit this folder or file.".into()],
            stamp: repair::stamp(&edits),
            edits,
        })
    }

    pub fn apply(&self, env: &Env, stamp: &str) -> anyhow::Result<Receipt> {
        let plan = self.preview(env)?;
        ensure!(plan.stamp == stamp, "Files changed since preview");
        let expected = self.document.digest()?;
        let receipt = repair::apply_edits(
            env,
            repair::Label {
                fix: "library",
                title: &plan.title,
                skill: None,
            },
            &plan.edits,
        )?;
        if !matches!(&check(env,&[self.placement()])[..],[Presence::Present{digest}] if *digest==expected)
        {
            repair::undo(env, &receipt.id)?;
            anyhow::bail!("Could not verify the library copy. The change was undone.");
        }
        self.remember(env, &receipt, &plan.edits);
        Ok(receipt)
    }

    pub(crate) fn remember(&self, env: &Env, receipt: &Receipt, edits: &[Edit]) {
        let path = match &self.document.item {
            Item::Skill { name } => agents::own_folder(self.agent, env).join(name),
            Item::Instructions => return,
        };
        let path = path.canonicalize().unwrap_or(path);
        let own: Vec<Edit> = edits.iter().filter(|e| e.path == path).cloned().collect();
        remember(env, &self.document, receipt, &own);
    }
}

/// One skill for several agents at once, with one preview and one undo.
#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Install {
    pub document: Document,
    pub agents: Vec<AgentId>,
}

impl Install {
    fn places(&self) -> Vec<Placement> {
        let agents: BTreeSet<_> = self.agents.iter().copied().collect();
        let place = |agent| Placement {
            item: self.document.item.clone(),
            agent,
        };
        agents.into_iter().map(place).collect()
    }

    pub fn preview(&self, env: &Env) -> anyhow::Result<Preview> {
        let doc = &self.document;
        doc.validate()?;
        let Item::Skill { name } = &doc.item else {
            anyhow::bail!("Choose a skill");
        };
        ensure!(!self.agents.is_empty(), "Choose at least one agent");
        let found = scan(env);
        let mut notes = Vec::new();
        let mut names = Vec::new();
        let mut paths = BTreeMap::new();
        for place in self.places() {
            let agent = place.agent.name();
            let (path, existing) =
                target(env, &found, &place).with_context(|| agent.to_string())?;
            if let Some(local) = existing {
                ensure!(
                    local.digest()? == doc.digest()?,
                    "{agent} already has another skill named {name}. Rename or delete that one first"
                );
                notes.push(format!("{agent} already has this skill"));
                continue;
            }
            // Another copy under this name can win, or show up twice.
            let taken = found
                .skills
                .iter()
                .find(|s| s.name.eq_ignore_ascii_case(name));
            let shown = taken.and_then(|s| s.cells.iter().find(|c| c.agent == place.agent));
            if shown.is_some_and(|c| matches!(c.colour, Colour::Green | Colour::Amber)) {
                notes.push(format!(
                    "{agent} already loads a skill named {name} from another folder"
                ));
            }
            names.push(agent);
            paths.insert(path, ());
        }
        ensure!(!paths.is_empty(), "These agents already have this skill");
        let edits = paths
            .keys()
            .map(|path| Edit::folder(env, path, &doc.files, &doc.programs, "Library"))
            .collect::<anyhow::Result<Vec<_>>>()?;
        Ok(Preview {
            title: format!("Install {name} in {}", names.join(", ")),
            notes,
            stamp: repair::stamp(&edits),
            edits,
        })
    }

    pub fn apply(&self, env: &Env, stamp: &str) -> anyhow::Result<Receipt> {
        let plan = self.preview(env)?;
        ensure!(plan.stamp == stamp, "Files changed since preview");
        let expected = self.document.digest()?;
        let receipt = repair::apply_edits(
            env,
            repair::Label {
                fix: "install",
                title: &plan.title,
                skill: None,
            },
            &plan.edits,
        )?;
        let good = |p: &Presence| matches!(p, Presence::Present { digest } if *digest == expected);
        if !check(env, &self.places()).iter().all(good) {
            repair::undo(env, &receipt.id)?;
            anyhow::bail!("Could not verify the new skill. The change was undone.");
        }
        remember(env, &self.document, &receipt, &plan.edits);
        Ok(receipt)
    }
}
