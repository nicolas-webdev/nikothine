//! Rebuilds the Linux helpers kept on this Mac from the commit being installed.
use super::super::{HELPER_IDS, helper_installed, helper_triples, install_file};
use super::*;

const SCRIPT: &str = "scripts/build-linux-helpers.sh";
/// The exit code of the script when the cross toolchain is missing.
const NO_TOOLCHAIN: i32 = 3;
const RETRY: &str = "Then run `nikothine update` or choose Update Linux helpers in Settings.";

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Helper {
    pub id: &'static str,
    pub path: PathBuf,
    pub hash: String,
    pub build: Build,
}

impl Helper {
    fn arch(&self) -> &'static str {
        self.id.trim_start_matches("linux-")
    }

    fn triple(&self) -> &'static str {
        helper_triples(self.id)[0]
    }

    /// Whether this helper should move to `target`. `shown` is the build installed here.
    pub fn behind(&self, target: &str, shown: &Build) -> bool {
        if self.build.is(target) {
            return false;
        }
        let (Some(mine), Some(theirs)) = (&self.build.version, &shown.version) else {
            return true;
        };
        if shown.is(target) {
            // Catching up only. A helper newer than the installed app is left alone.
            check_upgrade(Some(mine), Some(theirs)).is_ok()
        } else {
            release(mine) <= release(theirs)
        }
    }
}

pub(super) fn installed(env: &LocalEnv) -> Result<Vec<Helper>, String> {
    let mut helpers = Vec::new();
    for id in HELPER_IDS {
        let path = helper_installed(env, id);
        if let Some(hash) = file_hash(&path)? {
            let build = Build::read(&path, embedded_version(&path));
            helpers.push(Helper {
                id,
                path,
                hash,
                build,
            });
        }
    }
    Ok(helpers)
}

/// A 64-bit little-endian ELF executable for `arch`.
pub(super) fn linux_executable(bytes: &[u8], arch: &str) -> bool {
    let machine = match arch {
        "aarch64" => 183,
        "x86_64" => 62,
        _ => return false,
    };
    bytes.len() >= 64 && bytes.starts_with(b"\x7fELF\x02\x01") && bytes[18..20] == [machine, 0]
}

#[derive(Default)]
pub(super) struct Built {
    parts: Vec<Part>,
    staged: Option<PathBuf>,
    pub skipped: Option<String>,
}

impl Built {
    pub fn parts(&self) -> Vec<Part> {
        self.parts
            .iter()
            .map(|p| Part {
                id: p.id.clone(),
                path: p.path.clone(),
                installed: p.installed.clone(),
                version: p.version.clone(),
                available: p.available.clone(),
                available_version: p.available_version.clone(),
                built: p.built,
            })
            .collect()
    }

    pub fn installed(&self, env: &LocalEnv) -> Result<Vec<Part>, String> {
        let mut parts = self.parts();
        for part in &mut parts {
            part.installed = file_hash(&helper_installed(env, &part.id))?;
        }
        Ok(parts)
    }

    pub fn paths(&self) -> Vec<String> {
        self.parts.iter().map(|p| p.path.clone()).collect()
    }
}

impl Drop for Built {
    fn drop(&mut self) {
        if let Some(dir) = &self.staged {
            let _ = fs::remove_dir_all(dir);
        }
    }
}

type BuildStep<'a> = dyn Fn(&[&str], &str, Duration, &mut Log) -> Result<(), String> + 'a;

impl Updater {
    /// The environment that installs exactly the helpers just built.
    pub(super) fn pinned(&self, built: &Built) -> LocalEnv {
        LocalEnv {
            home: self.env.home.clone(),
            system_apps: self.env.system_apps.clone(),
            build_root: self.clone_dir(),
            running_app: self.env.running_app.clone(),
            running_exe: None,
            override_app: None,
            override_cli: None,
            override_helpers: built.staged.clone(),
            released: false,
        }
    }

    /// Never fails the update: what went wrong is told in `skipped`.
    pub(super) fn build_helpers(
        &self,
        wanted: &[&Helper],
        commit: &str,
        build: &BuildStep,
        log: &mut Log,
    ) -> Built {
        let names = wanted
            .iter()
            .map(|h| h.arch())
            .collect::<Vec<_>>()
            .join(" and ");
        let mut args = vec!["/bin/sh", SCRIPT, "--check"];
        args.extend(wanted.iter().map(|h| h.arch()));
        let result = (|| {
            let dir = self.clone_dir();
            if !super::super::regular_file(&dir.join(SCRIPT)) {
                return Err(format!("Commit {} has no {SCRIPT}.", short(commit)));
            }
            let mut command = self.command(Path::new("/bin/sh"), &dir)?;
            command
                .args(&args[1..])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let ran = run(&mut command, "The toolchain check", GIT_LIMIT, true, None)?;
            log.line(ran.out.trim_end());
            log.line(ran.err.trim_end());
            if ran.code == Some(NO_TOOLCHAIN) {
                let missing = ran
                    .err
                    .lines()
                    .next()
                    .and_then(|l| l.split_once("missing:"))
                    .map(|(_, m)| m.split_whitespace().collect::<Vec<_>>().join(", "))
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| "zig or cargo-zigbuild".into());
                return Err(format!(
                    "The cross toolchain is missing ({missing}). Install it with `brew install zig`, \
                     `cargo install cargo-zigbuild --locked` and \
                     `rustup target add aarch64-unknown-linux-musl x86_64-unknown-linux-musl`. {RETRY}"
                ));
            }
            if !ran.ok() {
                return Err(format!(
                    "The toolchain check failed: {}. {RETRY}",
                    last_line(&ran.err)
                ));
            }
            args.remove(2);
            build(&args, "Building the Linux helpers", BUILD_LIMIT, log)
                .map_err(|e| format!("{e} {RETRY}"))?;

            let staged = cache(&self.env.home).join("helpers");
            let _ = fs::remove_dir_all(&staged);
            private_dir(&staged)?;
            let mut built = Built {
                parts: Vec::new(),
                staged: Some(staged.clone()),
                skipped: None,
            };
            for helper in wanted {
                let out = dir
                    .join("target")
                    .join(helper.triple())
                    .join("release/nikothine");
                let arch = helper.arch();
                let bytes = fs::read(&out)
                    .ok()
                    .filter(|b| linux_executable(b, arch))
                    .ok_or_else(|| format!("The build produced no Linux {arch} executable."))?;
                let hash = crate::hash::sha256_hex(&bytes);
                let copy = staged.join(helper.id).join("nikothine");
                install_file(
                    &copy,
                    &copy.with_file_name("none"),
                    &bytes,
                    &hash,
                    false,
                    arch,
                )?;
                let version = embedded_version(&copy)
                    .filter(|v| version_commit(v) == Some(short(commit)))
                    .ok_or_else(|| {
                        format!(
                            "The built {arch} helper does not carry commit {}.",
                            short(commit)
                        )
                    })?;
                check_upgrade(helper.build.version.as_deref(), Some(&version))?;
                log.line(&format!("{} {version}", helper.id));
                built.parts.push(Part {
                    id: helper.id.into(),
                    path: text(&helper.path),
                    installed: Some(helper.hash.clone()),
                    version: helper.build.version.clone(),
                    available: Some(hash),
                    built: build_epoch(&version),
                    available_version: Some(version),
                });
            }
            Ok(built)
        })();
        result.unwrap_or_else(|reason| {
            let skipped = format!("Linux helpers ({names}) were skipped. {reason}");
            log.line(&skipped);
            Built {
                parts: Vec::new(),
                staged: None,
                skipped: Some(skipped),
            }
        })
    }
}
