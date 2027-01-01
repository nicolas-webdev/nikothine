//! Applies a set of edits to an agent's folder and can undo it. The originals are kept next to
//! nikothine's own data, readable by you alone, because a settings file can hold a key.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsStr;
use std::fs;
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, bail, ensure};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::compare::{Hunk, hunks};
use crate::env::Env;

/// What is at a path.
#[derive(Clone, Debug, PartialEq, Eq)]
enum State {
    Absent,
    File { bytes: Vec<u8>, mode: u32 },
    Link(PathBuf),
    Folder(Tree),
}

/// Everything in a folder, by its path from there. The folder itself has the empty path.
type Tree = BTreeMap<PathBuf, Node>;

#[derive(Clone, Debug, PartialEq, Eq)]
enum Node {
    Folder { mode: u32 },
    File { bytes: Vec<u8>, mode: u32 },
    Link(PathBuf),
}

/// A skill is text and a few scripts. Anything bigger is not kept for undo, so it is not touched.
const LARGEST: u64 = 64 << 20;

fn read_tree(root: &Path) -> anyhow::Result<Tree> {
    let mut tree = Tree::new();
    let mut size = 0;
    let mut left = vec![PathBuf::new()];
    while let Some(at) = left.pop() {
        let path = root.join(&at);
        let about = fs::symlink_metadata(&path).with_context(|| path.display().to_string())?;
        let mode = about.permissions().mode() & 0o777;
        let node = if about.is_symlink() {
            Node::Link(fs::read_link(&path)?)
        } else if about.is_dir() {
            for entry in fs::read_dir(&path).with_context(|| path.display().to_string())? {
                left.push(at.join(entry?.file_name()));
            }
            Node::Folder { mode }
        } else {
            ensure!(about.is_file(), "{} is not a file", path.display());
            size += about.len();
            ensure!(size <= LARGEST, "{} is over 64 MB", root.display());
            let bytes = fs::read(&path).with_context(|| path.display().to_string())?;
            Node::File { bytes, mode }
        };
        tree.insert(at, node);
    }
    Ok(tree)
}

fn write_tree(tree: &Tree, root: &Path) -> anyhow::Result<()> {
    let at = |path: &Path| match path.as_os_str().is_empty() {
        true => root.to_path_buf(),
        false => root.join(path),
    };
    // A folder comes before what is in it.
    for (path, node) in tree {
        let path = at(path);
        match node {
            Node::Folder { .. } => fs::DirBuilder::new().mode(0o700).create(&path)?,
            Node::Link(to) => std::os::unix::fs::symlink(to, &path)?,
            Node::File { bytes, mode } => {
                let mut open = fs::OpenOptions::new();
                let mut file = open.write(true).create_new(true).mode(0o600).open(&path)?;
                file.write_all(bytes)?;
                file.set_permissions(fs::Permissions::from_mode(*mode))?;
            }
        }
    }
    // Last, because a folder can be read-only.
    for (path, node) in tree.iter().rev() {
        if let Node::Folder { mode } = node {
            fs::set_permissions(at(path), fs::Permissions::from_mode(*mode))?;
        }
    }
    Ok(())
}

/// Moves a folder to the Trash, as `name` or the first name like it that is free there.
fn trash(env: &Env, path: &Path, name: &OsStr) -> anyhow::Result<()> {
    if !cfg!(target_os = "macos") {
        return xdg_trash(&env.home, path, name);
    }
    let bin = env.home.join(".Trash");
    fs::create_dir_all(&bin)?;
    let name = name.to_string_lossy();
    let free = (1..)
        .map(|n| match n {
            1 => bin.join(&*name),
            _ => bin.join(format!("{name} {n}")),
        })
        .find(|p| p.symlink_metadata().is_err())
        .context("the Trash is full")?;
    fs::rename(path, free).with_context(|| format!("moving {} to the Trash", path.display()))
}

/// The freedesktop.org trash: the folder goes to `files`, and a note in `info` says where it
/// came from, so that a file manager can put it back.
fn xdg_trash(home: &Path, path: &Path, name: &OsStr) -> anyhow::Result<()> {
    let root = home.join(".local/share/Trash");
    let (files, info) = (root.join("files"), root.join("info"));
    for dir in [&files, &info] {
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(dir)?;
    }
    let parent = path.parent().context("a path without a folder")?;
    let parent = parent.canonicalize().unwrap_or(parent.to_path_buf());
    let origin = parent.join(name);
    let mut encoded = String::new();
    for &b in origin.as_os_str().as_encoded_bytes() {
        if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) {
            encoded.push(b as char);
        } else {
            encoded.push_str(&format!("%{b:02X}"));
        }
    }
    let now = time::OffsetDateTime::now_utc();
    let note = format!(
        "[Trash Info]\nPath={encoded}\nDeletionDate={:04}-{:02}-{:02}T{:02}:{:02}:{:02}\n",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    );
    let base = name.to_string_lossy();
    for n in 1..10_000 {
        let chosen = match n {
            1 => base.to_string(),
            _ => format!("{base} {n}"),
        };
        let to = files.join(&chosen);
        if to.symlink_metadata().is_ok() {
            continue;
        }
        let record = info.join(format!("{chosen}.trashinfo"));
        // Creating the note first claims the name.
        let mut open = fs::OpenOptions::new();
        let mut file = match open.write(true).create_new(true).mode(0o600).open(&record) {
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            other => other?,
        };
        let done = file
            .write_all(note.as_bytes())
            .and_then(|()| fs::rename(path, &to));
        if done.is_err() {
            let _ = fs::remove_file(&record);
        }
        return done.with_context(|| format!("moving {} to the Trash", path.display()));
    }
    bail!("the Trash is full")
}

/// Puts each state at its path. A folder that goes away and is in none of `states` goes to the Trash.
fn put_all(env: &Env, states: &[(&Path, &State)]) -> anyhow::Result<()> {
    let goes = |state: &State| *state == State::Absent;
    // Nothing goes away before the rest is written.
    let (last, first): (Vec<_>, Vec<_>) = states.iter().partition(|(_, state)| goes(state));
    for (path, state) in first {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        swap(env, path, state, states)?;
    }
    for (path, state) in last {
        let current = State::read(path)?;
        if !matches!(current, State::Folder(_)) {
            state.put(path)?;
        } else if states.iter().any(|(_, kept)| **kept == current) {
            fs::remove_dir_all(path)?;
        } else {
            trash(
                env,
                path,
                path.file_name().context("a path without a name")?,
            )?;
        }
    }
    Ok(())
}

/// Puts a state where something else can be. A folder cannot be written over, so it steps aside
/// first and comes back when the new state cannot be written.
fn swap(env: &Env, path: &Path, new: &State, states: &[(&Path, &State)]) -> anyhow::Result<()> {
    let old = State::read(path)?;
    let folder = |state: &State| matches!(state, State::Folder(_));
    if old == State::Absent || !(folder(&old) || folder(new)) {
        return new.put(path);
    }
    let name = path.file_name().context("a path without a name")?;
    let aside = path.with_file_name(format!(
        ".{}.nikothine-old-{}",
        name.to_string_lossy(),
        std::process::id()
    ));
    fs::rename(path, &aside).with_context(|| format!("writing {}", path.display()))?;
    if let Err(error) = new.put(path) {
        fs::rename(&aside, path).context("the old folder could not be put back")?;
        return Err(error);
    }
    if !folder(&old) {
        fs::remove_file(&aside)?;
    } else if states.iter().any(|(_, kept)| **kept == old) {
        fs::remove_dir_all(&aside)?;
    } else {
        trash(env, &aside, name)?;
    }
    Ok(())
}

/// Every file of a folder with its bytes, or where a link leads. For comparing two copies, so it
/// leaves out `leave` and what the Finder writes.
pub fn contents(folder: &Path, leave: Option<&str>) -> anyhow::Result<BTreeMap<PathBuf, Vec<u8>>> {
    let own = |path: &Path| leave.map(Path::new) != Some(path) && !path.ends_with(".DS_Store");
    let files = read_tree(folder)?.into_iter().filter(|(p, _)| own(p));
    let bytes = files.filter_map(|(path, node)| match node {
        Node::Folder { .. } => None,
        Node::File { bytes, .. } => Some((path, bytes)),
        Node::Link(to) => Some((path, to.into_os_string().into_encoded_bytes())),
    });
    Ok(bytes.collect())
}

/// Compare a skill's files, link destinations and ability to run scripts.
/// Ignore installer bookkeeping and permissions that don't affect execution.
pub(crate) fn skill_version(folder: &Path, leave: Option<&str>) -> anyhow::Result<String> {
    let mut tree = read_tree(folder)?;
    tree.retain(|path, node| {
        if leave.map(Path::new) == Some(path.as_path()) || path.ends_with(".DS_Store") {
            return false;
        }
        match node {
            Node::Folder { .. } => false,
            Node::File { mode, .. } => {
                *mode = u32::from(*mode & 0o111 != 0);
                true
            }
            Node::Link(_) => true,
        }
    });
    Ok(State::Folder(tree).hash())
}

impl State {
    fn read(path: &Path) -> anyhow::Result<Self> {
        let about = match fs::symlink_metadata(path) {
            Ok(about) => about,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(State::Absent),
            Err(e) => return Err(e).with_context(|| path.display().to_string()),
        };
        if about.is_symlink() {
            return Ok(State::Link(fs::read_link(path)?));
        }
        if about.is_dir() {
            return Ok(State::Folder(read_tree(path)?));
        }
        ensure!(about.is_file(), "{} is not a file", path.display());
        Ok(State::File {
            bytes: fs::read(path).with_context(|| path.display().to_string())?,
            mode: about.permissions().mode() & 0o777,
        })
    }

    /// Puts this state at the path. A reader sees the old or the new file, and never half of one.
    fn put(&self, path: &Path) -> anyhow::Result<()> {
        let failed = || format!("writing {}", path.display());
        let name = path.file_name().context("a path without a name")?;
        let part = path.with_file_name(format!(
            ".{}.nikothine-{}",
            name.to_string_lossy(),
            std::process::id()
        ));
        match self {
            State::Absent => match fs::remove_file(path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
                _ => return Ok(()),
            },
            State::Link(to) => std::os::unix::fs::symlink(to, &part).with_context(failed)?,
            State::File { bytes, mode } => {
                let mut open = fs::OpenOptions::new();
                let open = open.write(true).create_new(true).mode(0o600);
                let mut file = open.open(&part).with_context(failed)?;
                file.write_all(bytes).with_context(failed)?;
                file.set_permissions(fs::Permissions::from_mode(*mode))?;
                file.sync_all().with_context(failed)?;
            }
            State::Folder(tree) => {
                if let Err(error) = write_tree(tree, &part) {
                    let _ = fs::remove_dir_all(&part);
                    return Err(error).with_context(failed);
                }
            }
        }
        fs::rename(&part, path).with_context(failed)
    }

    fn text(&self) -> String {
        match self {
            State::Absent => String::new(),
            State::File { bytes, .. } => String::from_utf8_lossy(bytes).into_owned(),
            State::Link(to) => to.display().to_string(),
            State::Folder(_) => String::new(),
        }
    }

    fn hash(&self) -> String {
        let mut hash = Sha256::new();
        let (kind, bytes) = match self {
            State::Absent => ("absent".to_string(), Vec::new()),
            State::File { bytes, mode } => (format!("file {mode:o}"), bytes.clone()),
            State::Link(to) => ("link".to_string(), to.as_os_str().as_encoded_bytes().into()),
            State::Folder(tree) => {
                for (path, node) in tree {
                    let (kind, bytes) = match node {
                        Node::Folder { mode } => (format!("folder {mode:o}"), &[][..]),
                        Node::File { bytes, mode } => (format!("file {mode:o}"), &bytes[..]),
                        Node::Link(to) => ("link".into(), to.as_os_str().as_encoded_bytes()),
                    };
                    hash.update(path.as_os_str().as_encoded_bytes());
                    hash.update([0]);
                    hash.update(kind);
                    hash.update((bytes.len() as u64).to_le_bytes());
                    hash.update(bytes);
                }
                ("folder".to_string(), Vec::new())
            }
        };
        hash.update(kind);
        hash.update([0]);
        hash.update(bytes);
        crate::hash::sha256_finish(hash)
    }
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Edit {
    pub path: PathBuf,
    pub what: What,
    /// Only the changed lines, because the lines around them can hold a key.
    pub lines: Vec<Hunk>,
    #[serde(skip)]
    before: State,
    #[serde(skip)]
    after: State,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum What {
    Edit,
    NewFile,
    RemoveFile,
    NewLink {
        to: PathBuf,
    },
    NewFolder {
        from: PathBuf,
        files: usize,
    },
    /// The link goes away. What it points to stays.
    RemoveLink,
    /// A link takes the place of an older copy, which goes to the Trash.
    SwapForLink {
        to: PathBuf,
    },
    /// A new copy takes the place of an older one, which goes to the Trash.
    SwapForCopy {
        from: PathBuf,
    },
    /// The folder goes to the Trash.
    RemoveFolder {
        files: usize,
    },
    /// The folder goes to a new place, which is another edit.
    MoveFolder {
        to: PathBuf,
    },
}

fn files(tree: &Tree) -> usize {
    let folder = |node: &&Node| matches!(node, Node::Folder { .. });
    tree.values().filter(|n| !folder(n)).count()
}

fn is_ours(env: &Env, path: &Path) -> anyhow::Result<()> {
    crate::installer::check(env, path)
}

/// The same place without links on the way there. What is at the place can be a link itself.
pub fn place(path: &Path) -> PathBuf {
    let parent = path.parent().and_then(|p| p.canonicalize().ok());
    match (parent, path.file_name()) {
        (Some(parent), Some(name)) => parent.join(name),
        _ => path.to_path_buf(),
    }
}

impl Edit {
    /// Unlike ordinary user settings, a project file must never redirect writes
    /// through a link. Build the edit from the same snapshot used for Undo.
    pub(super) fn project(
        env: &Env,
        path: &Path,
        update: impl FnOnce(&str) -> anyhow::Result<(String, Vec<Hunk>)>,
    ) -> anyhow::Result<Edit> {
        is_ours(env, path)?;
        let before = State::read(path)?;
        let (text, mode, what) = match &before {
            State::Absent => ("", 0o600, What::NewFile),
            State::File { bytes, mode } => (std::str::from_utf8(bytes)?, *mode, What::Edit),
            _ => bail!("Expected a regular project file"),
        };
        let (text, lines) = update(text)?;
        Ok(Edit {
            path: path.to_owned(),
            before,
            after: State::File {
                bytes: text.into_bytes(),
                mode,
            },
            what,
            lines,
        })
    }

    /// `None` when the file already holds this text. A link is followed, so that it stays a link.
    pub fn write(env: &Env, path: &Path, text: String) -> anyhow::Result<Option<Edit>> {
        let path = match path.canonicalize() {
            Ok(target) => target,
            Err(_) => path.to_path_buf(),
        };
        is_ours(env, &path)?;
        let before = State::read(&path)?;
        ensure!(
            matches!(before, State::File { .. } | State::Absent),
            "{} is not a file",
            path.display()
        );
        let mode = match &before {
            State::File { mode, .. } => *mode,
            _ => 0o600,
        };
        let after = State::File {
            bytes: text.into_bytes(),
            mode,
        };
        Ok((before != after).then(|| Edit {
            what: match before {
                State::Absent => What::NewFile,
                _ => What::Edit,
            },
            lines: hunks(&before.text(), &after.text(), 0),
            path,
            before,
            after,
        }))
    }

    /// Makes a link where nothing exists yet.
    pub fn link(env: &Env, path: &Path, to: &Path) -> anyhow::Result<Edit> {
        Self::fresh(
            env,
            path,
            What::NewLink { to: to.into() },
            State::Link(to.into()),
        )
    }

    fn fresh(env: &Env, path: &Path, what: What, after: State) -> anyhow::Result<Edit> {
        let path = place(path);
        is_ours(env, &path)?;
        ensure!(
            path.symlink_metadata().is_err(),
            "{} exists already",
            env.short(&path)
        );
        Ok(Edit {
            path,
            what,
            lines: Vec::new(),
            before: State::Absent,
            after,
        })
    }

    /// Copies a folder to a place where nothing exists yet.
    pub fn copy(env: &Env, from: &Path, path: &Path) -> anyhow::Result<Edit> {
        let tree = Self::copied(env, from)?;
        let what = What::NewFolder {
            from: from.into(),
            files: files(&tree),
        };
        Self::fresh(env, path, what, State::Folder(tree))
    }

    /// The mark that another tool left in its folder stays behind.
    fn copied(env: &Env, from: &Path) -> anyhow::Result<Tree> {
        let mut tree = read_tree(from)?;
        if let Some(marker) = crate::installer::Managed::load(env).marker() {
            tree.remove(Path::new(marker));
        }
        let root = from.canonicalize()?;
        for (at, node) in &tree {
            let Node::Link(to) = node else { continue };
            let inside = root.join(at).canonicalize();
            ensure!(
                to.is_absolute() || inside.is_ok_and(|p| p.starts_with(&root)),
                "{} links to a file outside its folder, and a copy would lose it",
                env.short(&root.join(at))
            );
        }
        Ok(tree)
    }

    /// Puts a link to `from` in the place of another copy of the same skill.
    pub fn swap_for_link(env: &Env, path: &Path, from: &Path) -> anyhow::Result<Edit> {
        let what = What::SwapForLink { to: from.into() };
        Self::swapped(env, path, from, what, State::Link(from.into()))
    }

    /// The same with a copy, for an agent that follows no links.
    pub fn swap_for_copy(env: &Env, path: &Path, from: &Path) -> anyhow::Result<Edit> {
        let what = What::SwapForCopy { from: from.into() };
        let tree = Self::copied(env, from)?;
        Self::swapped(env, path, from, what, State::Folder(tree))
    }

    fn swapped(
        env: &Env,
        path: &Path,
        from: &Path,
        what: What,
        after: State,
    ) -> anyhow::Result<Edit> {
        let text = |dir: &Path| {
            let bytes = fs::read(dir.join("SKILL.md"));
            String::from_utf8_lossy(&bytes.unwrap_or_default()).into_owned()
        };
        let lines = hunks(&text(path), &text(from), 0);
        let gone = Self::remove(env, path)?;
        Ok(Edit {
            what,
            lines,
            after,
            ..gone
        })
    }

    /// Points a link that exists to another place.
    pub fn relink(env: &Env, path: &Path, to: &Path) -> anyhow::Result<Edit> {
        let gone = Self::remove(env, path)?;
        Ok(Edit {
            what: What::NewLink { to: to.into() },
            after: State::Link(to.into()),
            ..gone
        })
    }

    pub(crate) fn remove_instruction(env: &Env, path: &Path) -> anyhow::Result<Edit> {
        is_ours(env, path)?;
        let before = State::read(path)?;
        ensure!(
            matches!(before, State::File { .. }),
            "expected an instruction file"
        );
        Ok(Edit {
            path: path.to_path_buf(),
            what: What::RemoveFile,
            lines: hunks(&before.text(), "", 0),
            before,
            after: State::Absent,
        })
    }

    /// Takes away a link, or moves a folder to the Trash.
    pub fn remove(env: &Env, path: &Path) -> anyhow::Result<Edit> {
        let path = place(path);
        is_ours(env, &path)?;
        let before = State::read(&path)?;
        let what = match &before {
            State::Link(_) => What::RemoveLink,
            State::Folder(tree) => What::RemoveFolder { files: files(tree) },
            _ => bail!("{} is not a skill folder", env.short(&path)),
        };
        Ok(Edit {
            path,
            what,
            lines: Vec::new(),
            before,
            after: State::Absent,
        })
    }

    /// Makes a folder from texts, by their path from there. Only what `can_run` names can be started
    /// as a program. An older folder at the place goes to the Trash.
    pub(crate) fn folder(
        env: &Env,
        path: &Path,
        texts: &BTreeMap<String, String>,
        can_run: &BTreeSet<String>,
        from: &str,
    ) -> anyhow::Result<Edit> {
        let mut tree = Tree::from([(PathBuf::new(), Node::Folder { mode: 0o755 })]);
        for (at, text) in texts {
            let mode = if can_run.contains(at) { 0o755 } else { 0o644 };
            let at = Path::new(at);
            for above in at.ancestors().skip(1) {
                tree.insert(above.into(), Node::Folder { mode: 0o755 });
            }
            let bytes = text.clone().into_bytes();
            tree.insert(at.into(), Node::File { bytes, mode });
        }
        // Agents follow this text, so you see all of it before it is here.
        let shown = |texts: &BTreeMap<String, String>| {
            let title = |path: &str| match (texts.len(), can_run.contains(path)) {
                (_, true) => format!("── {path}, a program ──\n"),
                (1, _) => String::new(),
                _ => format!("── {path} ──\n"),
            };
            let all: Vec<String> = texts.iter().map(|(p, t)| title(p) + t.trim_end()).collect();
            all.join("\n\n")
        };
        let files = texts.len();
        let from = PathBuf::from(from);
        let after = State::Folder(tree);
        if path.symlink_metadata().is_err() {
            return Ok(Edit {
                lines: hunks("", &shown(texts), 0),
                ..Self::fresh(env, path, What::NewFolder { from, files }, after)?
            });
        }
        let gone = Self::remove(env, path)?;
        let State::Folder(old) = &gone.before else {
            bail!("{} is a link", env.short(path));
        };
        let old = old.iter().filter_map(|(at, node)| match node {
            Node::File { bytes, .. } if !at.ends_with(".DS_Store") => {
                let text = String::from_utf8_lossy(bytes).into_owned();
                Some((at.to_string_lossy().into_owned(), text))
            }
            _ => None,
        });
        Ok(Edit {
            what: What::SwapForCopy { from },
            lines: hunks(&shown(&old.collect()), &shown(texts), 0),
            after,
            ..gone
        })
    }
}

/// Names exactly these edits to exactly these files. An apply with an old stamp is refused.
pub fn stamp(edits: &[Edit]) -> String {
    let mut hash = Sha256::new();
    for edit in edits {
        hash.update(edit.path.as_os_str().as_encoded_bytes());
        hash.update(edit.before.hash());
        hash.update(edit.after.hash());
    }
    crate::hash::sha256_finish(hash)
}

/// A change that was made, newest first in `history`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Receipt {
    pub id: String,
    /// The id of the fix, or what you did to the skill.
    pub fix: String,
    /// The skill you changed yourself. `None` for a repair.
    #[serde(default)]
    pub skill: Option<String>,
    pub title: String,
    /// Seconds since 1970.
    pub at: i64,
    pub undone: bool,
    pub files: Vec<Changed>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Changed {
    pub path: PathBuf,
    before: Saved,
    /// Hash of what the change left there. Anything else means that the file changed later.
    after: String,
    /// Folders the change made, the outermost first.
    made: Vec<PathBuf>,
}

impl Changed {
    /// Whether nothing was at the path before this change.
    pub(crate) fn created(&self) -> bool {
        matches!(self.before, Saved::Absent)
    }
}

/// What was in a file or folder is next to the receipt, named after its place in the list.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Saved {
    Absent,
    File { mode: u32 },
    Link { to: PathBuf },
    Folder,
}

fn folder(env: &Env) -> PathBuf {
    crate::store::folder(env).join("changes")
}

/// What a change is called in the history.
pub struct Label<'a> {
    pub fix: &'a str,
    pub title: &'a str,
    pub skill: Option<&'a str>,
}

pub fn apply(env: &Env, label: Label, edits: &[Edit]) -> anyhow::Result<Receipt> {
    ensure!(!edits.is_empty(), "there is nothing to change");
    // Recheck ownership after the preview and before creating a receipt or writing any file.
    super::protection::check(env, edits)?;
    for edit in edits {
        ensure!(
            State::read(&edit.path)? == edit.before,
            "{} has changed since the preview",
            edit.path.display()
        );
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?;
    let mut receipt = Receipt {
        id: format!("{}-{:03}", now.as_secs(), now.subsec_millis()),
        fix: label.fix.into(),
        title: label.title.into(),
        skill: label.skill.map(String::from),
        at: now.as_secs() as i64,
        undone: false,
        files: Vec::new(),
    };
    let dir = folder(env).join(&receipt.id);
    let mut private = fs::DirBuilder::new();
    private.mode(0o700).recursive(true).create(folder(env))?;
    // Fails when the folder exists, so that two changes never share one.
    private.recursive(false).create(&dir)?;
    for (i, edit) in edits.iter().enumerate() {
        let before = match &edit.before {
            State::Absent => Saved::Absent,
            State::Link(to) => Saved::Link { to: to.clone() },
            State::File { bytes, mode } => {
                let saved = State::File {
                    bytes: bytes.clone(),
                    mode: 0o600,
                };
                saved.put(&dir.join(i.to_string()))?;
                Saved::File { mode: *mode }
            }
            State::Folder(_) => {
                edit.before.put(&dir.join(i.to_string()))?;
                Saved::Folder
            }
        };
        let missing = edit.path.ancestors().skip(1).take_while(|a| !a.exists());
        let mut made: Vec<PathBuf> = missing.map(Path::to_path_buf).collect();
        made.reverse();
        receipt.files.push(Changed {
            path: edit.path.clone(),
            before,
            after: edit.after.hash(),
            made,
        });
    }
    // Saved before the first write, so that a run stopped halfway can still be undone.
    save(&dir, &receipt)?;
    let states: Vec<_> = edits.iter().map(|e| (&*e.path, &e.after)).collect();
    if let Err(error) = put_all(env, &states) {
        restore(env, &dir, &receipt).context("the change failed, and so did putting it back")?;
        fs::remove_dir_all(&dir)?;
        return Err(error.context("nothing was changed"));
    }
    crate::origin::carry(env, &receipt, edits);
    Ok(receipt)
}

pub fn undo(env: &Env, id: &str) -> anyhow::Result<Receipt> {
    let all = history(env)?;
    let at = all.iter().position(|r| r.id == id);
    let (newer, rest) = all.split_at(at.with_context(|| format!("there is no change {id}"))?);
    let mut receipt = rest[0].clone();
    ensure!(!receipt.undone, "this change was already undone");
    let dir = folder(env).join(&receipt.id);
    let shares = |r: &&Receipt| {
        let mut files = r.files.iter();
        !r.undone && files.any(|f| receipt.files.iter().any(|own| own.path == f.path))
    };
    restore(env, &dir, &receipt).map_err(|e| match newer.iter().find(shares) {
        Some(newer) => e.context(format!("undo “{}” first", newer.title)),
        None => e,
    })?;
    receipt.undone = true;
    save(&dir, &receipt)?;
    for i in 0..receipt.files.len() {
        let saved = dir.join(i.to_string());
        let _ = fs::remove_file(&saved).or_else(|_| fs::remove_dir_all(&saved));
    }
    Ok(receipt)
}

/// Checks every file before it writes the first one.
fn restore(env: &Env, dir: &Path, receipt: &Receipt) -> anyhow::Result<()> {
    let mut work = Vec::new();
    for (i, file) in receipt.files.iter().enumerate() {
        let before = match &file.before {
            Saved::Absent => State::Absent,
            Saved::Link { to } => State::Link(to.clone()),
            Saved::File { mode } => State::File {
                bytes: fs::read(dir.join(i.to_string())).context("the saved original is gone")?,
                mode: *mode,
            },
            Saved::Folder => match State::read(&dir.join(i.to_string()))? {
                State::Absent => bail!("the saved original is gone"),
                saved => saved,
            },
        };
        if receipt.fix == super::projects::FIX {
            super::projects::validate_target(env, &file.path)?;
        }
        let current = State::read(&file.path)?;
        if current == before {
            continue;
        }
        ensure!(
            current.hash() == file.after,
            "{} was edited after this change, so undoing would lose that edit",
            file.path.display()
        );
        work.push((&*file.path, before));
    }
    let states: Vec<_> = work.iter().map(|(path, state)| (*path, state)).collect();
    put_all(env, &states)?;
    for made in receipt.files.iter().rev().flat_map(|f| f.made.iter().rev()) {
        // Fails when the folder holds something else by now, and then it has to stay.
        let _ = fs::remove_dir(made);
    }
    Ok(())
}

fn save(dir: &Path, receipt: &Receipt) -> anyhow::Result<()> {
    let state = State::File {
        bytes: serde_json::to_vec_pretty(receipt)?,
        mode: 0o600,
    };
    state.put(&dir.join("change.json"))
}

pub fn history(env: &Env) -> anyhow::Result<Vec<Receipt>> {
    let mut out: Vec<Receipt> = Vec::new();
    for dir in fs::read_dir(folder(env)).into_iter().flatten().flatten() {
        // Without this file the change stopped before its first write.
        if let Ok(text) = fs::read(dir.path().join("change.json")) {
            let what = || format!("reading {}", dir.path().display());
            out.push(serde_json::from_slice(&text).with_context(what)?);
        }
    }
    out.sort_by(|a, b| b.id.cmp(&a.id));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_linux_trash_records_where_a_folder_came_from() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path().canonicalize().unwrap();
        let at = home.join("my skills/notes");
        for _ in 0..2 {
            fs::create_dir_all(&at).unwrap();
            xdg_trash(&home, &at, OsStr::new("notes")).unwrap();
            assert!(!at.exists());
        }
        let root = home.join(".local/share/Trash");
        assert!(root.join("files/notes").is_dir());
        assert!(root.join("files/notes 2").is_dir());
        let note = fs::read_to_string(root.join("info/notes 2.trashinfo")).unwrap();
        assert!(note.starts_with("[Trash Info]\nPath=/"), "{note}");
        assert!(
            note.contains("/my%20skills/notes\nDeletionDate=2"),
            "{note}"
        );
        assert!(xdg_trash(&home, &at, OsStr::new("gone")).is_err());
        assert!(!root.join("info/gone.trashinfo").exists());
    }
}
