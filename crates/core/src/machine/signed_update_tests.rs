use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use super::manifest::{Asset, Manifest, Signer};
use super::signed::Platform;
use super::*;

const APP: &str = "nikothine-macos-arm64.app.tar.gz";
const CLI: &str = "nikothine-cli-macos-arm64.tar.gz";
const INTEL_APP: &str = "nikothine-macos-x64.app.tar.gz";
const INTEL_CLI: &str = "nikothine-cli-macos-x64.tar.gz";
const ARM: &str = "nikothine-cli-linux-arm64.tar.gz";
const X64: &str = "nikothine-cli-linux-x64.tar.gz";

type Routes = Arc<Mutex<HashMap<String, Vec<u8>>>>;

/// Serves files, and redirects where a body starts with `->`.
fn serve(routes: Routes) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut first = String::new();
            let _ = reader.read_line(&mut first);
            let mut line = String::new();
            while reader.read_line(&mut line).is_ok_and(|n| n > 2) {
                line.clear();
            }
            let path = first.split(' ').nth(1).unwrap_or_default().to_owned();
            let body = routes.lock().unwrap().get(&path).cloned();
            let (head, body) = match body {
                Some(b) if b.starts_with(b"->") => (
                    format!(
                        "302 Found\r\nLocation: {}\r\nContent-Length: 0",
                        String::from_utf8_lossy(&b[2..])
                    ),
                    Vec::new(),
                ),
                Some(b) => (format!("200 OK\r\nContent-Length: {}", b.len()), b),
                None => ("404 Not Found\r\nContent-Length: 0".into(), Vec::new()),
            };
            let _ = write!(stream, "HTTP/1.1 {head}\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(&body);
        }
    });
    address
}

fn entry(out: &mut Vec<u8>, name: &str, kind: u8, body: &[u8]) {
    let mut h = [0u8; 512];
    h[..name.len()].copy_from_slice(name.as_bytes());
    h[100..107].copy_from_slice(b"0000755");
    h[124..135].copy_from_slice(format!("{:011o}", body.len()).as_bytes());
    h[148..156].fill(b' ');
    h[156] = kind;
    h[257..263].copy_from_slice(b"ustar\0");
    let sum: u32 = h.iter().map(|&b| u32::from(b)).sum();
    h[148..155].copy_from_slice(format!("{sum:06o}\0").as_bytes());
    out.extend(h);
    out.extend(body);
    out.resize(out.len().next_multiple_of(512), 0);
}

fn tarball(entries: &[(&str, u8, &[u8])]) -> Vec<u8> {
    let mut tar = Vec::new();
    for (name, kind, body) in entries {
        entry(&mut tar, name, *kind, body);
    }
    tar.extend([0; 1024]);
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(&tar).unwrap();
    gz.finish().unwrap()
}

fn one(body: &[u8]) -> Vec<u8> {
    tarball(&[("nikothine", b'0', body)])
}

fn bundle(body: &[u8]) -> Vec<u8> {
    tarball(&[
        ("nikothine.app/", b'5', b""),
        ("nikothine.app/Contents/MacOS/nikothine-desktop", b'0', body),
        ("nikothine.app/Contents/Resources/LICENSE", b'0', b"terms"),
    ])
}

fn commit(n: u8) -> String {
    format!("{n:x}").repeat(40)
}

fn stamp(version: &str, n: u8) -> String {
    format!(
        "{version}+git.{}.built.2027-01-01.{}",
        short(&commit(n)),
        1000 + u64::from(n)
    )
}

fn binary(version: &str, n: u8) -> Vec<u8> {
    let v = stamp(version, n);
    format!(
        "#!/bin/sh\n# nikothine-build:{v};\n# nikothine-source:{}:clean;\n\
         case \"$1\" in --version) echo nikothine-cli {v};; machine) echo nikothine/1;; esac\n",
        commit(n)
    )
    .into_bytes()
}

fn elf(machine: u8, version: &str, n: u8) -> Vec<u8> {
    let mut bytes = vec![0u8; 64];
    bytes[..6].copy_from_slice(b"\x7fELF\x02\x01");
    bytes[18] = machine;
    bytes.extend(binary(version, n));
    bytes
}

fn exe(path: &Path, body: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, body).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
}

fn assets(version: &str, n: u8) -> Vec<(&'static str, Vec<u8>)> {
    vec![
        (APP, bundle(&binary(version, n))),
        (CLI, one(&binary(version, n))),
        (ARM, one(&elf(183, version, n))),
        (X64, one(&elf(62, version, n))),
    ]
}

struct World {
    _temp: tempfile::TempDir,
    root: PathBuf,
    routes: Routes,
    key: Signer,
    updater: Updater,
}

fn updater(root: &Path, server: &str, keys: Vec<Vec<u8>>, tools: Option<PathBuf>) -> Updater {
    let (home, apps) = (root.join("home"), root.join("Applications"));
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&apps).unwrap();
    Updater {
        env: LocalEnv {
            home,
            system_apps: apps,
            build_root: PathBuf::new(),
            running_app: None,
            running_exe: None,
            override_app: None,
            override_cli: None,
            override_helpers: None,
            released: true,
        },
        repository: format!("{server}/o/r"),
        branch: String::new(),
        // No git, cargo or node anywhere.
        bins: Vec::new(),
        running: Build::new(None, None),
        tools,
        isolated: true,
        channel: Some(signed::Channel {
            base: url::Url::parse(&format!("{server}/o/r")).unwrap(),
            keys,
            platform: Platform::Mac("aarch64"),
            loopback: true,
        }),
    }
}

fn publish(routes: &Routes, version: &str, files: Vec<(String, Vec<u8>)>) {
    let mut routes = routes.lock().unwrap();
    for (name, body) in files {
        let pinned = format!("/o/r/releases/download/v{version}/{name}");
        let stored = format!("/assets/{version}/{name}");
        routes.insert(
            format!("/o/r/releases/latest/download/{name}"),
            format!("->{pinned}").into_bytes(),
        );
        routes.insert(pinned, format!("->{stored}").into_bytes());
        routes.insert(stored, body);
    }
}

impl World {
    fn new() -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(temp.path()).unwrap();
        let routes = Routes::default();
        let server = serve(routes.clone());
        let key = Signer::from_seed(&[7; 32]).unwrap();
        let other = Signer::from_seed(&[8; 32]).unwrap();
        exe(&root.join("bin/codesign"), b"#!/bin/sh\nexit 0\n");
        // The older key stays trusted while keys rotate.
        let keys = vec![other.public(), key.public()];
        let updater = updater(&root, &server, keys, Some(root.join("bin")));
        World {
            _temp: temp,
            root,
            routes,
            key,
            updater,
        }
    }

    fn release(&self, version: &str, n: u8, assets: Vec<(&str, Vec<u8>)>) {
        let manifest = Manifest {
            schema: 1,
            version: version.into(),
            commit: commit(n),
            date: "2027-01-01T00:00:00Z".into(),
            notes_url: format!("https://github.com/o/r/releases/tag/v{version}"),
            assets: assets
                .iter()
                .map(|(name, body)| Asset {
                    name: (*name).into(),
                    size: body.len() as u64,
                    sha256: crate::hash::sha256_hex(body),
                })
                .collect(),
        };
        let body = serde_json::to_vec(&manifest).unwrap();
        let signature = self.key.sign(&body).unwrap().into_bytes();
        let mut files: Vec<_> = assets.into_iter().map(|(n, b)| (n.to_owned(), b)).collect();
        files.push(("release.json".into(), body));
        files.push(("release.json.sig".into(), signature));
        publish(&self.routes, version, files);
    }

    fn edit(&self, version: &str, name: &str, change: impl FnOnce(&mut Vec<u8>)) {
        let mut routes = self.routes.lock().unwrap();
        change(
            routes
                .get_mut(&format!("/assets/{version}/{name}"))
                .unwrap(),
        );
    }

    fn app(&self) -> PathBuf {
        self.updater.env.system_apps.join("nikothine.app")
    }

    fn cli(&self) -> PathBuf {
        self.updater.env.home.join(".local/bin/nikothine")
    }

    fn helper(&self, id: &str) -> PathBuf {
        super::super::helper_installed(&self.updater.env, id)
    }

    fn have(&self, version: &str, n: u8) {
        exe(&executable(&self.app()), &binary(version, n));
        exe(&self.cli(), &binary(version, n));
    }

    fn install(&mut self, n: u8) -> Result<Installed, String> {
        self.updater.install(&commit(n), false, None, &|_| {})
    }

    fn untouched(&self) {
        assert_eq!(
            fs::read(executable(&self.app())).unwrap(),
            binary("1.0.0", 1)
        );
        assert_eq!(fs::read(self.cli()).unwrap(), binary("1.0.0", 1));
        assert!(!cache(&self.updater.env.home).join("download").exists());
    }

    fn channel(&mut self) -> &mut signed::Channel {
        self.updater.channel.as_mut().unwrap()
    }
}

#[test]
fn signed_update_installs_a_valid_upgrade_and_rolls_back() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    exe(&w.helper("linux-x86_64"), &elf(62, "1.0.0", 1));
    w.release("1.1.0", 2, assets("1.1.0", 2));
    w.updater.env.running_app = Some(w.app());

    let check = w.updater.check().unwrap();
    assert_eq!(check.state, State::Available);
    assert_eq!(check.latest, commit(2));
    assert_eq!(check.helpers, ["linux-x86_64"]);
    let release = check.release.unwrap();
    assert_eq!(release.version, "1.1.0");
    assert!(release.notes_url.ends_with("/v1.1.0") && release.size > 0);
    assert_eq!(release.adds_cli, None);

    let stages = RefCell::new(Vec::new());
    let done = w
        .updater
        .install(&commit(2), false, None, &|s| stages.borrow_mut().push(s))
        .unwrap();
    assert!(done.app_updated && done.cli_updated && done.restart);
    assert_eq!(done.version, stamp("1.1.0", 2));
    assert_eq!(
        stages.into_inner(),
        [
            Stage::Download,
            Stage::VerifyDownload,
            Stage::Install,
            Stage::Done
        ]
    );
    assert_eq!(fs::read(w.cli()).unwrap(), binary("1.1.0", 2));
    assert!(w.app().join("Contents/Resources/LICENSE").exists());
    assert_eq!(
        fs::read(w.helper("linux-x86_64")).unwrap(),
        elf(62, "1.1.0", 2)
    );
    assert!(!w.helper("linux-aarch64").exists());
    let backup = w.cli().with_file_name(".nikothine-backups/previous");
    assert_eq!(fs::read(backup).unwrap(), binary("1.0.0", 1));
    assert!(!cache(&w.updater.env.home).join("download").exists());
    assert!(
        fs::read_to_string(&done.log)
            .unwrap()
            .contains("Verified sha256")
    );

    assert_eq!(w.updater.check().unwrap().state, State::UpToDate);
    assert!(w.install(2).unwrap_err().contains("up to date"));

    if cfg!(target_os = "macos") {
        let preview = rollback::preview_in(&w.updater.env).unwrap().unwrap();
        assert_eq!(preview.parts.len(), 3);
        rollback::roll_back_in(&w.updater.env, &preview.id, w.updater.tools.as_deref()).unwrap();
        w.untouched();
        let check = w.updater.check().unwrap();
        assert!(check.skipped && !check.offered());
        assert!(w.install(2).unwrap_err().contains("rolled back from 1.1.0"));
        w.updater.install(&commit(2), true, None, &|_| {}).unwrap();
    }
}

#[test]
fn signed_update_refuses_a_tampered_manifest() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    w.edit("1.1.0", "release.json", |b| {
        *b = String::from_utf8_lossy(b)
            .replace("1.1.0", "9.1.0")
            .into_bytes();
    });
    assert!(w.updater.check().unwrap_err().contains("signature"));
    assert!(w.install(2).unwrap_err().contains("signature"));
    // Garbage is refused for its signature before it is parsed.
    w.edit("1.1.0", "release.json", |b| *b = b"not json".to_vec());
    assert!(w.updater.check().unwrap_err().contains("signature"));
    w.untouched();
}

#[test]
fn signed_update_refuses_a_tampered_asset() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    w.edit("1.1.0", CLI, |b| *b.last_mut().unwrap() ^= 1);
    assert!(w.install(2).unwrap_err().contains("does not match"));
    w.untouched();
    w.edit("1.1.0", CLI, |b| b.push(0));
    assert!(w.install(2).unwrap_err().contains("does not match"));
    w.edit("1.1.0", CLI, |b| b.truncate(10));
    assert!(w.install(2).unwrap_err().contains("does not match"));
    w.untouched();
}

#[test]
fn signed_update_refuses_an_unsigned_release() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    let stranger = Signer::from_seed(&[9; 32]).unwrap();
    let body = w.routes.lock().unwrap()["/assets/1.1.0/release.json"].clone();
    w.edit("1.1.0", "release.json.sig", |b| {
        *b = stranger.sign(&body).unwrap().into_bytes();
    });
    assert!(w.install(2).unwrap_err().contains("signature"));
    w.edit("1.1.0", "release.json.sig", |b| b.clear());
    assert!(w.install(2).unwrap_err().contains("not signed"));
    w.routes
        .lock()
        .unwrap()
        .remove("/assets/1.1.0/release.json.sig");
    assert!(w.updater.check().unwrap_err().contains("not signed"));
    assert!(w.install(2).unwrap_err().contains("not signed"));
    w.untouched();
}

#[test]
fn signed_update_refuses_a_downgrade() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("0.9.9", 3, assets("0.9.9", 3));
    assert_eq!(w.updater.check().unwrap().state, State::Ahead);
    for force in [false, true] {
        let error = w
            .updater
            .install(&commit(3), force, None, &|_| {})
            .unwrap_err();
        assert!(error.contains("never downgrades"), "{error}");
    }
    w.untouched();
    // The same version from another commit is not an update.
    w.release("1.0.0", 4, assets("1.0.0", 4));
    assert_eq!(w.updater.check().unwrap().state, State::UpToDate);
}

#[test]
fn signed_update_checks_the_embedded_version() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.0.5", 2));
    assert!(w.install(2).unwrap_err().contains("is not version 1.1.0"));
    w.release("1.1.0", 2, assets("1.1.0", 3));
    assert!(w.install(2).unwrap_err().contains("is not version 1.1.0"));
    assert!(
        w.install(5)
            .unwrap_err()
            .contains("Check for updates again")
    );
    w.untouched();
}

#[test]
fn signed_update_adds_a_missing_cli_in_local_bin() {
    let mut w = World::new();
    exe(&executable(&w.app()), &binary("1.0.0", 1));
    w.release("1.1.0", 2, assets("1.1.0", 2));
    let check = w.updater.check().unwrap();
    assert_eq!(check.release.unwrap().adds_cli, Some(text(&w.cli())));
    let done = w.install(2).unwrap();
    assert!(done.app_updated && done.cli_updated);
    assert!(w.cli().exists());
    assert!(!w.updater.env.home.join(".cargo").exists());

    // A command-line tool installed alone stays alone.
    let mut w = World::new();
    exe(&w.cli(), &binary("1.0.0", 1));
    w.release("1.1.0", 2, assets("1.1.0", 2));
    let done = w.install(2).unwrap();
    assert!(!done.app_updated && done.cli_updated && !w.app().exists());

    // An app opened from the disk image is not updated.
    let mut w = World::new();
    let elsewhere = w.root.join("Volumes/nikothine.app");
    exe(&executable(&elsewhere), &binary("1.0.0", 1));
    w.updater.env.running_app = Some(elsewhere);
    w.updater.running = Build::new(Some(stamp("1.0.0", 1)), None);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    assert!(w.install(2).unwrap_err().contains("Applications folder"));
}

// On Linux the running command is replaced wherever it is.
#[cfg(target_os = "macos")]
#[test]
fn signed_update_refuses_a_cli_in_another_folder() {
    let mut w = World::new();
    let custom = w.root.join("custom/nikothine");
    exe(&custom, &binary("1.0.0", 1));
    w.updater.env.running_exe = Some(custom.clone());
    w.updater.running = Build::new(Some(stamp("1.0.0", 1)), None);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    let error = w.updater.check().unwrap_err();
    assert!(error.contains("NIKOTHINE_BIN_DIR="), "{error}");
    assert!(w.install(2).unwrap_err().contains("Nothing was changed"));
    assert!(!w.cli().exists() && !w.app().exists());

    // Another copy in the usual folder is left alone too.
    w.have("1.0.0", 1);
    let backup = w.cli().with_file_name(".nikothine-backups/previous");
    exe(&backup, &binary("0.9.0", 3));
    assert!(w.install(2).is_err());
    w.untouched();
    if cfg!(target_os = "macos") {
        assert!(rollback::preview_in(&w.updater.env).is_err());
        assert!(rollback::roll_back_in(&w.updater.env, "any", None).is_err());
        // The managed copy itself, also through a link, still updates.
        let link = w.root.join("link");
        std::os::unix::fs::symlink(w.cli(), &link).unwrap();
        w.updater.env.running_exe = Some(link);
        assert!(rollback::preview_in(&w.updater.env).unwrap().is_some());
        assert!(w.install(2).unwrap().cli_updated);
    }
    assert_eq!(fs::read(custom).unwrap(), binary("1.0.0", 1));
}

#[test]
fn signed_update_fetches_and_finds_linux_helpers() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.updater.running = Build::new(Some(stamp("1.0.0", 1)), None);
    w.release("1.0.0", 1, assets("1.0.0", 1));
    w.release("1.1.0", 2, assets("1.1.0", 2));
    let channel = w.updater.channel.as_ref().unwrap();
    let path = w.updater.fetch_helper(channel, "linux-aarch64").unwrap();
    assert_eq!(fs::read(&path).unwrap(), elf(183, "1.0.0", 1));

    // Helpers inside the app serve the command-line tool and need no installing.
    fs::remove_file(&path).unwrap();
    let inside = w
        .app()
        .join("Contents/Resources/helpers/linux-x86_64/nikothine");
    exe(&inside, &elf(62, "1.0.0", 1));
    assert_eq!(
        super::super::latest_helper_in(&w.updater.env, "linux-x86_64"),
        Some(inside.clone())
    );
    let local = super::super::inspect_local_in(&w.updater.env).unwrap();
    assert!(!local.outdated());
    assert_eq!(local.helpers[0].path, text(&inside));

    exe(&path, &elf(183, "0.9.0", 3));
    let check = w.updater.check().unwrap();
    assert_eq!(check.helpers, ["linux-aarch64"]);
    w.have("1.1.0", 2);
    let done = w.install(2).unwrap();
    assert!(!done.app_updated && !done.cli_updated);
    assert_eq!(fs::read(&path).unwrap(), elf(183, "1.1.0", 2));
}

#[test]
fn signed_update_picks_the_files_for_each_mac() {
    let of = |arch, translated| Platform::of("macos", arch, translated).unwrap();
    assert_eq!(of("aarch64", false).cli_asset(), CLI);
    assert_eq!(of("aarch64", false).app_asset(), Some(APP));
    assert_eq!(of("x86_64", false).cli_asset(), INTEL_CLI);
    assert_eq!(of("x86_64", false).app_asset(), Some(INTEL_APP));
    assert_eq!(of("x86_64", true), of("aarch64", false));
    assert_eq!(Platform::Linux("x86_64").app_asset(), None);
    let error = Platform::of("freebsd", "x86_64", false).unwrap_err();
    assert!(error.ends_with(&format!("{SITE}/docs/updates")), "{error}");
    assert!(Platform::here().is_ok());

    let mut w = World::new();
    w.channel().platform = of("x86_64", false);
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    assert!(w.updater.check().unwrap_err().contains(INTEL_APP));
    let mut intel = binary("1.1.0", 2);
    intel.extend(b"# intel\n");
    let mut files = assets("1.1.0", 2);
    files.push((INTEL_APP, bundle(&intel)));
    files.push((INTEL_CLI, one(&intel)));
    w.release("1.1.0", 2, files);
    let done = w.install(2).unwrap();
    assert!(done.app_updated && done.cli_updated);
    assert_eq!(fs::read(w.cli()).unwrap(), intel);
    assert_eq!(fs::read(executable(&w.app())).unwrap(), intel);
}

#[test]
fn signed_update_fetches_the_app_for_another_kind_of_mac() {
    let w = World::new();
    w.have("1.0.0", 1);
    let macho = |cpu: u8, n: u8| {
        let mut bytes = vec![0xcf, 0xfa, 0xed, 0xfe, cpu, 0, 0, 1];
        bytes.extend(binary("1.0.0", n));
        bytes
    };
    let channel = w.updater.channel.as_ref().unwrap();
    let wanted = stamp("1.0.0", 1);
    let fetch = || w.updater.fetch_mac_app(channel, "x86_64", &wanted);

    w.release("1.0.0", 3, vec![(INTEL_APP, bundle(&macho(7, 3)))]);
    assert!(fetch().unwrap_err().contains("not the one published"));
    w.release("1.0.0", 1, vec![(INTEL_APP, bundle(&macho(12, 1)))]);
    assert!(fetch().unwrap_err().contains("no nikothine app for x86_64"));
    w.release("1.0.0", 1, vec![(INTEL_APP, bundle(&macho(7, 1)))]);
    let app = fetch().unwrap();
    assert_eq!(fs::read(executable(&app)).unwrap(), macho(7, 1));
    // Kept for the next machine.
    w.routes.lock().unwrap().clear();
    assert_eq!(fetch().unwrap(), app);
    w.untouched();
}

#[test]
fn signed_update_replaces_the_cli_in_place_on_linux() {
    let mut w = World::new();
    w.channel().platform = Platform::Linux("x86_64");
    let cli = w.root.join("opt/nikothine");
    exe(&cli, &binary("1.0.0", 1));
    w.updater.env.running_exe = Some(cli.clone());
    w.release("1.1.0", 2, vec![(X64, one(&binary("1.1.0", 2)))]);
    let done = w.install(2).unwrap();
    assert!(done.cli_updated && !done.app_updated);
    assert_eq!(fs::read(&cli).unwrap(), binary("1.1.0", 2));
    assert_eq!(
        fs::read(w.root.join("opt/.nikothine-backups/previous")).unwrap(),
        binary("1.0.0", 1)
    );
    w.release("1.2.0", 3, vec![(X64, one(&binary("1.2.0", 3)))]);
    let dir = w.root.join("opt");
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
    if rustix::fs::access(&dir, rustix::fs::Access::WRITE_OK).is_err() {
        assert!(w.install(3).unwrap_err().contains("install.sh"));
    }
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o755)).unwrap();
}

#[test]
fn signed_update_unpacks_only_safe_archives() {
    let temp = tempfile::tempdir().unwrap();
    let mut n = 0;
    let mut unpack = |bytes: &[u8], root: &str| {
        n += 1;
        let dir = temp.path().join(n.to_string());
        fs::create_dir(&dir).unwrap();
        archive::unpack(bytes, &dir, root, root == "nikothine").map(|()| dir)
    };
    let app = "nikothine.app";
    let pax = |path: &str| {
        let record = format!(" path={path}\n");
        format!("{}{record}", record.len() + 3).into_bytes()
    };
    let long = format!("nikothine.app/Contents/{}", "a".repeat(120));
    let dir = unpack(
        &tarball(&[("x", b'x', &pax(&long)), ("cut", b'0', b"hi")]),
        app,
    )
    .unwrap();
    assert_eq!(fs::read(dir.join(&long)).unwrap(), b"hi");
    for (name, kind) in [
        ("nikothine.app/../../evil", b'0'),
        ("/tmp/evil", b'0'),
        ("other/file", b'0'),
        ("nikothine.app/link", b'2'),
        ("nikothine.app/hard", b'1'),
        ("nikothine.app/dev", b'3'),
    ] {
        assert!(
            unpack(&tarball(&[(name, kind, b"")]), app).is_err(),
            "{name}"
        );
    }
    let escape = pax(&format!("nikothine.app/../../{}", "b".repeat(100)));
    assert!(unpack(&tarball(&[("x", b'x', &escape), ("ok", b'0', b"")]), app).is_err());
    let twice: [(&str, u8, &[u8]); 2] = [("nikothine", b'0', b"a"), ("nikothine", b'0', b"b")];
    assert!(unpack(&tarball(&twice), "nikothine").is_err());
    assert!(unpack(&tarball(&[("extra", b'0', b"a")]), "nikothine").is_err());
    assert!(unpack(b"plain", "nikothine").is_err());
    assert!(!temp.path().join("evil").exists());

    // What the system tar writes is accepted too.
    let src = temp.path().join("src");
    exe(
        &src.join("nikothine.app/Contents/MacOS/nikothine-desktop"),
        b"x",
    );
    let out = Command::new("tar")
        .env("COPYFILE_DISABLE", "1")
        .arg("-czf")
        .arg("-")
        .arg("-C")
        .arg(&src)
        .arg("nikothine.app")
        .output()
        .unwrap();
    let dir = unpack(&out.stdout, app).unwrap();
    assert!(executable_file(&executable(&dir.join(app))));
}

#[test]
fn signed_update_follows_only_trusted_redirects() {
    let mut w = World::new();
    w.have("1.0.0", 1);
    w.release("1.1.0", 2, assets("1.1.0", 2));
    w.routes.lock().unwrap().insert(
        "/o/r/releases/latest/download/release.json".into(),
        b"->http://example.com/release.json".to_vec(),
    );
    assert!(w.updater.check().unwrap_err().contains("does not trust"));

    let channel = w.channel();
    channel.loopback = false;
    channel.base = url::Url::parse("https://github.com/o/r").unwrap();
    let allows = |u: &str| channel.allows(&url::Url::parse(u).unwrap());
    assert!(allows("https://github.com/o/r/releases/download/v1.0.0/x"));
    assert!(allows(
        "https://release-assets.githubusercontent.com/a?sig=1"
    ));
    assert!(allows("https://objects.githubusercontent.com/a"));
    assert!(!allows("http://objects.githubusercontent.com/a"));
    assert!(!allows("http://github.com/o/r"));
    assert!(!allows("https://github.com.evil.test/a"));
    assert!(!allows("https://evil.test/a"));
    assert!(!allows("https://user@github.com/a"));
    assert!(!allows("https://github.com:8443/a"));
    assert_eq!(channel.site(), "https://o.github.io/r");
}

#[test]
fn signed_update_channel_comes_from_the_config() {
    let temp = tempfile::tempdir().unwrap();
    let home = temp.path();
    assert_eq!(config(home).unwrap().channel, None);
    let file = home.join(CONFIG);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, r#"{"channel":"release"}"#).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(config(home).unwrap().channel, Some(Channel::Release));
    fs::write(&file, r#"{"channel":"source"}"#).unwrap();
    assert_eq!(config(home).unwrap().channel, Some(Channel::Source));
    fs::write(&file, r#"{"channel":"beta"}"#).unwrap();
    assert!(config(home).is_err());
    for given in [
        "https://github.com/o/r.git",
        "git@github.com:o/r.git",
        "ssh://git@github.com/o/r",
    ] {
        assert_eq!(
            signed::web_address(given).as_deref(),
            Some("https://github.com/o/r")
        );
    }
    assert_eq!(signed::web_address("/srv/repo"), None);
    assert_eq!(
        pages_address("https://github.com/Someone/fork").as_deref(),
        Some("https://someone.github.io/fork")
    );
    assert_eq!(
        pages_address("https://github.com/o/o.github.io").as_deref(),
        Some("https://o.github.io")
    );
    assert_eq!(pages_address("https://example.com/o/r"), None);
    assert!(installer().starts_with(PROJECT) && SITE.starts_with("http"));
    assert!(
        !manifest::public_keys(env!("NIKOTHINE_RELEASE_KEYS"))
            .unwrap()
            .is_empty()
    );
}

/// Installs a release made by `examples/release.rs` into a folder of its own:
/// `NIKOTHINE_LIVE_RELEASE=<dir> NIKOTHINE_LIVE_ROOT=<dir> cargo test -p nikothine-core live_signed_update -- --ignored --nocapture`
#[test]
#[ignore = "needs a signed release folder"]
fn live_signed_update_from_a_release_folder() {
    let dir = PathBuf::from(env::var("NIKOTHINE_LIVE_RELEASE").unwrap());
    let root = fs::canonicalize(env::var("NIKOTHINE_LIVE_ROOT").unwrap()).unwrap();
    let keys = manifest::public_keys(env!("NIKOTHINE_RELEASE_KEYS")).unwrap();
    let body = fs::read(dir.join("release.json")).unwrap();
    let found = manifest::verify(
        &body,
        &fs::read(dir.join("release.json.sig")).unwrap(),
        &keys,
    )
    .unwrap();
    let routes = Routes::default();
    let server = serve(routes.clone());
    let files = fs::read_dir(&dir)
        .unwrap()
        .map(|e| {
            let e = e.unwrap();
            (
                e.file_name().into_string().unwrap(),
                fs::read(e.path()).unwrap(),
            )
        })
        .collect();
    publish(&routes, &found.version, files);
    let mut updater = updater(&root, &server, keys, None);
    updater.channel.as_mut().unwrap().platform = Platform::here().unwrap();
    let app = updater.env.system_apps.join("nikothine.app");
    exe(&executable(&app), &binary("0.0.1", 1));
    let check = updater.check().unwrap();
    println!("{}", serde_json::to_string_pretty(&check).unwrap());
    assert_eq!(check.state, State::Available);
    let done = updater
        .install(&check.latest, false, None, &|s| println!("{}", s.label()))
        .unwrap();
    println!("{}", serde_json::to_string_pretty(&done).unwrap());
    assert!(done.app_updated && done.cli_updated);
    assert_eq!(updater.check().unwrap().state, State::UpToDate);
    println!("{}", fs::read_to_string(&done.log).unwrap());
}
