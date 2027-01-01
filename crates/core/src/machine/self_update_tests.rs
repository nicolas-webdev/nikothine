use super::*;
use std::cell::RefCell;

struct Fixture {
    _temp: tempfile::TempDir,
    root: PathBuf,
    work: PathBuf,
    remote: PathBuf,
    updater: Updater,
}

fn git(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
        .args(["-c", "init.defaultBranch=main"])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap().trim().to_owned()
}

fn exe(path: &Path, body: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn version(commit: &str, epoch: u64) -> String {
    format!("0.1.0+git.{}.built.2027-01-01.{epoch}", short(commit))
}

fn binary(commit: &str, state: &str, epoch: u64) -> String {
    let v = version(commit, epoch);
    format!(
        "#!/bin/sh\n# nikothine-build:{v};\n# nikothine-source:{commit}:{state};\n\
         case \"$1\" in --version) echo nikothine-cli {v};; machine) echo nikothine/1;; esac\n"
    )
}

impl Fixture {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(temp.path()).unwrap();
        let (work, remote, home, apps, bin) = (
            root.join("work"),
            root.join("remote.git"),
            root.join("home"),
            root.join("Applications"),
            root.join("bin"),
        );
        for dir in [&work, &home, &apps, &bin] {
            fs::create_dir_all(dir).unwrap();
        }
        git(&root, &["init", "-q", "--bare", "remote.git"]);
        git(&work, &["init", "-q"]);
        git(
            &work,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        fs::write(
            work.join("Cargo.toml"),
            "[workspace.package]\nversion = \"0.1.0\"\n",
        )
        .unwrap();
        fs::write(work.join(".gitignore"), "/target/\n").unwrap();

        // Stubs that stamp their output like the real build.
        let stub = |name: &str, body: &str| {
            let script = format!(
                "#!/bin/sh\necho \"{name} $*\" >> '{calls}'\necho \"{name} output\"\n\
                 [ -e '{root}/fail-{name}' ] && exit 1\n\
                 c=$(git rev-parse HEAD)\n[ -e '{root}/wrong' ] && c=$(cat '{root}/wrong')\n\
                 v=\"0.1.0+git.$(echo $c | cut -c1-12).built.2027-01-01.$SOURCE_DATE_EPOCH\"\n\
                 make_bin() {{ mkdir -p \"$(dirname \"$1\")\"; printf '#!/bin/sh\\n# nikothine-build:%s;\\n# nikothine-source:%s:clean;\\ncase \"$1\" in --version) echo nikothine-cli %s;; machine) echo nikothine/1;; esac\\n' $v $c $v > \"$1\"; chmod 755 \"$1\"; }}\n\
                 {body}\n",
                calls = root.join("calls").display(),
                root = root.display(),
            );
            exe(&bin.join(name), &script);
        };
        stub("cargo", "make_bin \"$CARGO_TARGET_DIR/release/nikothine\"");
        stub(
            "pnpm",
            "case \"$*\" in *tauri*) make_bin \"$CARGO_TARGET_DIR/release/bundle/macos/nikothine.app/Contents/MacOS/nikothine-desktop\";; esac",
        );
        stub("node", "");
        exe(&bin.join("codesign"), "#!/bin/sh\nexit 0\n");
        let updater = Updater {
            env: LocalEnv {
                home,
                system_apps: apps,
                build_root: work.clone(),
                running_app: None,
                running_exe: None,
                override_app: None,
                override_cli: None,
                override_helpers: None,
                released: false,
            },
            repository: remote.to_str().unwrap().into(),
            branch: "main".into(),
            bins: vec![bin.clone(), "/usr/bin".into(), "/bin".into()],
            running: Build::new(None, None),
            tools: Some(bin),
            isolated: true,
            channel: None,
        };
        Fixture {
            _temp: temp,
            root,
            work,
            remote,
            updater,
        }
    }

    fn commit(&self, message: &str) -> String {
        fs::write(self.work.join("file"), message).unwrap();
        git(&self.work, &["add", "."]);
        git(&self.work, &["commit", "-q", "-m", message]);
        git(&self.work, &["rev-parse", "HEAD"])
    }

    fn push(&self) {
        git(
            &self.work,
            &["push", "-q", "-f", "origin", "HEAD:refs/heads/main"],
        );
    }

    fn app(&self) -> PathBuf {
        self.updater.env.system_apps.join("nikothine.app")
    }

    fn cli(&self) -> PathBuf {
        self.updater.env.home.join(".cargo/bin/nikothine")
    }

    fn have(&self, commit: &str, state: &str) {
        exe(&executable(&self.app()), &binary(commit, state, 1000));
        exe(&self.cli(), &binary(commit, state, 1000));
    }

    fn calls(&self) -> String {
        fs::read_to_string(self.root.join("calls")).unwrap_or_default()
    }

    fn install(&mut self, commit: &str, force: bool) -> Result<Installed, String> {
        self.updater.install(commit, force, None, &|_| {})
    }
}

#[test]
fn updates_to_the_reviewed_commit_and_keeps_backups() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");
    f.updater.env.running_app = Some(f.app());

    let check = f.updater.check().unwrap();
    assert_eq!(check.state, State::Available);
    assert_eq!(check.latest, second);
    assert!(check.guards.is_empty());

    // main moves on after the review.
    let third = f.commit("three");
    f.push();
    let stages = RefCell::new(Vec::new());
    let done = f
        .updater
        .install(&second, false, None, &|s| stages.borrow_mut().push(s))
        .unwrap();
    assert!(done.app_updated && done.cli_updated && done.restart);
    assert_eq!(version_commit(&done.version), Some(short(&second)));
    assert_eq!(
        stages.into_inner(),
        [
            Stage::Fetch,
            Stage::Checkout,
            Stage::Dependencies,
            Stage::BuildCli,
            Stage::BuildApp,
            Stage::Verify,
            Stage::Install,
            Stage::Done,
        ]
    );
    assert_eq!(
        f.calls(),
        "pnpm install --frozen-lockfile\ncargo build --release -p nikothine-cli --locked\n\
         pnpm --dir apps/desktop tauri build --bundles app\n"
    );
    let old = binary(&first, "clean", 1000);
    let backup = f
        .updater
        .env
        .system_apps
        .join(".nikothine-backups/previous");
    assert_eq!(fs::read_to_string(executable(&backup)).unwrap(), old);
    let backup = f.cli().with_file_name(".nikothine-backups/previous");
    assert_eq!(fs::read_to_string(backup).unwrap(), old);
    assert!(
        fs::read_to_string(&done.log)
            .unwrap()
            .contains("cargo output")
    );
    // The user's checkout is untouched.
    assert_eq!(git(&f.work, &["rev-parse", "HEAD"]), third);

    let clone = f.updater.clone_dir();
    assert_eq!(
        git(&clone, &["config", "remote.origin.url"]),
        f.remote.to_str().unwrap()
    );
    fs::write(clone.join("target/kept"), "").unwrap();
    fs::write(clone.join("stray"), "").unwrap();
    f.install(&third, false).unwrap();
    assert!(clone.join("target/kept").exists());
    assert!(!clone.join("stray").exists());
    assert_eq!(f.updater.check().unwrap().state, State::UpToDate);
}

#[test]
fn the_same_commit_is_up_to_date_even_when_dirty() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    f.push();
    f.have(&first, "dirty");
    let check = f.updater.check().unwrap();
    assert_eq!(check.state, State::UpToDate);
    assert!(check.dirty && check.guards.is_empty());
    assert!(!f.updater.clone_dir().exists());
    assert!(f.install(&first, true).unwrap_err().contains("up to date"));
    assert!(f.calls().is_empty());
}

#[test]
fn dirty_and_diverged_builds_need_confirmation() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let side = f.commit("side");
    git(&f.work, &["reset", "-q", "--hard", &first]);
    let second = f.commit("two");
    f.push();

    f.have(&first, "dirty");
    let check = f.updater.check().unwrap();
    assert_eq!(check.state, State::Available);
    assert!(check.guards[0].contains("uncommitted"));
    assert!(
        f.install(&second, false)
            .unwrap_err()
            .contains("uncommitted")
    );

    f.have(&side, "clean");
    let check = f.updater.check().unwrap();
    assert!(check.guards[0].contains("not part of main"));
    assert!(f.install(&second, false).is_err());

    // Known to the remote, but on another branch.
    git(
        &f.work,
        &[
            "push",
            "-q",
            "origin",
            &format!("{side}:refs/heads/main"),
            "-f",
        ],
    );
    f.have(&second, "clean");
    assert!(f.updater.check().unwrap().guards[0].contains("not part of main"));
    f.push();

    assert!(f.calls().is_empty());
    f.have(&side, "dirty");
    f.install(&second, true).unwrap();
    assert_eq!(f.updater.check().unwrap().state, State::UpToDate);
}

#[test]
fn a_replaced_history_is_taken_with_force() {
    for cached in [true, false] {
        let mut f = Fixture::new();
        f.cross_build();
        fs::write(f.work.join("dropped"), "old").unwrap();
        let old = f.commit("old history");
        f.push();
        if cached {
            f.have(&old, "clean");
            f.updater.fetch(&mut Log(None), None).unwrap();
            git(
                &f.updater.clone_dir(),
                &["checkout", "-q", "--detach", &old],
            );
        }
        // The repository at the same address starts over with one commit.
        fs::remove_dir_all(&f.remote).unwrap();
        git(&f.root, &["init", "-q", "--bare", "remote.git"]);
        git(&f.work, &["checkout", "-q", "--orphan", "fresh"]);
        git(&f.work, &["rm", "-q", "-f", "dropped"]);
        let fresh = f.commit("fresh history");
        f.push();
        f.have(&old, "clean");
        f.have_helper("aarch64", &old);

        let check = f.updater.check().unwrap();
        assert_eq!(check.state, State::Available);
        assert_eq!(check.latest, fresh);
        assert!(check.guards.iter().all(|g| g.contains("not part of main")));
        assert!(!check.guards.is_empty());
        assert!(f.install(&fresh, false).is_err());

        let done = f.install(&fresh, true).unwrap();
        assert!(done.app_updated && done.cli_updated);
        assert_eq!(done.helpers_updated.len(), 1);
        assert!(!f.updater.clone_dir().join("dropped").exists());
        assert_eq!(f.updater.check().unwrap().state, State::UpToDate);
        let next = f.commit("next");
        f.push();
        assert!(f.updater.check().unwrap().guards.is_empty());
        f.install(&next, false).unwrap();
    }
}

#[test]
fn never_downgrades() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");
    f.updater.check().unwrap();
    f.have(&second, "dirty");
    assert!(
        f.install(&first, true)
            .unwrap_err()
            .contains("never downgrades")
    );

    git(
        &f.work,
        &[
            "push",
            "-q",
            "-f",
            "origin",
            &format!("{first}:refs/heads/main"),
        ],
    );
    assert_eq!(f.updater.check().unwrap().state, State::Ahead);

    f.have(&first, "clean");
    fs::write(
        f.work.join("Cargo.toml"),
        "[workspace.package]\nversion = \"0.0.9\"\n",
    )
    .unwrap();
    let lower = f.commit("lower");
    f.push();
    assert_eq!(f.updater.check().unwrap().state, State::Ahead);
    assert!(
        f.install(&lower, true)
            .unwrap_err()
            .contains("never downgrades")
    );
    assert!(f.calls().is_empty());
}

#[test]
fn failed_or_wrong_builds_change_nothing() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");

    fs::write(f.root.join("fail-cargo"), "").unwrap();
    assert!(f.install(&second, false).unwrap_err().contains("failed"));
    let log = fs::read_to_string(log_path(&f.updater.env.home)).unwrap();
    assert!(log.contains("cargo output") && log.contains("Failed:"));
    fs::remove_file(f.root.join("fail-cargo")).unwrap();

    fs::write(f.root.join("wrong"), &first).unwrap();
    assert!(
        f.install(&second, false)
            .unwrap_err()
            .contains("does not carry")
    );

    let outside = f.commit("unpushed");
    assert!(
        f.install(&outside, true)
            .unwrap_err()
            .contains("no longer on main")
    );
    assert!(f.install("--help", true).is_err());
    assert_eq!(
        fs::read_to_string(f.cli()).unwrap(),
        binary(&first, "clean", 1000)
    );
    assert_eq!(
        fs::read_to_string(executable(&f.app())).unwrap(),
        binary(&first, "clean", 1000)
    );
}

#[test]
fn only_the_part_behind_is_replaced() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&second, "clean");
    // A build time in the future must not block a newer commit.
    exe(&f.cli(), &binary(&first, "clean", 90_000_000_000));
    let done = f.install(&second, false).unwrap();
    assert!(done.cli_updated && !done.app_updated && !done.restart);
    assert_eq!(
        fs::read_to_string(executable(&f.app())).unwrap(),
        binary(&second, "clean", 1000)
    );
}

#[test]
fn a_fresh_install_compares_with_the_running_build() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.updater.running = Build::new(Some(version(&first, 1000)), Some((&first, "clean")));
    assert_eq!(f.updater.check().unwrap().state, State::Available);
    let done = f.install(&second, false).unwrap();
    assert!(done.app_updated && done.cli_updated);
}

#[test]
fn one_update_at_a_time() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    f.push();
    let lock = Lock::take(&f.updater.env.home).unwrap();
    assert_eq!(f.install(&first, false).unwrap_err(), BUSY);
    assert_eq!(f.updater.check().unwrap_err(), BUSY);
    drop(lock);
    assert_eq!(f.updater.check().unwrap().state, State::Available);
}

#[test]
fn refuses_a_linked_checkout_and_reports_missing_branches() {
    let mut f = Fixture::new();
    f.commit("one");
    f.push();
    f.updater.branch = "nope".into();
    assert!(f.updater.check().unwrap_err().contains("no branch nope"));
    f.updater.branch = "main".into();
    let clone = f.updater.clone_dir();
    fs::create_dir_all(&clone).unwrap();
    fs::write(clone.join(".git"), "gitdir: /elsewhere\n").unwrap();
    assert!(f.updater.check().unwrap_err().contains("another checkout"));
}

#[test]
fn commands_end_on_timeout_and_stop() {
    let mut sleep = Command::new("/bin/sleep");
    sleep.arg("30");
    let ran = run(&mut sleep, "sleep", Duration::from_millis(50), true, None);
    assert!(ran.err().unwrap().contains("did not finish"));
    let ran = run(
        &mut sleep,
        "sleep",
        GIT_LIMIT,
        true,
        Some(&AtomicBool::new(true)),
    );
    assert!(ran.err().unwrap().contains("stopped"));
}

#[test]
fn source_comes_from_the_build_or_the_config() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    let built = "https://github.com/o/r";
    assert_eq!(
        source(home, built, "main").unwrap(),
        (built.into(), "main".into())
    );
    assert!(source(home, "", "main").is_err());
    let config = home.join(CONFIG);
    fs::create_dir_all(config.parent().unwrap()).unwrap();
    let set = |body: &str| {
        fs::write(&config, body).unwrap();
        fs::set_permissions(&config, fs::Permissions::from_mode(0o600)).unwrap();
        source(home, built, "main")
    };
    assert_eq!(
        set(r#"{"repository":"https://u:tok@example.com/a/b","branch":"next"}"#).unwrap(),
        ("https://example.com/a/b".into(), "next".into())
    );
    assert!(set(r#"{"branch":"--upload-pack=x"}"#).is_err());
    assert!(set(r#"{"repository":"ext::sh"}"#).is_err());
    assert!(set(r#"{"command":"x"}"#).is_err());
}

#[test]
fn credentials_are_stripped() {
    for (raw, clean) in [
        ("https://github.com/o/r", Some("https://github.com/o/r")),
        (
            "https://x-access-token:abc@github.com/o/r.git",
            Some("https://github.com/o/r.git"),
        ),
        (
            "https://abc@github.com/o/r?token=1",
            Some("https://github.com/o/r"),
        ),
        ("git@github.com:o/r.git", Some("git@github.com:o/r.git")),
        ("ssh://git:pw@host:22/o/r", Some("ssh://git@host:22/o/r")),
        ("http://example.com/o/r", None),
        ("ext::sh", None),
        ("-oProxyCommand=x:y", None),
        ("relative/path", None),
    ] {
        assert_eq!(clean_source_url(raw).as_deref(), clean, "{raw}");
    }
}

#[test]
fn tools_are_found_with_a_finder_path() {
    let dirs = tool_dirs(Path::new("/h"), vec!["/usr/bin".into(), "/bin".into()]);
    let at = |d: &str| dirs.iter().position(|p| p == Path::new(d)).unwrap();
    assert!(at("/h/.cargo/bin") < at("/usr/bin"));
    assert!(at("/h/Library/pnpm/bin") < at("/usr/bin"));
    assert!(at("/opt/homebrew/bin") < at("/usr/bin"));
}

#[test]
fn this_binary_carries_its_source_record() {
    let bytes = fs::read(env::current_exe().unwrap()).unwrap();
    assert!(memchr::memmem::find(&bytes, SOURCE_RECORD.as_bytes()).is_some());
    assert!(embedded_version(&env::current_exe().unwrap()).is_some());
}

fn elf(arch: &str, commit: &str, epoch: u64) -> Vec<u8> {
    let mut bytes = vec![0u8; 64];
    bytes[..6].copy_from_slice(b"\x7fELF\x02\x01");
    bytes[18] = if arch == "aarch64" { 183 } else { 62 };
    bytes.extend(binary(commit, "clean", epoch).bytes());
    bytes
}

impl Fixture {
    fn helper(&self, arch: &str) -> PathBuf {
        super::super::helper_installed(&self.updater.env, &format!("linux-{arch}"))
    }

    fn have_helper(&self, arch: &str, commit: &str) -> Vec<u8> {
        let bytes = elf(arch, commit, 1000);
        let path = self.helper(arch);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, &bytes).unwrap();
        bytes
    }

    /// A stand-in for the build script, committed with the next commit.
    fn cross_build(&self) {
        let root = self.root.display();
        exe(
            &self.work.join("scripts/build-linux-helpers.sh"),
            &format!(
                "echo \"helpers $*\" >> '{root}/calls'\n\
                 if [ \"$1\" = --check ]; then\n\
                   [ -e '{root}/no-zig' ] && {{ echo 'The Linux cross toolchain is missing: zig cargo-zigbuild' >&2; exit 3; }}\n\
                   exit 0\nfi\n\
                 [ -e '{root}/fail-helpers' ] && exit 1\n\
                 c=$(git rev-parse HEAD)\n[ -e '{root}/wrong-helper' ] && c=$(cat '{root}/wrong-helper')\n\
                 for a in \"$@\"; do\n\
                   case $a in aarch64) m=267;; *) m=076;; esac\n\
                   [ -e '{root}/wrong-arch' ] && m=003\n\
                   d=$CARGO_TARGET_DIR/$a-unknown-linux-musl/release\nmkdir -p $d\n\
                   {{ printf '\\177ELF\\002\\001'; head -c 12 /dev/zero; printf \"\\\\$m\"; head -c 45 /dev/zero\n\
                     echo \"nikothine-build:0.1.0+git.$(echo $c | cut -c1-12).built.2027-01-01.$SOURCE_DATE_EPOCH;\"\n\
                     echo \"nikothine-source:$c:clean;\"; }} > $d/nikothine\ndone\n"
            ),
        );
    }

    fn flag(&self, name: &str, on: bool) {
        if on {
            fs::write(self.root.join(name), "").unwrap();
        } else {
            fs::remove_file(self.root.join(name)).unwrap();
        }
    }

    fn preview(&self) -> Option<Rollback> {
        rollback::preview_in(&self.updater.env).unwrap()
    }

    fn roll_back(&self) -> Result<RolledBack, String> {
        let id = self.preview().map(|p| p.id).unwrap_or_default();
        rollback::roll_back_in(&self.updater.env, &id, self.updater.tools.as_deref())
    }
}

fn ids(preview: &Rollback) -> Vec<&str> {
    preview.parts.iter().map(|p| p.id.as_str()).collect()
}

#[test]
fn installed_helpers_follow_the_same_commit() {
    let mut f = Fixture::new();
    f.cross_build();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");
    let old = f.have_helper("aarch64", &first);
    assert_eq!(f.updater.check().unwrap().helpers, ["linux-aarch64"]);

    let stages = RefCell::new(Vec::new());
    let done = f
        .updater
        .install(&second, false, None, &|s| stages.borrow_mut().push(s))
        .unwrap();
    assert!(stages.into_inner().contains(&Stage::BuildHelpers));
    assert_eq!(done.helpers_skipped, None);
    assert_eq!(done.helpers_updated, [text(&f.helper("aarch64"))]);
    assert!(f.calls().contains("helpers aarch64\n"));
    let now = embedded_version(&f.helper("aarch64")).unwrap();
    assert_eq!(now, done.version);
    let backup = f
        .helper("aarch64")
        .with_file_name(".nikothine-backups/previous");
    assert_eq!(fs::read(backup).unwrap(), old);
    // Only helpers that were installed are built.
    assert!(!f.helper("x86_64").exists());
    assert!(!cache(&f.updater.env.home).join("helpers").exists());
}

#[test]
fn a_missing_toolchain_skips_helpers_until_they_catch_up() {
    let mut f = Fixture::new();
    f.cross_build();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");
    let old = f.have_helper("x86_64", &first);
    f.flag("no-zig", true);

    let done = f.install(&second, false).unwrap();
    assert!(done.app_updated && done.cli_updated);
    let why = done.helpers_skipped.unwrap();
    for words in [
        "Linux helpers (x86_64) were skipped",
        "zig, cargo-zigbuild",
        "brew install zig",
        "cargo install cargo-zigbuild",
        "nikothine update",
    ] {
        assert!(why.contains(words), "{why}");
    }
    assert_eq!(fs::read(f.helper("x86_64")).unwrap(), old);

    let check = f.updater.check().unwrap();
    assert_eq!(check.state, State::UpToDate);
    assert!(!check.offered() && check.installable());
    assert!(f.install(&second, false).unwrap_err().contains("skipped"));

    f.flag("no-zig", false);
    f.flag("fail-helpers", true);
    assert!(f.install(&second, false).unwrap_err().contains("failed"));
    f.flag("fail-helpers", false);
    fs::write(f.root.join("wrong-helper"), &first).unwrap();
    assert!(
        f.install(&second, false)
            .unwrap_err()
            .contains("does not carry")
    );
    f.flag("wrong-helper", false);
    f.flag("wrong-arch", true);
    assert!(
        f.install(&second, false)
            .unwrap_err()
            .contains("no Linux x86_64")
    );
    f.flag("wrong-arch", false);
    assert_eq!(fs::read(f.helper("x86_64")).unwrap(), old);

    fs::remove_file(f.root.join("calls")).unwrap();
    let done = f.install(&second, false).unwrap();
    assert!(!done.app_updated && !done.cli_updated);
    assert_eq!(done.helpers_updated.len(), 1);
    assert_eq!(f.calls(), "helpers --check x86_64\nhelpers x86_64\n");
    assert!(!f.updater.check().unwrap().installable());
    // Catching up belongs to the same update.
    assert_eq!(ids(&f.preview().unwrap()), ["app", "cli", "linux-x86_64"]);
}

#[test]
fn rollback_swaps_everything_and_quiets_that_commit() {
    let mut f = Fixture::new();
    f.cross_build();
    let first = f.commit("one");
    let second = f.commit("two");
    f.push();
    f.have(&first, "clean");
    let old_helper = f.have_helper("aarch64", &first);
    assert!(f.preview().is_none());
    assert!(f.roll_back().unwrap_err().contains("no previous build"));

    f.updater.env.running_app = Some(f.app());
    f.install(&second, false).unwrap();
    let new_cli = fs::read(f.cli()).unwrap();
    let preview = f.preview().unwrap();
    assert_eq!(ids(&preview), ["app", "cli", "linux-aarch64"]);
    assert!(preview.restart);
    assert_eq!(preview.parts[0].previous, Some(version(&first, 1000)));
    assert!(
        rollback::roll_back_in(&f.updater.env, "other", f.updater.tools.as_deref())
            .unwrap_err()
            .contains("changed")
    );
    let lock = Lock::take(&f.updater.env.home).unwrap();
    assert_eq!(f.roll_back().unwrap_err(), BUSY);
    drop(lock);

    let done = f.roll_back().unwrap();
    assert!(done.app_changed && done.restart);
    assert_eq!(done.version, Some(version(&first, 1000)));
    let old = binary(&first, "clean", 1000);
    assert_eq!(fs::read_to_string(executable(&f.app())).unwrap(), old);
    assert_eq!(fs::read_to_string(f.cli()).unwrap(), old);
    assert_eq!(fs::read(f.helper("aarch64")).unwrap(), old_helper);
    assert_eq!(
        fs::read(f.cli().with_file_name(".nikothine-backups/previous")).unwrap(),
        new_cli
    );

    let check = f.updater.check().unwrap();
    assert!(check.skipped && !check.offered() && check.installable());
    assert!(
        f.install(&second, false)
            .unwrap_err()
            .contains("rolled back")
    );
    // The builds left in the cache are not offered as local updates either.
    f.updater.env.build_root = f.updater.clone_dir();
    f.updater.env.running_app = None;
    assert!(
        !super::super::inspect_local_in(&f.updater.env)
            .unwrap()
            .outdated()
    );

    // Swapping back returns to the newer build.
    f.roll_back().unwrap();
    assert_eq!(fs::read(f.cli()).unwrap(), new_cli);
    assert_eq!(f.updater.check().unwrap().state, State::UpToDate);
    assert!(!skipped(&f.updater.env.home, &second));

    // Asking for it installs the skipped commit.
    f.roll_back().unwrap();
    f.install(&second, true).unwrap();
    assert!(!skipped(&f.updater.env.home, &second));

    // A later commit is offered as usual.
    f.roll_back().unwrap();
    f.commit("three");
    f.push();
    assert!(f.updater.check().unwrap().offered());
}

#[test]
fn rollback_leaves_older_backups_and_undoes_a_failed_swap() {
    let mut f = Fixture::new();
    let first = f.commit("one");
    let second = f.commit("two");
    let third = f.commit("three");
    f.push();
    f.have(&second, "clean");
    f.have_helper("aarch64", &second);
    let stale = f
        .helper("aarch64")
        .with_file_name(".nikothine-backups/previous");
    fs::create_dir_all(stale.parent().unwrap()).unwrap();
    fs::write(&stale, elf("aarch64", &first, 500)).unwrap();
    // No build script in this commit, so the helper stays behind.
    let done = f.install(&third, false).unwrap();
    assert!(done.helpers_skipped.unwrap().contains("has no"));
    assert_eq!(ids(&f.preview().unwrap()), ["app", "cli"]);

    let before = fs::read(f.cli()).unwrap();
    let tools = f.updater.tools.clone().unwrap();
    exe(&tools.join("codesign"), "#!/bin/sh\nexit 1\n");
    assert!(f.roll_back().unwrap_err().contains("rollback failed"));
    assert_eq!(fs::read(f.cli()).unwrap(), before);
    assert_eq!(
        fs::read_to_string(f.cli().with_file_name(".nikothine-backups/previous")).unwrap(),
        binary(&second, "clean", 1000)
    );
    assert!(!skipped(&f.updater.env.home, &third));

    // Backups from before this was recorded are matched by commit.
    fs::remove_file(crate::store::folder_in(&f.updater.env.home).join("update-state.json"))
        .unwrap();
    assert_eq!(ids(&f.preview().unwrap()), ["app", "cli"]);
}

#[test]
fn restarting_finds_only_the_app_and_waits_for_it() {
    let bin = "/A B/nikothine.app/Contents/MacOS/nikothine-desktop".to_string();
    let listing = format!(
        "  10 {bin}\n  11 {bin} machine\n  12 {bin} gateway serve --agent codex\n\
         \x20 13 {bin}2\n  14 /usr/bin/vim {bin}\n  15 {bin} -psn_0_1\n"
    );
    assert_eq!(restart::app_pids(&listing, &[bin]), [10, 15]);

    let asked = RefCell::new(Vec::new());
    let ask = |pid| {
        asked.borrow_mut().push(pid);
        Ok(())
    };
    let short = Duration::from_millis(50);
    restart::quit_all(&[1, 2], &ask, &|_| false, short).unwrap();
    assert_eq!(*asked.borrow(), [1, 2]);
    assert!(
        restart::quit_all(&[1], &ask, &|_| true, short)
            .unwrap_err()
            .contains("left open")
    );
    assert!(restart::quit_all(&[1], &|_| Err("no".into()), &|_| true, short).is_err());
    assert!(!restart_app("/nowhere/nikothine.app").unwrap());
    assert!(relaunch_after_exit("/nowhere/nikothine.app").is_err());

    let temp = tempfile::tempdir().unwrap();
    let opener = temp.path().join("open");
    let seen = temp.path().join("seen");
    exe(
        &opener,
        // `echo` would take `-n` for an option on Linux.
        &format!("#!/bin/sh\nprintf '%s\\n' \"$*\" > '{}'\n", seen.display()),
    );
    let mut old = Command::new("/bin/sleep").arg("30").spawn().unwrap();
    restart::wait_then_open(old.id(), Path::new("/A B/nikothine.app"), &opener).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    assert!(!seen.exists());
    old.kill().unwrap();
    old.wait().unwrap();
    let start = Instant::now();
    while fs::read_to_string(&seen).unwrap_or_default().is_empty() {
        assert!(start.elapsed() < Duration::from_secs(10));
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(
        fs::read_to_string(&seen).unwrap(),
        "-n /A B/nikothine.app\n"
    );
}

/// Builds and installs for real, into a folder of its own:
/// `NIKOTHINE_LIVE_REPO=/path/to/repo NIKOTHINE_LIVE_ROOT=/tmp/x cargo test -p nikothine-core live_update -- --ignored --nocapture`
#[test]
#[ignore = "runs a full release build"]
fn live_update_from_a_local_repository() {
    let repository = env::var("NIKOTHINE_LIVE_REPO").unwrap();
    let root = fs::canonicalize(env::var("NIKOTHINE_LIVE_ROOT").unwrap()).unwrap();
    let real = env::home_dir().unwrap();
    let home = root.join("home");
    let apps = root.join("Applications");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&apps).unwrap();
    let old = git(Path::new(&repository), &["rev-parse", "main~1"]);
    exe(
        &executable(&apps.join("nikothine.app")),
        &binary(&old, "clean", 1000),
    );
    exe(
        &home.join(".cargo/bin/nikothine"),
        &binary(&old, "clean", 1000),
    );
    // The short PATH of an app opened from the Finder.
    let bins = tool_dirs(&real, crate::Env::current().unwrap().bin_dirs);
    let mut updater = Updater {
        env: LocalEnv {
            home,
            system_apps: apps,
            build_root: root.clone(),
            running_app: None,
            running_exe: None,
            override_app: None,
            override_cli: None,
            override_helpers: None,
            released: false,
        },
        repository,
        branch: "main".into(),
        bins,
        running: Build::new(None, None),
        tools: None,
        isolated: false,
        channel: None,
    };
    let check = updater.check().unwrap();
    assert_eq!(check.state, State::Available);
    let stop = AtomicBool::new(false);
    let done = updater
        .install(&check.latest, false, Some(&stop), &|s| {
            println!("{}", s.label())
        })
        .unwrap();
    println!("{done:?}");
    assert!(done.app_updated && done.cli_updated);
    assert_eq!(updater.check().unwrap().state, State::UpToDate);
}
