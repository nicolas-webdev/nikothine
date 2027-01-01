//! `release.json`, the signed list of files in one nikothine release.
//! The updater reads it and `examples/release.rs` writes it.
use aws_lc_rs::signature::{ED25519, Ed25519KeyPair, KeyPair, UnparsedPublicKey};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};

pub const MANIFEST: &str = "release.json";
pub const SIGNATURE: &str = "release.json.sig";
pub const SCHEMA: u32 = 1;
pub const MANIFEST_LIMIT: u64 = 256 * 1024;
pub const SIGNATURE_LIMIT: u64 = 4096;
pub const ASSET_LIMIT: u64 = 1024 * 1024 * 1024;
/// Marks the contents of a private key, so it is told apart from a path.
pub const SECRET_PREFIX: &str = "nikothine-signing-key:";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Manifest {
    pub schema: u32,
    pub version: String,
    pub commit: String,
    /// RFC 3339, in UTC.
    pub date: String,
    pub notes_url: String,
    pub assets: Vec<Asset>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Asset {
    pub name: String,
    pub size: u64,
    pub sha256: String,
}

/// Exactly `major.minor.patch`.
pub fn semver(version: &str) -> Option<[u64; 3]> {
    let mut parts = version.split('.');
    let mut next = || {
        let part = parts.next()?;
        let plain = !part.is_empty()
            && part.len() <= 9
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part == "0" || !part.starts_with('0'));
        plain.then(|| part.parse().ok()).flatten()
    };
    let found = [next()?, next()?, next()?];
    parts.next().is_none().then_some(found)
}

fn hex(value: &str, lengths: &[usize]) -> bool {
    lengths.contains(&value.len())
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn asset_name(name: &str) -> bool {
    name.len() <= 100
        && name.starts_with(|c: char| c.is_ascii_alphanumeric())
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

fn https(address: &str) -> bool {
    address.len() <= 500
        && address.starts_with("https://")
        && !address.chars().any(|c| c.is_control() || c.is_whitespace())
        && url::Url::parse(address).is_ok_and(|u| {
            u.host_str().is_some() && u.username().is_empty() && u.password().is_none()
        })
}

impl Manifest {
    pub fn validate(&self) -> Result<(), String> {
        let bad = |what: &str| Err(format!("The release manifest has an invalid {what}."));
        if self.schema != SCHEMA {
            return Err(
                "This release needs a newer updater. Install it again from the website.".into(),
            );
        }
        if semver(&self.version).is_none() {
            return bad("version");
        }
        if !hex(&self.commit, &[40, 64]) {
            return bad("commit");
        }
        if time::OffsetDateTime::parse(&self.date, &time::format_description::well_known::Rfc3339)
            .is_err()
        {
            return bad("date");
        }
        if !https(&self.notes_url) {
            return bad("notes address");
        }
        if self.assets.is_empty() || self.assets.len() > 64 {
            return bad("list of files");
        }
        for (i, asset) in self.assets.iter().enumerate() {
            if !asset_name(&asset.name)
                || self.assets[..i].iter().any(|a| a.name == asset.name)
                || asset.size == 0
                || asset.size > ASSET_LIMIT
                || !hex(&asset.sha256, &[64])
            {
                return bad("file entry");
            }
        }
        Ok(())
    }

    pub fn asset(&self, name: &str) -> Option<&Asset> {
        self.assets.iter().find(|a| a.name == name)
    }
}

/// One base64 key per line or word. Lines starting with `#` are comments.
pub fn public_keys(text: &str) -> Result<Vec<Vec<u8>>, String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.starts_with('#'))
        .flat_map(str::split_whitespace)
        .map(|word| {
            STANDARD
                .decode(word)
                .ok()
                .filter(|k| k.len() == 32)
                .ok_or_else(|| "A release key is not a valid ed25519 public key.".to_string())
        })
        .collect()
}

pub fn encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

/// Checks the signature over the exact bytes before reading any of them.
/// The signature file holds one base64 signature per line.
pub fn verify(manifest: &[u8], signature: &[u8], keys: &[Vec<u8>]) -> Result<Manifest, String> {
    let signature = std::str::from_utf8(signature).unwrap_or_default();
    if signature.trim().is_empty() {
        return Err("The release is not signed. Nothing was installed.".into());
    }
    let trusted = signature
        .split_whitespace()
        .take(8)
        .filter_map(|line| STANDARD.decode(line).ok())
        .filter(|s| s.len() == 64)
        .any(|s| {
            keys.iter().any(|key| {
                UnparsedPublicKey::new(&ED25519, key)
                    .verify(manifest, &s)
                    .is_ok()
            })
        });
    if !trusted {
        return Err("The signature of the release is not valid. Nothing was installed.".into());
    }
    let manifest: Manifest = serde_json::from_slice(manifest)
        .map_err(|_| "The release manifest could not be read.".to_string())?;
    manifest.validate()?;
    Ok(manifest)
}

/// A private signing key. It has no `Debug`, so it cannot be printed by accident.
pub struct Signer(Ed25519KeyPair);

impl Signer {
    /// A new key and the text to store for it.
    pub fn generate() -> Result<(Self, String), String> {
        let mut seed = [0u8; 32];
        aws_lc_rs::rand::fill(&mut seed).map_err(|_| "No randomness available.".to_string())?;
        let stored = format!("{SECRET_PREFIX}{}\n", encode(&seed));
        Ok((Self::from_seed(&seed)?, stored))
    }

    pub fn from_seed(seed: &[u8]) -> Result<Self, String> {
        Ed25519KeyPair::from_seed_unchecked(seed)
            .map(Signer)
            .map_err(|_| "The signing key is not valid.".into())
    }

    pub fn parse(text: &str) -> Result<Self, String> {
        let seed = text
            .trim()
            .strip_prefix(SECRET_PREFIX)
            .and_then(|s| STANDARD.decode(s).ok())
            .filter(|s| s.len() == 32)
            .ok_or("The signing key is not valid.")?;
        Self::from_seed(&seed)
    }

    pub fn public(&self) -> Vec<u8> {
        self.0.public_key().as_ref().to_vec()
    }

    pub fn sign(&self, manifest: &[u8]) -> Result<String, String> {
        let signature = self
            .0
            .try_sign(manifest)
            .map_err(|_| "Signing failed.".to_string())?;
        Ok(format!("{}\n", encode(signature.as_ref())))
    }
}
