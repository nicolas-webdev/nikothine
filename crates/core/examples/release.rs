//! The maintainer's tool for signed releases. `scripts/package.sh` calls it.
//!
//!   cargo run -q -p nikothine-core --example release -- <command>
//!
//!   keygen [FILE]        make a new private key and print its public key
//!   public               print the public key of the signing key
//!   sign DIR VERSION COMMIT DATE NOTES_URL ASSET...
//!                        write DIR/release.json and DIR/release.json.sig
//!   verify DIR           check a signed release folder against release-key.pub
//!
//! The signing key is NIKOTHINE_SIGNING_KEY (a path or the key itself), or else
//! ~/.config/nikothine-release/signing.key. The private key is never printed.
use std::fs::{self, DirBuilder, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result, anyhow, bail, ensure};
use nikothine_core::machine::self_update::manifest::{
    self, Asset, MANIFEST, Manifest, SCHEMA, SECRET_PREFIX, SIGNATURE, Signer,
};
use sha2::{Digest, Sha256};

const USAGE: &str = "Usage: release keygen [FILE] | public | sign DIR VERSION COMMIT DATE NOTES_URL ASSET... | verify DIR";

fn default_key() -> Result<PathBuf> {
    let home = std::env::home_dir().context("No home folder.")?;
    Ok(home.join(".config/nikothine-release/signing.key"))
}

fn trusted() -> Result<Vec<Vec<u8>>> {
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("release-key.pub");
    manifest::public_keys(&fs::read_to_string(file)?).map_err(|e| anyhow!(e))
}

fn signer() -> Result<Signer> {
    let given = std::env::var("NIKOTHINE_SIGNING_KEY").unwrap_or_default();
    let given = given.trim();
    if given.starts_with(SECRET_PREFIX) {
        return Signer::parse(given).map_err(|e| anyhow!(e));
    }
    let path = if given.is_empty() {
        default_key()?
    } else {
        PathBuf::from(given)
    };
    // The value may be a mistyped secret, so it is not repeated.
    let meta = fs::metadata(&path).map_err(|_| {
        anyhow!(
            "No signing key found. Set NIKOTHINE_SIGNING_KEY or run `keygen` to create ~/.config/nikothine-release/signing.key."
        )
    })?;
    ensure!(
        meta.is_file() && meta.len() < 1024,
        "The signing key file is not valid."
    );
    ensure!(
        meta.permissions().mode() & 0o077 == 0,
        "Others can read the signing key file. Run chmod 600 on it."
    );
    let text = fs::read_to_string(&path).map_err(|_| anyhow!("The signing key is not valid."))?;
    Signer::parse(&text).map_err(|e| anyhow!(e))
}

fn keygen(path: PathBuf) -> Result<()> {
    let dir = path
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    let (signer, secret) = Signer::generate().map_err(|e| anyhow!(e))?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path)
        .with_context(|| {
            format!(
                "Could not create {}. An existing key is never replaced.",
                path.display()
            )
        })?;
    file.write_all(secret.as_bytes())?;
    file.sync_all()?;
    eprintln!("Private key written to {}.", path.display());
    eprintln!("Add this public key to crates/core/release-key.pub:");
    println!("{}", manifest::encode(&signer.public()));
    Ok(())
}

fn describe(dir: &Path, name: &str) -> Result<Asset> {
    ensure!(
        manifest::asset_name(name),
        "'{name}' is not a valid asset name."
    );
    let bytes = fs::read(dir.join(name)).with_context(|| format!("Could not read {name}."))?;
    Ok(Asset {
        name: name.into(),
        size: bytes.len() as u64,
        sha256: Sha256::digest(&bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect(),
    })
}

fn sign(args: &[&str]) -> Result<()> {
    let [dir, version, commit, date, notes, assets @ ..] = args else {
        bail!(USAGE);
    };
    let dir = Path::new(dir);
    let signer = signer()?;
    let keys = trusted()?;
    ensure!(
        keys.contains(&signer.public()),
        "The signing key does not match any key in crates/core/release-key.pub."
    );
    let release = Manifest {
        schema: SCHEMA,
        version: (*version).into(),
        commit: (*commit).into(),
        date: (*date).into(),
        notes_url: (*notes).into(),
        assets: assets
            .iter()
            .map(|name| describe(dir, name))
            .collect::<Result<_>>()?,
    };
    release.validate().map_err(|e| anyhow!(e))?;
    let mut body = serde_json::to_vec_pretty(&release)?;
    body.push(b'\n');
    let signature = signer.sign(&body).map_err(|e| anyhow!(e))?;
    manifest::verify(&body, signature.as_bytes(), &keys).map_err(|e| anyhow!(e))?;
    fs::write(dir.join(MANIFEST), body)?;
    fs::write(dir.join(SIGNATURE), signature)?;
    Ok(())
}

fn verify(dir: &Path) -> Result<()> {
    let body = fs::read(dir.join(MANIFEST)).context("release.json is missing.")?;
    let signature = fs::read(dir.join(SIGNATURE)).unwrap_or_default();
    let release = manifest::verify(&body, &signature, &trusted()?).map_err(|e| anyhow!(e))?;
    for asset in &release.assets {
        ensure!(
            describe(dir, &asset.name)? == *asset,
            "{} does not match release.json.",
            asset.name
        );
    }
    println!(
        "nikothine {} ({}) is signed and complete.",
        release.version, release.commit
    );
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["keygen"] => keygen(default_key()?),
        ["keygen", path] => keygen(path.into()),
        ["public"] => {
            println!("{}", manifest::encode(&signer()?.public()));
            Ok(())
        }
        ["sign", ref rest @ ..] => sign(rest),
        ["verify", dir] => verify(Path::new(dir)),
        _ => bail!(USAGE),
    }
}
