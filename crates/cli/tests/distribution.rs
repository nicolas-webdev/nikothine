//! Installing, packaging and publishing releases, offline and in scratch folders.
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const ASSETS: [&str; 13] = [
    "nikothine-macos-arm64.dmg",
    "nikothine-macos-arm64.app.tar.gz",
    "nikothine-cli-macos-arm64.tar.gz",
    "nikothine-cli-linux-arm64.tar.gz",
    "nikothine-cli-linux-x64.tar.gz",
    "nikothine-macos-x64.dmg",
    "nikothine-macos-x64.app.tar.gz",
    "nikothine-cli-macos-x64.tar.gz",
    "install.sh",
    "THIRD_PARTY_LICENSES.txt",
    "SHA256SUMS",
    "release.json",
    "release.json.sig",
];
const CLIS: [&str; 4] = [ASSETS[2], ASSETS[3], ASSETS[4], ASSETS[7]];
const PLIST: &str = "<plist><dict><key>CFBundleIdentifier</key><string>dev.nikothine.desktop</string></dict></plist>";

struct World(PathBuf);

impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn source(path: &str) -> String {
    fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(path),
    )
    .unwrap()
}

fn text(out: &Output) -> String {
    format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
}

fn ok(out: Output) -> String {
    assert!(out.status.success(), "{}", text(&out));
    text(&out)
}

fn refused(out: Output, why: &str) {
    assert!(
        !out.status.success() && text(&out).contains(why),
        "{}",
        text(&out)
    );
}

fn binary(version: &str) -> String {
    format!(
        "#!/bin/sh\n# nikothine-build:{version}+git.aaaaaaaaaaaa.built.2027-01-01.1;\necho nikothine-cli {version}\n"
    )
}

impl World {
    fn new(name: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("nikothine-dist-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let w = World(fs::canonicalize(root).unwrap());
        for dir in ["home", "bin", "repo", "tmp"] {
            fs::create_dir_all(w.0.join(dir)).unwrap();
        }
        for script in ["install", "package", "publish", "build-linux-helpers"] {
            let path = format!("scripts/{script}.sh");
            w.exe(&format!("repo/{path}"), &source(&path));
        }
        w
    }

    fn at(&self, path: &str) -> PathBuf {
        self.0.join(path)
    }

    fn write(&self, path: &str, body: &str) {
        let path = self.at(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
    }

    fn exe(&self, path: &str, body: &str) {
        self.write(path, body);
        fs::set_permissions(self.at(path), fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.at(path)).unwrap()
    }

    fn command(&self, program: &str) -> Command {
        let mut c = Command::new(program);
        c.current_dir(self.at("repo"))
            .env_clear()
            .env("HOME", self.at("home"))
            .env("ROOT", &self.0)
            .env("TMPDIR", self.at("tmp"))
            .env("SHELL", "/bin/zsh")
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin:/usr/sbin:/sbin", self.at("bin").display()),
            )
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null");
        c
    }

    fn sh(&self, script: &str) -> String {
        ok(self
            .command("/bin/sh")
            .args(["-c", script])
            .current_dir(&self.0)
            .output()
            .unwrap())
    }

    fn git(&self, args: &[&str]) -> String {
        let out = self
            .command("git")
            .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
            .args(args)
            .output()
            .unwrap();
        ok(out).trim().to_owned()
    }

    fn platform(&self, os: &str, arch: &str) {
        self.exe(
            "bin/uname",
            &format!("#!/bin/sh\ncase $1 in -s) echo {os};; *) echo {arch};; esac\n"),
        );
        self.exe("bin/sysctl", "#!/bin/sh\necho 0\n");
        self.exe("bin/sw_vers", "#!/bin/sh\necho 15.1\n");
        self.exe(
            "bin/codesign",
            "#!/bin/sh\necho \"codesign $*\" >> \"$ROOT/calls\"\n",
        );
    }

    /// A release folder laid out like GitHub's.
    fn release(&self, version: &str) -> String {
        let dir = format!("server/releases/download/v{version}");
        self.exe("src/nikothine", &binary(version));
        self.exe(
            "src/nikothine.app/Contents/MacOS/nikothine-desktop",
            &binary(version),
        );
        self.write("src/nikothine.app/Contents/Info.plist", PLIST);
        fs::create_dir_all(self.at(&dir)).unwrap();
        let mut pack = format!(
            "cd src; export COPYFILE_DISABLE=1\ntar -czf ../{dir}/{} nikothine.app\n",
            ASSETS[1]
        );
        pack += &format!("tar -czf ../{dir}/{} nikothine.app\n", ASSETS[6]);
        for asset in CLIS {
            pack += &format!("tar -czf ../{dir}/{asset} nikothine\n");
        }
        self.sh(&pack);
        self.sums(&dir);
        self.sh(&format!("rm -rf server/releases/latest; mkdir -p server/releases/latest; cp -R {dir} server/releases/latest/download"));
        dir
    }

    fn sums(&self, dir: &str) {
        self.sh(&format!(
            "cd {dir}; if command -v sha256sum >/dev/null; then sha256sum *.gz; else shasum -a 256 *.gz; fi > SHA256SUMS"
        ));
    }

    fn installer(&self, args: &[&str]) -> Command {
        let mut c = self.command("/bin/sh");
        c.arg("scripts/install.sh")
            .args(args)
            .env(
                "NIKOTHINE_BASE_URL",
                format!("file://{}", self.at("server").display()),
            )
            .env("NIKOTHINE_APP_DIR", self.at("apps"));
        c
    }

    fn install(&self, args: &[&str]) -> Output {
        self.installer(args).output().unwrap()
    }
}

const CLI: &str = "home/.local/bin/nikothine";
const APP: &str = "apps/nikothine.app/Contents/MacOS/nikothine-desktop";

#[test]
fn install_puts_the_app_and_cli_in_place_and_removes_them() {
    let w = World::new("install");
    w.platform("Darwin", "arm64");
    w.release("1.0.0");
    w.release("1.1.0");
    w.write("apps/Other.app/keep", "");
    w.write("home/.local/bin/other", "");

    let out = ok(w.install(&["--version", "1.0.0"]));
    assert!(out.contains("nikothine 1.0.0 is ready."), "{out}");
    assert!(out.contains("Update later with: nikothine update"), "{out}");
    assert!(
        out.contains("is not on your PATH") && out.contains(".zshrc"),
        "{out}"
    );
    assert_eq!(w.read(CLI), binary("1.0.0"));
    assert_eq!(w.read(APP), binary("1.0.0"));

    let path = format!(
        "{}:{}:/usr/bin:/bin",
        w.at("home/.local/bin").display(),
        w.at("bin").display()
    );
    let out = ok(w.installer(&[]).env("PATH", path).output().unwrap());
    assert!(!out.contains("not on your PATH"), "{out}");
    assert_eq!(w.read(APP), binary("1.1.0"));
    assert_eq!(
        w.read("home/.local/bin/.nikothine-backups/previous"),
        binary("1.0.0")
    );
    assert!(ok(w.install(&[])).contains("already installed"));
    assert_eq!(
        w.read("apps/.nikothine-backups/previous/Contents/MacOS/nikothine-desktop"),
        binary("1.0.0")
    );
    assert_eq!(fs::read_dir(w.at("tmp")).unwrap().count(), 0);

    ok(w.install(&["--uninstall", "--cli-only"]));
    assert!(!w.at(CLI).exists() && w.at(APP).exists());
    ok(w.install(&["--uninstall"]));
    assert!(!w.at("apps/nikothine.app").exists() && !w.at("apps/.nikothine-backups").exists());
    assert!(w.at("apps/Other.app/keep").exists() && w.at("home/.local/bin/other").exists());
    assert!(ok(w.install(&["--uninstall"])).contains("No nikothine installation"));

    // Piped, as with curl.
    let out = ok(w
        .command("/bin/sh")
        .args(["-c", "cat scripts/install.sh | sh -s -- --cli-only"])
        .env(
            "NIKOTHINE_BASE_URL",
            format!("file://{}", w.at("server").display()),
        )
        .env("NIKOTHINE_BIN_DIR", w.at("custom"))
        .env("NIKOTHINE_APP_DIR", w.at("apps"))
        .output()
        .unwrap());
    assert!(out.contains("1.1.0") && w.at("custom/nikothine").exists());
    assert!(!w.at("apps/nikothine.app").exists());
    assert!(
        out.contains("NIKOTHINE_BIN_DIR=") && !out.contains("Update later with"),
        "{out}"
    );
}

#[test]
fn install_picks_the_build_for_the_chip() {
    let w = World::new("intel");
    w.release("1.0.0");
    w.platform("Darwin", "x86_64");
    let out = ok(w.install(&[]));
    assert!(out.contains(ASSETS[6]) && out.contains(ASSETS[7]), "{out}");
    assert!(!out.contains("arm64"), "{out}");
    assert!(w.at(CLI).exists() && w.at(APP).exists());
    // A shell under Rosetta on Apple silicon.
    w.exe("bin/sysctl", "#!/bin/sh\necho 1\n");
    let out = ok(w.install(&[]));
    assert!(out.contains(ASSETS[1]) && out.contains(ASSETS[2]), "{out}");
    w.platform("Darwin", "x86_64");
    w.exe("bin/sw_vers", "#!/bin/sh\necho 12.7\n");
    refused(w.install(&[]), "macOS 13");
}

#[test]
fn install_on_linux_takes_only_the_cli() {
    let w = World::new("linux");
    w.release("1.0.0");
    for (arch, asset) in [("aarch64", ASSETS[3]), ("x86_64", ASSETS[4])] {
        w.platform("Linux", arch);
        let _ = fs::remove_file(w.at(CLI));
        let out = ok(w.install(&[]));
        assert!(out.contains(asset) && !out.contains(".app"), "{out}");
        assert!(w.at(CLI).exists() && !w.at("apps").exists());
        assert!(out.contains("Update later with: nikothine update"));
    }
}

#[test]
fn install_refuses_bad_downloads_platforms_and_foreign_files() {
    let w = World::new("refuse");
    let dir = w.release("1.0.0");
    for (os, arch, why) in [
        ("Darwin", "ppc", "ppc"),
        ("Linux", "riscv64", "riscv64"),
        ("MINGW64_NT", "x86_64", "Windows"),
        ("FreeBSD", "amd64", "FreeBSD"),
    ] {
        w.platform(os, arch);
        refused(w.install(&[]), why);
    }
    w.platform("Darwin", "arm64");
    refused(w.install(&["--version", "latest"]), "not a version");
    refused(w.install(&["--version", "9.9.9"]), "SHA256SUMS");
    refused(w.install(&["--nope"]), "unknown option");
    refused(
        w.installer(&[])
            .env("NIKOTHINE_BASE_URL", "http://example.com/r")
            .output()
            .unwrap(),
        "https://",
    );

    w.exe(CLI, "#!/bin/sh\necho mine\n");
    refused(w.install(&[]), "not a nikothine build");
    assert!(ok(w.install(&["--uninstall"])).contains("Left"));
    assert!(w.read(CLI).contains("mine"));
    fs::remove_file(w.at(CLI)).unwrap();
    w.write("apps/nikothine.app/Contents/Info.plist", "someone else");
    refused(w.install(&[]), "not the nikothine app");
    fs::remove_dir_all(w.at("apps")).unwrap();

    w.write(
        "server/releases/latest/download/nikothine-cli-macos-arm64.tar.gz",
        "tampered",
    );
    refused(w.install(&[]), "checksum");

    w.sh(&format!("ln -s /etc src/nikothine.app/Contents/link; cd src; COPYFILE_DISABLE=1 tar -czf ../{dir}/{} nikothine.app", ASSETS[1]));
    w.sums(&dir);
    refused(w.install(&["--version", "1.0.0"]), "links");
    w.sh(&format!(
        "cd src; COPYFILE_DISABLE=1 tar -czf ../{dir}/{} nikothine nikothine.app",
        ASSETS[2]
    ));
    w.sums(&dir);
    refused(w.install(&["--version", "1.0.0"]), "unexpected files");
    assert!(!w.at(CLI).exists() && !w.at("apps").exists());
}

impl World {
    fn project(&self) -> String {
        self.write(
            "repo/Cargo.toml",
            "[workspace.package]\nversion = \"1.0.0\"\nrepository = \"https://github.com/o/r\"\n",
        );
        self.write("repo/CHANGELOG.md", "# Changelog\n\n## [Unreleased]\n\n## [1.0.0] - 2027-01-01\n\n### Added\n\n- Downloads.\n\n## [0.2.0] - 2026-12-01\n\n- Older.\n");
        self.write("repo/LICENSE", "terms\n");
        self.write("repo/THIRD_PARTY_NOTICES.md", "notices\n");
        self.write("repo/crates/core/release-key.pub", "# keys\nPUBLIC\n");
        self.write("repo/apps/desktop/package.json", "{}\n");
        self.write("repo/.gitignore", "/target/\n");
        self.git(&["init", "-q", "-b", "main"]);
        self.git(&["add", "."]);
        self.git(&["commit", "-qm", "one"]);
        self.git(&["rev-parse", "HEAD"])
    }
}

/// Stand-ins for the build tools. `make_bin` stamps a file like the real build.
#[cfg(target_os = "macos")]
const BUILD: &str = r#"#!/bin/sh
echo "$(basename "$0") $* ${NIKOTHINE_CHANNEL:-} ${NIKOTHINE_SIGNING_KEY:+LEAKED} ${APPLE_SIGNING_IDENTITY:+LEAKED}" >> "$ROOT/calls"
echo "$CARGO_ENCODED_RUSTFLAGS" > "$ROOT/flags"
c=$(git rev-parse HEAD)
out="$CARGO_TARGET_DIR/release"
case "$*" in *"--target x86_64-apple-darwin"*) out="$CARGO_TARGET_DIR/x86_64-apple-darwin/release";; esac
make_bin() {
  mkdir -p "$(dirname "$1")"
  cpu=014
  case "$1" in *x86_64-apple-darwin*) [ -e "$ROOT/wrong-chip" ] || cpu=007;; esac
  { printf "\317\372\355\376\\$cpu\000\000\001"
    printf '#!/bin/sh\n# nikothine-build:1.0.0+git.%s.built.2027-01-01.1;\n# nikothine-source:%s:clean;\n' "$(echo $c | cut -c1-12)" $c
    cat "$ROOT/leak" 2>/dev/null || :; } > "$1"
  chmod 755 "$1"
}
"#;

#[test]
#[cfg(target_os = "macos")]
fn package_writes_every_asset_and_guards_paths() {
    let w = World::new("package");
    w.platform("Darwin", "arm64");
    w.exe("repo/scripts/build-linux-helpers.sh", &format!("{BUILD}[ \"$1\" = --check ] && exit 0\nfor a; do make_bin \"$CARGO_TARGET_DIR/$a-unknown-linux-musl/release/nikothine\"; done\n"));
    w.exe(
        "tool",
        r#"#!/bin/sh
case $1 in
  public) cat "$ROOT/public" 2>/dev/null || echo PUBLIC ;;
  sign) [ "$NIKOTHINE_SIGNING_KEY" = secret ] || exit 1
    echo "$*" > "$2/release.json"; echo sig > "$2/release.json.sig" ;;
  verify) test -s "$2/release.json.sig" ;;
esac
"#,
    );
    w.exe("bin/cargo", &format!("{BUILD}case \"$*\" in *--example*) mkdir -p \"$CARGO_TARGET_DIR/debug/examples\"; cp \"$ROOT/tool\" \"$CARGO_TARGET_DIR/debug/examples/release\";; *) make_bin \"$out/nikothine\";; esac\n"));
    w.exe("bin/pnpm", &format!("{BUILD}case \"$*\" in *tauri*) a=\"$out/bundle/macos/nikothine.app\"; make_bin \"$a/Contents/MacOS/nikothine-desktop\"; echo '{PLIST}' > \"$a/Contents/Info.plist\";; esac\n"));
    w.exe("bin/rustc", "#!/bin/sh\necho \"$ROOT/rust\"\n");
    w.exe("bin/node", "#!/bin/sh\necho licenses > \"$2\"\n");
    w.exe("bin/hdiutil", "#!/bin/sh\nwhile [ $# -gt 1 ]; do [ \"$1\" = -srcfolder ] && src=$2; shift; done\n{ ls \"$src\"; readlink \"$src/Applications\"; } > \"$1\"\n");
    w.exe(
        "bin/xcrun",
        "#!/bin/sh\necho \"xcrun $*\" >> \"$ROOT/calls\"\necho '  status: Accepted'\n",
    );
    let commit = w.project();
    let package = |extra: &[(&str, &str)]| {
        let mut c = w.command("scripts/package.sh");
        c.args(["--out", "../out"])
            .env("NIKOTHINE_SIGNING_KEY", "secret");
        c.envs(extra.iter().copied());
        c.output().unwrap()
    };

    w.write("repo/stray", "");
    refused(package(&[]), "stray");
    fs::remove_file(w.at("repo/stray")).unwrap();
    refused(package(&[]), "rustup target add x86_64-apple-darwin");
    fs::create_dir_all(w.at("rust/lib/rustlib/x86_64-apple-darwin/lib")).unwrap();
    w.write("public", "OTHER\n");
    refused(package(&[]), "does not match");
    fs::remove_file(w.at("public")).unwrap();
    w.write("leak", &format!("# {}/x\n", w.at("home").display()));
    refused(package(&[]), "local path");
    fs::remove_file(w.at("leak")).unwrap();
    w.write("wrong-chip", "");
    refused(package(&[]), "not a macOS x64 executable");
    fs::remove_file(w.at("wrong-chip")).unwrap();
    assert!(!w.at("out").exists());
    fs::remove_file(w.at("calls")).unwrap();

    ok(package(&[]));
    let mut made: Vec<_> = fs::read_dir(w.at("out"))
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    made.sort();
    let mut wanted = ASSETS.map(String::from).to_vec();
    wanted.sort();
    assert_eq!(made, wanted);
    for asset in CLIS {
        assert_eq!(w.sh(&format!("tar -tzf out/{asset}")), "nikothine\n");
    }
    for (dmg, bundle, cli, cpu) in [(0, 1, 2, 12), (5, 6, 7, 7)] {
        let app = w.sh(&format!("tar -tzf out/{}", ASSETS[bundle]));
        assert!(
            app.lines().all(|l| l.starts_with("nikothine.app/")),
            "{app}"
        );
        assert!(
            app.contains("Contents/Resources/LICENSE")
                && app.contains("Contents/Resources/THIRD_PARTY_LICENSES.txt")
                && app.contains("helpers/linux-x86_64/nikothine")
        );
        w.sh(&format!(
            "mkdir x{cpu}; tar -xzf out/{} -C x{cpu}; tar -xzf out/{} -C x{cpu}",
            ASSETS[bundle], ASSETS[cli]
        ));
        for exe in [
            "nikothine",
            "nikothine.app/Contents/MacOS/nikothine-desktop",
        ] {
            assert_eq!(fs::read(w.at(&format!("x{cpu}/{exe}"))).unwrap()[4], cpu);
        }
        assert!(w.read("out/release.json").contains(ASSETS[dmg]));
        assert_eq!(
            w.read(&format!("out/{}", ASSETS[dmg])),
            "Applications\nnikothine.app\n/Applications\n"
        );
    }
    w.sh("cd out && shasum -a 256 -c SHA256SUMS");
    assert!(
        w.read("out/release.json")
            .contains(&format!("1.0.0 {commit} "))
    );
    assert!(
        w.read("out/release.json")
            .contains("https://github.com/o/r/releases/tag/v1.0.0")
    );
    let calls = w.read("calls");
    assert!(calls.contains("cargo build --release --locked -p nikothine-cli release"));
    assert!(calls.contains(
        "cargo build --release --locked -p nikothine-cli --target x86_64-apple-darwin release"
    ));
    assert!(calls.contains("tauri build --bundles app --target x86_64-apple-darwin release"));
    assert!(calls.contains("--sign - ") && !calls.contains("LEAKED") && !calls.contains("xcrun"));
    assert!(w.read("flags").contains(&format!(
        "--remap-path-prefix={}=/build",
        w.at("home").display()
    )));

    // The installer downloads from this repository and accepts what packaging made.
    let installer = w.read("out/install.sh");
    assert!(installer.contains("\nrepository=https://github.com/o/r\n"));
    assert_eq!(
        installer
            .replace("github.com/o/r", "")
            .matches("github.com/")
            .count(),
        0
    );
    w.sh("mkdir -p server/releases/latest && cp -R out server/releases/latest/download");
    for (chip, asset) in [("arm64", ASSETS[1]), ("x86_64", ASSETS[6])] {
        w.platform("Darwin", chip);
        // The stand-ins are no real executables.
        w.exe("fake/nikothine", &binary("1.0.0"));
        w.sh(&format!("cd fake && COPYFILE_DISABLE=1 tar -czf ../server/releases/latest/download/{} nikothine", asset.replace("nikothine-macos", "nikothine-cli-macos").replace(".app", "")));
        w.sums("server/releases/latest/download");
        assert!(ok(w.install(&[])).contains(asset));
    }
    w.platform("Darwin", "arm64");

    refused(package(&[("APPLE_ID", "a")]), "APPLE_TEAM_ID");
    ok(package(&[
        ("APPLE_SIGNING_IDENTITY", "Developer ID Application: T"),
        ("APPLE_ID", "a"),
        ("APPLE_PASSWORD", "b"),
        ("APPLE_TEAM_ID", "c"),
        ("GITHUB_ACTIONS", "true"),
        ("GITHUB_REPOSITORY", "fork/copy"),
    ]));
    assert!(
        w.read("out/install.sh")
            .contains("\nrepository=https://github.com/fork/copy\n")
    );
    assert!(
        w.read("out/release.json")
            .contains("https://github.com/fork/copy/releases/tag/v1.0.0")
    );
    assert!(!w.at("repo/target/release").exists());
    let calls = w.read("calls");
    assert!(calls.contains("--timestamp --sign Developer ID Application: T"));
    assert_eq!(calls.matches("notarytool submit").count(), 4);
    assert_eq!(calls.matches("stapler staple").count(), 4);
    assert!(!calls.contains("LEAKED"));
}

#[test]
fn publish_checks_the_tag_and_creates_the_release() {
    let w = World::new("publish");
    w.exe("repo/scripts/package.sh", r#"#!/bin/sh
mkdir -p "$2"
for a in nikothine-macos-arm64.dmg nikothine-macos-arm64.app.tar.gz nikothine-cli-macos-arm64.tar.gz nikothine-macos-x64.dmg nikothine-macos-x64.app.tar.gz nikothine-cli-macos-x64.tar.gz nikothine-cli-linux-arm64.tar.gz nikothine-cli-linux-x64.tar.gz install.sh THIRD_PARTY_LICENSES.txt; do echo x > "$2/$a"; done
(cd "$2" && shasum -a 256 * > SHA256SUMS)
printf '{\n  "version": "1.0.0",\n  "commit": "%s",\n  "notes_url": "https://github.com/o/r/releases/tag/v1.0.0"\n}\n' "$(git rev-parse HEAD)" > "$2/release.json"
echo sig > "$2/release.json.sig"
"#);
    w.exe(
        "bin/cargo",
        "#!/bin/sh\necho \"cargo $*\" >> \"$ROOT/calls\"\n",
    );
    w.exe(
        "bin/gh",
        r#"#!/bin/sh
[ "$2" = view ] && { [ -e "$ROOT/exists" ]; exit; }
echo "gh $*" >> "$ROOT/calls"
while [ $# -gt 0 ]; do [ "$1" = --notes-file ] && cp "$2" "$ROOT/notes"; shift; done
"#,
    );
    w.project();
    w.sh("git init -q --bare origin.git");
    w.git(&[
        "remote",
        "add",
        "origin",
        w.at("origin.git").to_str().unwrap(),
    ]);
    let publish = |args: &[&str]| w.command("scripts/publish.sh").args(args).output().unwrap();

    refused(publish(&["1.1.0"]), "Cargo.toml says 1.0.0");
    refused(publish(&["1.0.0"]), "does not exist");
    w.git(&["tag", "-a", "v1.0.0", "-m", "one"]);
    refused(publish(&["1.0.0"]), "git push origin v1.0.0");
    w.git(&["push", "-q", "origin", "main", "v1.0.0"]);
    w.write("repo/stray", "");
    refused(publish(&["1.0.0"]), "stray");
    fs::remove_file(w.at("repo/stray")).unwrap();
    w.git(&["switch", "-q", "-c", "side"]);
    refused(publish(&["1.0.0"]), "switch to main");
    w.git(&["switch", "-q", "main"]);

    let out = ok(publish(&["v1.0.0", "--dry-run"]));
    assert!(
        out.contains("- Downloads.") && !out.contains("Older.") && out.contains("release.json.sig"),
        "{out}"
    );
    assert!(!w.at("calls").exists() && !w.at("repo/target").exists());
    assert!(
        out.contains("https://github.com/o/r/releases/latest/download/install.sh"),
        "{out}"
    );
    assert!(out.contains("https://o.github.io/r/docs/updates"), "{out}");

    // A fork in GitHub Actions releases under its own name.
    let out = ok(w
        .command("scripts/publish.sh")
        .args(["1.0.0", "--dry-run"])
        .env("GITHUB_ACTIONS", "true")
        .env("GITHUB_REPOSITORY", "Fork/copy")
        .output()
        .unwrap());
    assert!(
        out.contains("on Fork/copy") && out.contains("https://fork.github.io/copy/docs"),
        "{out}"
    );
    // Elsewhere a fork has to name itself in Cargo.toml.
    w.git(&[
        "remote",
        "set-url",
        "origin",
        "git@github.com:fork/copy.git",
    ]);
    refused(publish(&["1.0.0"]), "origin is fork/copy");
    w.git(&[
        "remote",
        "set-url",
        "origin",
        w.at("origin.git").to_str().unwrap(),
    ]);

    w.write("exists", "");
    refused(publish(&["1.0.0"]), "already exists");
    fs::remove_file(w.at("exists")).unwrap();

    w.write("trailer.mp4", "video");
    ok(publish(&["1.0.0", "--extra", "../trailer.mp4"]));
    let calls = w.read("calls");
    let create = calls
        .lines()
        .find(|l| l.starts_with("gh release create v1.0.0"))
        .unwrap();
    assert!(
        ASSETS.iter().all(|a| create.contains(a)) && create.contains("trailer.mp4"),
        "{create}"
    );
    assert!(create.contains("--repo o/r") && create.contains("--draft"));
    assert!(calls.contains("gh release edit v1.0.0 --repo o/r --draft=false --latest"));
    assert!(calls.contains("--example release -- verify"));
    assert!(w.read("notes").starts_with("### Added"));

    let manifest = w.read("repo/target/dist/release.json");
    w.write(
        "repo/target/dist/release.json",
        &manifest.replace("/o/r/", "/x/y/"),
    );
    refused(
        publish(&["1.0.0", "--assets", "target/dist"]),
        "another repository",
    );
    w.write("repo/target/dist/release.json", &manifest);
    w.write("repo/target/dist/install.sh", "changed");
    refused(publish(&["1.0.0", "--assets", "target/dist"]), "SHA256SUMS");
}

#[test]
fn every_workflow_job_skips_private_repositories() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.github/workflows");
    let mut seen = 0;
    for entry in fs::read_dir(dir).unwrap() {
        let body = fs::read_to_string(entry.unwrap().path()).unwrap();
        let jobs = body.split("\njobs:\n").nth(1).unwrap();
        let count = jobs
            .lines()
            .filter(|l| l.starts_with("  ") && !l.starts_with("   ") && l.trim_end().ends_with(':'))
            .count();
        assert!(count > 0);
        assert_eq!(
            jobs.matches("\n    if: ${{ !github.event.repository.private }}\n")
                .count(),
            count
        );
        assert!(body.contains("\npermissions:\n  contents: read\n"));
        for action in body.split("uses: ").skip(1) {
            let pin = action.lines().next().unwrap().split('@').nth(1).unwrap();
            assert!(
                pin.starts_with('v') && pin[1..].bytes().all(|b| b.is_ascii_digit()),
                "{pin}"
            );
        }
        seen += 1;
    }
    assert!(seen >= 3);
}

#[test]
fn third_party_licenses_cover_linked_dependencies() {
    let Some(node) = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .map(|d| d.join("node"))
        .find(|p| p.is_file())
    else {
        return;
    };
    let w = World::new("licenses");
    w.project();
    let script = "scripts/third-party-licenses.mjs";
    w.write(&format!("repo/{script}"), &source(script));
    w.write("crates/one/LICENSE-MIT", "License of one.\n");
    w.write("crates/two/Cargo.toml", "");
    w.write("crates/unused/LICENSE", "Never linked.\n");
    let package = |name: &str, license: &str| {
        format!(
            r#"{{"name":"{name}","version":"1.0.0","source":"registry","license":"{license}","authors":["Ann <a@example.com>"],"repository":"https://example.com/{name}","manifest_path":"{}"}}"#,
            w.at(&format!("crates/{name}/Cargo.toml")).display()
        )
    };
    let meta = |license: &str| {
        w.write(
            "meta.json",
            &format!(
                r#"{{"packages":[{},{},{}]}}"#,
                package("one", "MIT"),
                package("two", license),
                package("unused", "MIT")
            ),
        )
    };
    meta("MIT");
    w.exe("bin/cargo", "#!/bin/sh\ncase $1 in metadata) cat \"$ROOT/meta.json\";; *) printf 'one v1.0.0\\ntwo v1.0.0\\n';; esac\n");
    w.write(
        "repo/apps/desktop/package.json",
        r#"{"dependencies":{"ui":"1"}}"#,
    );
    let modules = "repo/apps/desktop/node_modules";
    w.write(
        &format!("{modules}/ui/package.json"),
        r#"{"name":"ui","version":"2.0.0","license":"MIT","dependencies":{"dep":"1"}}"#,
    );
    w.write(&format!("{modules}/ui/LICENSE"), "License of ui.\n");
    w.write(
        &format!("{modules}/dep/package.json"),
        r#"{"name":"dep","version":"3.0.0","license":"MIT"}"#,
    );
    w.write(&format!("{modules}/dep/LICENSE.md"), "License of dep.\n");
    let generate = || {
        w.command(node.to_str().unwrap())
            .args([script, "../out.txt", "1.0.0"])
            .output()
            .unwrap()
    };
    ok(generate());
    let out = w.read("out.txt");
    for part in [
        "nikothine 1.0.0",
        "notices",
        "License of one.",
        "Copyright (c) Ann\n",
        "License of ui.",
        "License of dep.",
        "musl",
    ] {
        assert!(out.contains(part), "{part}");
    }
    assert!(!out.contains("Never linked.") && !out.contains("a@example.com"));
    assert!(!out.contains(w.0.to_str().unwrap()));
    meta("Some-Unknown-1.0");
    refused(generate(), "two 1.0.0");
}
