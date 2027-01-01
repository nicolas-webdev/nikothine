use std::env;
use std::process::Command;

include!("src/machine/source_url.rs");

/// What goes into a build. Notes and docs elsewhere do not make it dirty.
const INPUTS: &[&str] = &[
    ":(top)crates",
    ":(top)apps",
    ":(top)assets",
    ":(top)Cargo.toml",
    ":(top)Cargo.lock",
    ":(top)pnpm-lock.yaml",
    ":(top)pnpm-workspace.yaml",
];

fn git(args: &[&str]) -> Option<String> {
    let output = Command::new("git").args(args).output().ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

fn main() {
    // Worktrees keep HEAD and the branch tip in different Git directories.
    for name in [
        Some("HEAD".into()),
        git(&["symbolic-ref", "-q", "HEAD"]),
        Some("packed-refs".into()),
        Some("config".into()),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(path) = git(&["rev-parse", "--git-path", &name])
            && std::path::Path::new(&path).exists()
        {
            println!("cargo:rerun-if-changed={path}");
        }
    }
    for path in [
        "build.rs",
        "src",
        "../cli/src",
        "../../apps/desktop/src",
        "../../apps/desktop/src-tauri/src",
        "../../apps/desktop/src-tauri/build.rs",
        "../../apps/desktop/src-tauri/tauri.conf.json",
        "../../apps/desktop/src-tauri/capabilities",
        "../../apps/desktop/src-tauri/Cargo.toml",
        "../../apps/desktop/package.json",
        "../../apps/desktop/vite.config.ts",
        "../../apps/desktop/index.html",
        "../cli/Cargo.toml",
        "Cargo.toml",
        "../../Cargo.toml",
        "../../Cargo.lock",
        "../../pnpm-lock.yaml",
    ] {
        if std::path::Path::new(path).exists() {
            println!("cargo:rerun-if-changed={path}");
        }
    }
    let commit = git(&["rev-parse", "--verify", "HEAD"])
        .filter(|head| head.len() >= 12 && head.bytes().all(|b| b.is_ascii_hexdigit()));
    let revision = commit
        .as_ref()
        .map(|head| head[..12].to_string())
        .unwrap_or_else(|| "unknown".into());
    // Kept beside the version, whose shape older installations rely on.
    let mut status = vec![
        "--no-optional-locks",
        "status",
        "--porcelain",
        "--untracked-files=normal",
        "--",
    ];
    status.extend(INPUTS);
    let state = match git(&status) {
        Some(changes) if changes.is_empty() => "clean",
        Some(_) => "dirty",
        None => "unknown",
    };
    let full = commit.as_deref().unwrap_or("unknown");
    println!("cargo:rustc-env=NIKOTHINE_SOURCE={full}:{state}");
    let origin = git(&["config", "--get", "remote.origin.url"])
        .and_then(|url| clean_source_url(&url))
        .unwrap_or_default();
    let origin = channel(&origin);
    addresses();
    println!("cargo:rustc-env=NIKOTHINE_REPOSITORY={origin}");
    println!("cargo:rustc-env=NIKOTHINE_BRANCH=main");
    println!("cargo:rerun-if-env-changed=SOURCE_DATE_EPOCH");
    let built = env::var("SOURCE_DATE_EPOCH")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or_else(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs()
        });
    let date = time::OffsetDateTime::from_unix_timestamp(i64::try_from(built).unwrap())
        .expect("invalid SOURCE_DATE_EPOCH")
        .date();
    let version = env!("CARGO_PKG_VERSION");
    println!("cargo:rustc-env=NIKOTHINE_VERSION={version}+git.{revision}.built.{date}.{built}");
}

/// The repository that releases of this build come from. A fork that builds in
/// GitHub Actions follows its own repository.
fn project() -> String {
    println!("cargo:rerun-if-env-changed=NIKOTHINE_RELEASE_REPOSITORY");
    println!("cargo:rerun-if-env-changed=GITHUB_REPOSITORY");
    println!("cargo:rerun-if-env-changed=GITHUB_ACTIONS");
    let given = |name: &str| env::var(name).ok().filter(|v| !v.is_empty());
    let wanted = given("NIKOTHINE_RELEASE_REPOSITORY")
        .or_else(|| {
            (given("GITHUB_ACTIONS").as_deref() == Some("true"))
                .then(|| given("GITHUB_REPOSITORY"))
                .flatten()
                .map(|slug| format!("https://github.com/{slug}"))
        })
        .unwrap_or_else(|| env!("CARGO_PKG_REPOSITORY").to_owned());
    let wanted = wanted.trim_end_matches('/');
    let wanted = wanted.strip_suffix(".git").unwrap_or(wanted).to_owned();
    assert!(
        wanted.starts_with("https://")
            && clean_source_url(&wanted).as_deref() == Some(wanted.as_str()),
        "NIKOTHINE_RELEASE_REPOSITORY must be a plain https address"
    );
    wanted
}

/// Where messages send people for downloads and docs.
fn addresses() {
    let project = project();
    let declared = env!("CARGO_PKG_REPOSITORY").trim_end_matches('/');
    let declared = declared.strip_suffix(".git").unwrap_or(declared);
    let homepage = env!("CARGO_PKG_HOMEPAGE").trim_end_matches('/');
    let site = if project.eq_ignore_ascii_case(declared) && !homepage.is_empty() {
        homepage.to_owned()
    } else {
        pages_address(&project).unwrap_or_else(|| project.clone())
    };
    println!("cargo:rustc-env=NIKOTHINE_PROJECT={project}");
    println!("cargo:rustc-env=NIKOTHINE_SITE={site}");
}

/// The channel that this build follows for updates, and the keys it trusts.
fn channel(origin: &str) -> String {
    println!("cargo:rerun-if-env-changed=NIKOTHINE_CHANNEL");
    println!("cargo:rerun-if-env-changed=NIKOTHINE_RELEASE_REPOSITORY");
    println!("cargo:rerun-if-changed=release-key.pub");
    println!("cargo:rustc-check-cfg=cfg(nikothine_release)");
    let keys = std::fs::read_to_string("release-key.pub").expect("release-key.pub is missing");
    let keys: Vec<&str> = keys
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .collect();
    for key in &keys {
        assert!(
            key.len() == 44
                && key.ends_with('=')
                && key[..43]
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/'),
            "release-key.pub holds a line that is not an ed25519 public key"
        );
    }
    println!("cargo:rustc-env=NIKOTHINE_RELEASE_KEYS={}", keys.join(" "));
    match env::var("NIKOTHINE_CHANNEL").as_deref() {
        Err(_) | Ok("" | "source") => {
            println!("cargo:rustc-env=NIKOTHINE_BUILT_CHANNEL=source");
            origin.to_owned()
        }
        Ok("release") => {
            assert!(!keys.is_empty(), "release-key.pub holds no public key");
            println!("cargo:rustc-cfg=nikothine_release");
            println!("cargo:rustc-env=NIKOTHINE_BUILT_CHANNEL=release");
            // A local path or an SSH address has no place in a download.
            project()
        }
        Ok(other) => panic!("NIKOTHINE_CHANNEL must be release or source, not {other}"),
    }
}
