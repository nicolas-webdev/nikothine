//! Direct comparisons use the same personal-file rules as GitHub sync. An
//! inventory contains no file text. Only a user selection requests personal file text.
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};

use super::{CloudSkill, hash, own_skill, personal};
use crate::instructions::{Reach, instructions};
use crate::profiles::setup;
use crate::repair::{self, Edit, Preview, Receipt};
use crate::{AgentId, Env, Owner, PublicServer, Scan, Skill, SkillCopy, agents, manifest, scan};

#[derive(Debug, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum FileKey {
    Skill { name: String },
    Instruction { name: String },
}

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct FileSelection {
    file: FileKey,
    digest: String,
}

#[derive(Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct IncomingFile {
    source: FileSelection,
    text: String,
}

impl std::fmt::Debug for IncomingFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("IncomingFile")
            .field("source", &self.source)
            .finish_non_exhaustive()
    }
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct FileInfo {
    file: FileKey,
    // Hash of the transferable folder (including executable bits) or complete file.
    digest: Option<String>,
    // Even managed copies can be compared by their main file.
    main: Option<String>,
    states: Vec<(AgentId, Option<crate::model::Colour>)>,
    loaded: Vec<AgentId>,
    switchable: Vec<AgentId>,
    owner: Owner,
    protected: Option<String>,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Registration {
    pub agent: AgentId,
    pub name: String,
    pub on: Option<bool>,
    pub editable: bool,
    pub identity: String,
    pub public: Option<PublicServer>,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Inventory {
    // A comparison peer isn't the selected session, so its scan flags aren't
    // available to the window. Older peers omit this capability.
    batch_changes: bool,
    files: Vec<FileInfo>,
    servers: Vec<Registration>,
    incomplete: bool,
}

/// Every folder that holds the skill, when all of them hold the same files. `None` when a link
/// leads nowhere or the copies differ.
fn single<'a>(found: &'a Scan, skill: &Skill) -> Option<Vec<&'a SkillCopy>> {
    let ids: BTreeSet<_> = skill
        .cells
        .iter()
        .flat_map(|c| &c.entries)
        .map(|e| e.copy.as_ref())
        .collect();
    let copies = ids
        .into_iter()
        .map(|id| found.copy(id?))
        .collect::<Option<Vec<_>>>()?;
    let (first, rest) = copies.split_first()?;
    if rest.is_empty() {
        return Some(copies);
    }
    if rest.iter().any(|c| c.hash != first.hash) {
        return None;
    }
    let version = |c: &SkillCopy| repair::skill_version(&c.id, None).ok();
    let wanted = version(first)?;
    rest.iter()
        .all(|c| version(c).as_ref() == Some(&wanted))
        .then_some(copies)
}

pub(super) fn personal_folder(env: &Env, path: &Path) -> anyhow::Result<()> {
    let parent = path.parent().context("unknown skill folder")?;
    ensure!(
        parent == env.home.join(".agents/skills")
            || AgentId::ALL
                .iter()
                .any(|&id| parent == agents::own_folder(id, env)),
        "outside a personal skills folder"
    );
    for dir in path.ancestors().take_while(|p| *p != env.home) {
        ensure!(
            !dir.is_symlink() && !dir.join(".git").try_exists()?,
            "linked or repository-managed folder"
        );
    }
    ensure!(
        crate::installer::Managed::load(env)
            .skill_owner(path)
            .is_none(),
        "installer-managed skill"
    );
    Ok(())
}

fn portable(env: &Env, found: &Scan, skill: &Skill) -> anyhow::Result<CloudSkill> {
    Ok(twins(env, found, skill)?.0)
}

/// The contents of a skill and every folder here that holds them.
fn twins(env: &Env, found: &Scan, skill: &Skill) -> anyhow::Result<(CloudSkill, Vec<PathBuf>)> {
    let copies =
        single(found, skill).context("resolve missing or multiple copies on this machine first")?;
    let mut folder: Option<CloudSkill> = None;
    for copy in &copies {
        ensure!(
            copy.owner == Owner::Unknown && copy.origin.repo.is_none(),
            "update at the source"
        );
        personal_folder(env, &copy.id)?;
        let read = own_skill(&skill.name, copy).context("managed skill")??;
        ensure!(
            folder.as_ref().is_none_or(|f| *f == read),
            "resolve missing or multiple copies on this machine first"
        );
        folder = Some(read);
    }
    let paths: Vec<PathBuf> = copies.iter().map(|c| c.id.clone()).collect();
    if paths.len() > 1 {
        // Agents can call one folder by different names.
        let shared = found
            .skills
            .iter()
            .filter(|s| s.name != skill.name)
            .any(|s| {
                let mut entries = s.cells.iter().flat_map(|c| &c.entries);
                entries.any(|e| e.copy.as_ref().is_some_and(|id| paths.contains(id)))
            });
        ensure!(!shared, "a copy of it has another name in another agent");
    }
    Ok((folder.context("no readable copy")?, paths))
}

pub fn inventory(env: &Env, found: &Scan) -> anyhow::Result<Inventory> {
    let reserved = crate::installer::Managed::load(env);
    let mut files = Vec::new();
    for skill in &found.skills {
        let copy = setup::best_copy(found, &skill.name);
        let folder = if reserved.reserves(&skill.name) {
            Err(anyhow::anyhow!("reserved by an installer"))
        } else {
            portable(env, found, skill)
        };
        let digest = folder.as_ref().ok().map(hash).transpose()?;
        files.push(FileInfo {
            file: FileKey::Skill {
                name: skill.name.clone(),
            },
            main: copy
                .filter(|_| folder.is_ok() || single(found, skill).is_some())
                .map(|c| c.hash.clone()),
            states: skill
                .cells
                .iter()
                .map(|c| (c.agent, (!c.entries.is_empty()).then_some(c.colour)))
                .collect(),
            loaded: skill
                .cells
                .iter()
                .filter(|c| c.entries.iter().any(|e| e.is_loaded()))
                .map(|c| c.agent)
                .collect(),
            switchable: skill
                .cells
                .iter()
                .filter(|c| !matches!(c.switch, crate::Switch::None { .. }))
                .map(|c| c.agent)
                .collect(),
            owner: copy.map_or(Owner::Unknown, |c| c.owner.clone()),
            digest,
            protected: folder.err().map(|e| e.to_string()),
        });
    }
    let mut names = BTreeMap::new();
    for agent in instructions(env, found, None).agents {
        for f in agent.files {
            if f.reach != Reach::EveryProject || f.imported_by.is_some() {
                continue;
            }
            let Some(name) = f.path.strip_prefix(&env.home).ok().and_then(Path::to_str) else {
                continue;
            };
            let (_, loaded) = names
                .entry(name.to_owned())
                .or_insert((f.owner, BTreeSet::new()));
            if f.load == crate::Load::Loaded {
                loaded.insert(agent.agent);
            }
        }
    }
    if env.home.join(".agents/AGENTS.md").is_file() {
        names
            .entry(".agents/AGENTS.md".into())
            .or_insert((Owner::Unknown, BTreeSet::new()));
    }
    for (name, (owner, loaded)) in names {
        let read = instruction(env, &name).and_then(|t| t.context("file unavailable"));
        let digest = read.as_ref().ok().map(hash).transpose()?;
        // Managed instructions may be links. Compare their actual bytes without
        // exposing them for transfer or assuming equal sizes mean equal text.
        let main = digest.clone().or_else(|| {
            if !personal::allowed(&name) {
                return None;
            }
            let path = env.home.join(&name);
            let meta = path.metadata().ok()?;
            if !meta.is_file() || meta.len() > 512 * 1024 {
                return None;
            }
            hash(&std::fs::read_to_string(path).ok()?).ok()
        });
        files.push(FileInfo {
            file: FileKey::Instruction { name },
            owner,
            digest,
            main,
            switchable: Vec::new(),
            states: Vec::new(),
            loaded: loaded.into_iter().collect(),
            protected: read.err().map(|e| e.to_string()),
        });
    }
    let servers = found
        .servers
        .iter()
        .flat_map(|s| {
            s.places.iter().map(|p| Registration {
                agent: p.agent,
                name: p.name.clone(),
                on: p.on,
                editable: p.editable,
                identity: s.identity_hash.clone(),
                public: s.public.filter(|service| {
                    service.details().0 == p.name
                        && s.needs.is_empty()
                        && p.from == crate::ServerFrom::Settings
                }),
            })
        })
        .collect();
    Ok(Inventory {
        batch_changes: true,
        files,
        servers,
        incomplete: !found.problems.is_empty(),
    })
}

fn instruction(env: &Env, name: &str) -> anyhow::Result<Option<String>> {
    ensure!(personal::allowed(name), "outside personal instructions");
    personal::local(env, name)
}

pub fn share(env: &Env, key: &FileKey, digest: &str) -> anyhow::Result<String> {
    share_from(env, &scan(env), key, digest)
}

// Read only the chosen personal items in one connection. A changed source
// invalidates the entire selection, including changes to supporting files.
pub fn share_files(env: &Env, files: Vec<FileSelection>) -> anyhow::Result<Vec<IncomingFile>> {
    ensure!(
        !files.is_empty() && files.len() <= setup::FILES,
        "choose between 1 and {} items",
        setup::FILES
    );
    let found = scan(env);
    ensure!(
        found.problems.is_empty(),
        "some source settings are unreadable. Compare again"
    );
    let mut bytes = 0;
    let mut seen = BTreeSet::new();
    files
        .into_iter()
        .map(|source| {
            ensure!(
                seen.insert(source.file.clone()),
                "choose each item only once"
            );
            let text = share_from(env, &found, &source.file, &source.digest)?;
            bytes += text.len();
            ensure!(bytes <= setup::LARGEST, "over 20 MB. Choose fewer items");
            Ok(IncomingFile { source, text })
        })
        .collect()
}

fn share_from(env: &Env, found: &Scan, key: &FileKey, digest: &str) -> anyhow::Result<String> {
    let changed = "source changed, compare again";
    match key {
        FileKey::Instruction { name } => {
            let text = instruction(env, name)?.context(changed)?;
            ensure!(hash(&text)? == digest, changed);
            Ok(text)
        }
        FileKey::Skill { name } => {
            let skill = found
                .skills
                .iter()
                .find(|s| s.name == *name)
                .context(changed)?;
            ensure!(
                !crate::installer::Managed::load(env).reserves(name),
                "reserved by an installer"
            );
            let folder = portable(env, found, skill)?;
            ensure!(hash(&folder)? == digest, changed);
            Ok(serde_json::to_string(&folder)?)
        }
    }
}

fn destination(env: &Env, found: &Scan, name: &str) -> anyhow::Result<Vec<PathBuf>> {
    ensure!(
        !crate::installer::Managed::load(env).reserves(name),
        "reserved by an installer"
    );
    let same = found
        .skills
        .iter()
        .find(|s| s.name.eq_ignore_ascii_case(name));
    if let Some(skill) = same {
        ensure!(skill.name == name, "another skill differs only in case");
        // Identical copies stay identical.
        return Ok(twins(env, found, skill)?.1);
    }
    let shared = setup::target(env, name);
    // Scan roots only include existing folders. A first install may create one.
    let reads = |dir: &Path| found.agents.iter().any(|a| agents::reads(a.id, env, dir));
    let path = if shared.parent().is_some_and(reads) {
        shared
    } else {
        found
            .agents
            .iter()
            .map(|a| agents::own_folder(a.id, env))
            .find(|p| reads(p))
            .context("no agent reads a personal skill folder")?
            .join(name)
    };
    personal_folder(env, &path)?;
    ensure!(
        matches!(path.symlink_metadata(), Err(ref e) if e.kind() == std::io::ErrorKind::NotFound),
        "an unlisted skill already exists here"
    );
    Ok(vec![path])
}

fn incoming(
    env: &Env,
    found: &Scan,
    key: &FileKey,
    digest: &str,
    text: &str,
) -> anyhow::Result<(String, Vec<Edit>)> {
    let invalid = "invalid or changed source, compare again";
    let (title, edit) = match key {
        FileKey::Instruction { name } => {
            ensure!(personal::safe_text(text) && hash(&text)? == digest, invalid);
            instruction(env, name)?;
            let edit = Edit::write(env, &env.home.join(name), text.into())?
                .context("already identical")?;
            (format!("Copy ~/{name}"), vec![edit])
        }
        FileKey::Skill { name } => {
            let folder: CloudSkill =
                serde_json::from_str(text).map_err(|_| anyhow::anyhow!("invalid skill"))?;
            ensure!(
                hash(&folder)? == digest && folder.files.len() <= setup::FILES,
                invalid
            );
            setup::check_files(name, &folder.files)?;
            ensure!(
                folder.files.values().map(String::len).sum::<usize>() <= 512 * 1024
                    && folder.files.values().all(|s| personal::safe_text(s))
                    && folder.programs.iter().all(|p| folder.files.contains_key(p)),
                invalid
            );
            let header = manifest::parse(&folder.files["SKILL.md"]);
            ensure!(
                header.error.is_none() && header.name.is_none_or(|n| n == *name),
                "check the skill name and header"
            );
            let edits = destination(env, found, name)?
                .iter()
                .map(|path| {
                    Edit::folder(
                        env,
                        path,
                        &folder.files,
                        &folder.programs,
                        "the other machine",
                    )
                })
                .collect::<anyhow::Result<Vec<_>>>()?;
            (format!("Copy skill {name}"), edits)
        }
    };
    Ok((title, edit))
}

pub fn preview(env: &Env, key: &FileKey, digest: &str, text: &str) -> anyhow::Result<Preview> {
    let found = scan(env);
    ensure!(
        found.problems.is_empty(),
        "check unreadable settings before copying"
    );
    let (title, edits) = incoming(env, &found, key, digest, text)?;
    let mut notes = vec![
        "Review the incoming text before trusting it. Undo is kept on the receiving machine."
            .into(),
    ];
    if edits.len() > 1 {
        notes.push(format!("This replaces all {} identical copies of the skill folder here, including files present only here. The previous folders go to Trash.", edits.len()));
    } else if edits
        .iter()
        .any(|edit| matches!(edit.what, repair::What::SwapForCopy { .. }))
    {
        notes.push("This replaces the whole skill folder, including files present only here. The previous folder goes to Trash.".into());
    }
    Ok(Preview {
        title,
        notes,
        stamp: repair::stamp(&edits),
        edits,
    })
}

// Only additions belong in a batch. Rebuild the very same plan on Apply,
// before the first write. A late arrival can never become an overwrite.
pub fn preview_missing(env: &Env, files: &[IncomingFile]) -> anyhow::Result<Preview> {
    ensure!(
        !files.is_empty() && files.len() <= setup::FILES,
        "choose between 1 and {} items",
        setup::FILES
    );
    ensure!(
        files.iter().map(|f| f.text.len()).sum::<usize>() <= setup::LARGEST,
        "over 20 MB. Choose fewer items"
    );
    let found = scan(env);
    ensure!(
        found.problems.is_empty(),
        "check unreadable settings before copying"
    );
    let mut paths = BTreeSet::new();
    let mut edits = Vec::with_capacity(files.len());
    let mut count = 0;
    for IncomingFile { source, text } in files {
        for edit in incoming(env, &found, &source.file, &source.digest, text)?.1 {
            count += match edit.what {
                repair::What::NewFile => 1,
                repair::What::NewFolder { files, .. } => files,
                _ => bail!("an item already exists here. Compare again"),
            };
            ensure!(
                count <= setup::FILES,
                "over {} files. Choose fewer items",
                setup::FILES
            );
            let path = PathBuf::from(edit.path.to_string_lossy().to_lowercase());
            ensure!(paths.insert(path), "two items would use the same path");
            edits.push(edit);
        }
    }
    for path in &paths {
        ensure!(
            !path.ancestors().skip(1).any(|p| paths.contains(p)),
            "one item is inside another"
        );
    }
    let title = match files.len() {
        1 => "Copy 1 missing item".into(),
        n => format!("Copy {n} missing items"),
    };
    Ok(Preview {
        title,
        notes: vec!["Review the incoming text before trusting it. One undo on the destination removes all these additions.".into()],
        stamp: repair::stamp(&edits),
        edits,
    })
}

pub fn receive_missing(env: &Env, files: &[IncomingFile], stamp: &str) -> anyhow::Result<Receipt> {
    let plan = preview_missing(env, files)?;
    let receipt = apply_copy(env, &plan, stamp, None)?;
    let after = scan(env);
    if files
        .iter()
        .any(|f| share_from(env, &after, &f.source.file, &f.source.digest).is_err())
    {
        repair::undo(env, &receipt.id).context("could not restore the previous files")?;
        bail!("a new copy could not be verified, so the entire copy was undone");
    }
    Ok(receipt)
}

fn apply_copy(
    env: &Env,
    plan: &Preview,
    stamp: &str,
    skill: Option<&str>,
) -> anyhow::Result<Receipt> {
    ensure!(plan.stamp == stamp, "files changed since preview");
    repair::apply_edits(
        env,
        repair::Label {
            fix: "machine-copy",
            title: &plan.title,
            skill,
        },
        &plan.edits,
    )
}

pub fn receive(
    env: &Env,
    key: &FileKey,
    digest: &str,
    text: &str,
    stamp: &str,
) -> anyhow::Result<Receipt> {
    let plan = preview(env, key, digest, text)?;
    let receipt = apply_copy(
        env,
        &plan,
        stamp,
        match key {
            FileKey::Skill { name } => Some(name),
            _ => None,
        },
    )?;
    if share(env, key, digest).is_err() {
        repair::undo(env, &receipt.id).context("could not restore the previous files")?;
        bail!("the new copy could not be verified, so it was undone");
    }
    Ok(receipt)
}
