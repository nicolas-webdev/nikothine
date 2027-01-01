//! Unpacks a release tarball. Only plain files and folders below one expected
//! name are accepted. Links of any kind, absolute paths and `..` are refused.
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Read};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

const BLOCK: usize = 512;
const MOST_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MOST_ENTRIES: usize = 10_000;
const MOST_HEADER: u64 = 64 * 1024;

const BROKEN: &str = "The downloaded archive is damaged.";

fn unsafe_entry(what: &str) -> String {
    format!("The downloaded archive holds {what}. Nothing was installed.")
}

fn field(bytes: &[u8]) -> &[u8] {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    &bytes[..end]
}

fn octal(bytes: &[u8]) -> Result<u64, String> {
    let text = std::str::from_utf8(field(bytes))
        .map_err(|_| BROKEN)?
        .trim();
    if text.is_empty() {
        return Ok(0);
    }
    if !text.bytes().all(|b| (b'0'..=b'7').contains(&b)) {
        return Err(BROKEN.into());
    }
    u64::from_str_radix(text, 8).map_err(|_| BROKEN.into())
}

fn read_block(from: &mut impl Read) -> Result<Option<[u8; BLOCK]>, String> {
    let mut block = [0u8; BLOCK];
    let mut filled = 0;
    while filled < BLOCK {
        match from.read(&mut block[filled..]) {
            Ok(0) if filled == 0 => return Ok(None),
            Ok(0) => return Err(BROKEN.into()),
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(_) => return Err(BROKEN.into()),
        }
    }
    Ok(Some(block))
}

fn skip_padding(from: &mut impl Read, size: u64) -> Result<(), String> {
    let rest = (BLOCK as u64 - size % BLOCK as u64) % BLOCK as u64;
    copy(from, &mut io::sink(), rest)
}

fn copy(from: &mut impl Read, to: &mut impl io::Write, size: u64) -> Result<(), String> {
    match io::copy(&mut from.take(size), to) {
        Ok(n) if n == size => Ok(()),
        _ => Err(BROKEN.into()),
    }
}

fn small(from: &mut impl Read, size: u64) -> Result<Vec<u8>, String> {
    if size > MOST_HEADER {
        return Err(BROKEN.into());
    }
    let mut bytes = Vec::new();
    copy(from, &mut bytes, size)?;
    skip_padding(from, size)?;
    Ok(bytes)
}

/// The `path` of a pax header. Other records are ignored, except a size.
fn pax_path(mut records: &[u8]) -> Result<Option<Vec<u8>>, String> {
    let mut path = None;
    while !records.is_empty() {
        let space = records.iter().position(|&b| b == b' ').ok_or(BROKEN)?;
        let length: usize = std::str::from_utf8(&records[..space])
            .ok()
            .and_then(|l| l.parse().ok())
            .ok_or(BROKEN)?;
        if length <= space + 1 || length > records.len() || records[length - 1] != b'\n' {
            return Err(BROKEN.into());
        }
        let record = &records[space + 1..length - 1];
        if let Some(value) = record.strip_prefix(b"path=") {
            path = Some(value.to_vec());
        } else if record.starts_with(b"size=") || record.starts_with(b"GNU.sparse") {
            return Err(unsafe_entry("an unsupported entry"));
        }
        records = &records[length..];
    }
    Ok(path)
}

/// The parts of a relative path that starts with `root`.
fn parts<'a>(name: &'a str, root: &str) -> Result<Vec<&'a str>, String> {
    if name.starts_with('/') || name.contains('\\') || name.chars().any(char::is_control) {
        return Err(unsafe_entry("an unsafe path"));
    }
    let mut parts = Vec::new();
    for part in name.split('/') {
        match part {
            "" | "." => {}
            ".." => return Err(unsafe_entry("an unsafe path")),
            part => parts.push(part),
        }
    }
    if parts.first() != Some(&root) {
        return Err(unsafe_entry("an unexpected file"));
    }
    Ok(parts)
}

fn folder(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => Ok(()),
        Ok(_) => Err(unsafe_entry("conflicting entries")),
        Err(_) => DirBuilder::new()
            .mode(0o755)
            .create(path)
            .and_then(|()| fs::set_permissions(path, fs::Permissions::from_mode(0o755)))
            .map_err(|_| "Could not unpack the download.".into()),
    }
}

/// Unpacks `archive`, a `.tar.gz`, into the empty folder `into`.
/// `single` accepts nothing but one file named `root`.
pub(super) fn unpack(archive: &[u8], into: &Path, root: &str, single: bool) -> Result<(), String> {
    let mut from = io::BufReader::new(flate2::read::GzDecoder::new(archive));
    let mut total = 0u64;
    let mut entries = 0;
    let mut long: Option<Vec<u8>> = None;
    let mut found = false;
    loop {
        let Some(block) = read_block(&mut from)? else {
            return Err(BROKEN.into());
        };
        if block.iter().all(|&b| b == 0) {
            break;
        }
        let sum: u64 = block
            .iter()
            .enumerate()
            .map(|(i, &b)| {
                if (148..156).contains(&i) {
                    32
                } else {
                    u64::from(b)
                }
            })
            .sum();
        if sum != octal(&block[148..156])? {
            return Err(BROKEN.into());
        }
        entries += 1;
        let size = octal(&block[124..136])?;
        total = total.saturating_add(size);
        if entries > MOST_ENTRIES || total > MOST_BYTES {
            return Err(unsafe_entry("too much data"));
        }
        let kind = block[156];
        match kind {
            b'x' => {
                if let Some(path) = pax_path(&small(&mut from, size)?)? {
                    long = Some(path);
                }
                continue;
            }
            b'g' => {
                small(&mut from, size)?;
                continue;
            }
            b'L' => {
                long = Some(field(&small(&mut from, size)?).to_vec());
                continue;
            }
            b'0' | 0 | b'5' => {}
            b'1' | b'2' => return Err(unsafe_entry("a link")),
            _ => return Err(unsafe_entry("an unsupported entry")),
        }
        let name = long.take().unwrap_or_else(|| {
            let mut name = Vec::new();
            let prefix = field(&block[345..500]);
            if block[257..263] == *b"ustar\0" && !prefix.is_empty() {
                name.extend_from_slice(prefix);
                name.push(b'/');
            }
            name.extend_from_slice(field(&block[..100]));
            name
        });
        let name = String::from_utf8(name).map_err(|_| unsafe_entry("an unsafe path"))?;
        let parts = parts(&name, root)?;
        let directory = kind == b'5';
        if (single && (directory || parts.len() != 1))
            || (!single && !directory && parts.len() == 1)
        {
            return Err(unsafe_entry("an unexpected file"));
        }
        let mut path = PathBuf::from(into);
        for part in &parts[..parts.len() - 1] {
            path.push(part);
            folder(&path)?;
        }
        path.push(parts[parts.len() - 1]);
        if directory {
            if size != 0 {
                return Err(BROKEN.into());
            }
            folder(&path)?;
        } else {
            let mode = if octal(&block[100..108])? & 0o111 != 0 {
                0o755
            } else {
                0o644
            };
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(mode)
                .open(&path)
                .map_err(|e| {
                    if e.kind() == io::ErrorKind::AlreadyExists {
                        unsafe_entry("conflicting entries")
                    } else {
                        "Could not unpack the download.".into()
                    }
                })?;
            copy(&mut from, &mut file, size)?;
            file.set_permissions(fs::Permissions::from_mode(mode))
                .map_err(|_| "Could not unpack the download.")?;
            skip_padding(&mut from, size)?;
        }
        found = true;
    }
    if found {
        Ok(())
    } else {
        Err("The downloaded archive is empty.".into())
    }
}
