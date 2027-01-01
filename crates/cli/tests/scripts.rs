//! The scripts in `scripts/`, run in a scratch repository with stand-in tools.
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

struct Repo(PathBuf);

impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Repo {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("nikothine-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let repo = Repo(fs::canonicalize(root).unwrap());
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts");
        for script in ["check.sh", "release.sh", "build-linux-helpers.sh"] {
            repo.exe(
                &format!("repo/scripts/{script}"),
                &fs::read_to_string(source.join(script)).unwrap(),
            );
        }
        fs::create_dir_all(repo.0.join("home")).unwrap();
        repo
    }

    fn write(&self, path: &str, body: &str) {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    }

    fn exe(&self, path: &str, body: &str) {
        self.write(path, body);
        fs::set_permissions(self.0.join(path), fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.0.join(path)).unwrap()
    }

    fn run(&self, program: &str, args: &[&str]) -> Output {
        Command::new(program)
            .args(args)
            .current_dir(self.0.join("repo"))
            .env_clear()
            .env("HOME", self.0.join("home"))
            .env("ROOT", &self.0)
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.0.join("bin").display()),
            )
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap()
    }

    fn git(&self, args: &[&str]) {
        let mut all = vec!["-c", "user.name=T", "-c", "user.email=t@example.com"];
        all.extend(args);
        assert!(self.run("git", &all).status.success(), "{args:?}");
    }
}

fn text(out: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
}

#[test]
fn release_bumps_checks_and_restores_on_failure() {
    let repo = Repo::new("release");
    for tool in ["cargo", "pnpm", "node"] {
        repo.exe(
            &format!("bin/{tool}"),
            &format!("#!/bin/sh\necho \"$(umask) {tool} $*\" >> \"$ROOT/calls\"\n[ ! -e \"$ROOT/fail\" ]\n"),
        );
    }
    repo.write(
        "repo/Cargo.toml",
        "[workspace.package]\nversion = \"0.2.0\"\n\n[other]\nversion = \"9.9.9\"\n",
    );
    repo.write(
        "repo/Cargo.lock",
        "name = \"nikothine-core\"\nversion = \"0.2.0\"\n\nname = \"serde\"\nversion = \"0.2.0\"\n",
    );
    repo.write(
        "repo/apps/desktop/package.json",
        "{\n  \"version\": \"0.2.0\",\n}\n",
    );
    repo.write(
        "repo/apps/gateway/package.json",
        "{\n  \"version\": \"0.2.0\",\n}\n",
    );
    repo.write(
        "repo/apps/desktop/src-tauri/tauri.conf.json",
        "{\n  \"version\": \"0.2.0\",\n}\n",
    );
    repo.write(
        "repo/CHANGELOG.md",
        "# Changelog\n\n## [Unreleased]\n\n- New.\n\n## [0.2.0] - 2027-01-01\n",
    );
    repo.git(&["init", "-q"]);
    repo.git(&["add", "."]);
    repo.git(&["commit", "-qm", "one"]);
    repo.git(&["tag", "v0.2.0"]);
    let release = |v: &str| {
        repo.run(
            "/bin/sh",
            &["-c", &format!("umask 077; scripts/release.sh {v}")],
        )
    };

    for (bad, why) in [
        ("0.1.9", "older"),
        ("0.2.0", "already exists"),
        ("0.3.0-beta", "not a version"),
    ] {
        assert!(text(&release(bad)).contains(why), "{bad}");
    }
    repo.write("repo/stray", "");
    assert!(text(&release("0.3.0")).contains("stray"));
    fs::remove_file(repo.0.join("repo/stray")).unwrap();

    repo.write("fail", "");
    assert!(!release("0.3.0").status.success());
    assert!(
        repo.run("git", &["status", "--porcelain"])
            .stdout
            .is_empty()
    );
    fs::remove_file(repo.0.join("fail")).unwrap();
    fs::remove_file(repo.0.join("calls")).unwrap();

    let out = release("v0.10.0");
    assert!(out.status.success(), "{}", text(&out));
    assert!(text(&out).contains("git tag -a v0.10.0"));
    let calls = repo.read("calls");
    assert_eq!(calls.lines().count(), 13);
    assert!(
        calls
            .lines()
            .all(|l| l.starts_with("0022 ") || l.starts_with("022 "))
    );
    assert!(
        calls.contains("cargo fmt --all --check")
            && calls.contains("pnpm --dir apps/gateway build")
    );
    for call in ["check", "test", "build"] {
        assert!(calls.contains(&format!("pnpm --dir apps/site {call}\n")));
    }
    assert!(calls.contains("node scripts/check-docs.mjs"));
    assert!(
        repo.read("repo/Cargo.toml")
            .contains("\"0.10.0\"\n\n[other]\nversion = \"9.9.9\"")
    );
    assert!(
        repo.read("repo/Cargo.lock")
            .contains("\"0.10.0\"\n\nname = \"serde\"\nversion = \"0.2.0\"")
    );
    assert!(
        repo.read("repo/apps/desktop/package.json")
            .contains("0.10.0")
    );
    assert!(
        repo.read("repo/apps/gateway/package.json")
            .contains("0.10.0")
    );
    assert!(
        repo.read("repo/apps/desktop/src-tauri/tauri.conf.json")
            .contains("0.10.0")
    );
    assert!(
        repo.read("repo/CHANGELOG.md")
            .contains("## [Unreleased]\n\n## [0.10.0] - ")
    );
    assert_eq!(
        String::from_utf8_lossy(&repo.run("git", &["tag"]).stdout),
        "v0.2.0\n"
    );

    // The same untagged version can be prepared again, but a new one needs notes.
    assert!(!repo.0.join("repo/apps/site").exists());
    repo.write(
        "repo/apps/site/package.json",
        "{\n  \"version\": \"0.2.0\",\n}\n",
    );
    repo.git(&["add", "apps/site"]);
    repo.write("fail", "");
    assert!(!release("0.10.0").status.success());
    assert!(repo.read("repo/apps/site/package.json").contains("0.2.0"));
    fs::remove_file(repo.0.join("fail")).unwrap();
    assert!(release("0.10.0").status.success());
    assert!(repo.read("repo/apps/site/package.json").contains("0.10.0"));
    assert!(text(&release("0.11.0")).contains("add notes"));
}

#[test]
fn helpers_are_checked_built_and_installed() {
    let repo = Repo::new("helpers");
    let build = |args: &[&str]| repo.run("scripts/build-linux-helpers.sh", args);
    repo.exe("bin/rustc", "#!/bin/sh\necho \"$ROOT/sysroot\"\n");
    repo.exe(
        "bin/cargo",
        r#"#!/bin/sh
for t; do :; done
case $t in aarch64*) m=267;; *) m=076;; esac
type=1; [ -e "$ROOT/dynamic" ] && type=3
mkdir -p "$CARGO_TARGET_DIR/$t/release"
{ printf '\177ELF\002\001'; head -c 12 /dev/zero; printf "\\$m"; head -c 13 /dev/zero
  printf '\100'; head -c 21 /dev/zero; printf '\070\000\001\000'; head -c 6 /dev/zero
  printf "\\$type"; head -c 55 /dev/zero; cat "$ROOT/mark" 2>/dev/null || :; } > "$CARGO_TARGET_DIR/$t/release/nikothine"
"#,
    );
    let out = build(&["--check"]);
    assert_eq!(out.status.code(), Some(3));
    assert!(text(&out).contains("missing: zig cargo-zigbuild aarch64-unknown-linux-musl"));
    assert_eq!(build(&["sparc"]).status.code(), Some(2));

    for tool in ["zig", "cargo-zigbuild"] {
        repo.exe(&format!("bin/{tool}"), "#!/bin/sh\n");
    }
    for arch in ["aarch64", "x86_64"] {
        fs::create_dir_all(
            repo.0
                .join(format!("sysroot/lib/rustlib/{arch}-unknown-linux-musl/lib")),
        )
        .unwrap();
    }
    assert!(build(&["--check"]).status.success());

    repo.write("dynamic", "");
    assert!(text(&build(&["aarch64"])).contains("dynamically linked"));
    fs::remove_file(repo.0.join("dynamic")).unwrap();

    let out = build(&["--install"]);
    assert!(out.status.success(), "{}", text(&out));
    let dir = repo
        .0
        .join("home/Library/Application Support/nikothine/helpers/linux-x86_64");
    let first = fs::read(dir.join("nikothine")).unwrap();
    repo.write("mark", "next");
    assert!(build(&["--install", "x86_64"]).status.success());
    assert!(fs::read(dir.join("nikothine")).unwrap().ends_with(b"next"));
    assert_eq!(
        fs::read(dir.join(".nikothine-backups/previous")).unwrap(),
        first
    );
}
