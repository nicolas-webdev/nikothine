//! Quits the running app the way its Quit menu item does, and opens it again.
use super::*;

const QUIT_LIMIT: Duration = Duration::from_secs(20);

/// Asks one process to quit through AppKit. Needs no Automation permission.
const QUIT: &str = "function run(argv) {
  ObjC.import('AppKit');
  var app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(argv[0]));
  if (app.isNil()) return 'missing';
  return app.terminate ? 'asked' : 'refused';
}";

/// Opens the bundle once the old process is gone. Gives up after a minute.
const WAITER: &str = r#"i=0
while kill -0 "$1" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -gt 600 ] && exit 1
  sleep 0.1
done
sleep 0.5
for try in 1 2 3; do
  "$3" -n "$2" && exit 0
  sleep 1
done
exit 1"#;

/// Process ids in `ps` output that run the app window, not its background services.
pub(super) fn app_pids(listing: &str, exes: &[String]) -> Vec<u32> {
    listing
        .lines()
        .filter_map(|line| {
            let (pid, args) = line.trim().split_once(' ')?;
            let args = args.trim();
            let rest = exes.iter().find_map(|exe| {
                let rest = args.strip_prefix(exe.as_str())?;
                (rest.is_empty() || rest.starts_with(' ')).then_some(rest.trim())
            })?;
            let first = rest.split(' ').next().unwrap_or_default();
            // `machine` serves SSH and `gateway` serves agents from the same executable.
            if matches!(first, "machine" | "gateway") {
                return None;
            }
            pid.parse().ok()
        })
        .collect()
}

fn running(path: &Path) -> Vec<u32> {
    let mut exes = vec![text(&executable(path))];
    if let Ok(real) = fs::canonicalize(path) {
        exes.push(text(&executable(&real)));
    }
    let mut command = Command::new("/bin/ps");
    command
        .args(["-axww", "-o", "pid=,args="])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    run(&mut command, "ps", Duration::from_secs(5), false, None)
        .map(|ran| app_pids(&ran.out, &exes))
        .unwrap_or_default()
}

/// Whether the app at `path` is open.
pub fn app_running(path: &str) -> bool {
    !running(Path::new(path)).is_empty()
}

fn alive(pid: u32) -> bool {
    i32::try_from(pid)
        .ok()
        .and_then(rustix::process::Pid::from_raw)
        .is_some_and(|pid| rustix::process::test_kill_process(pid).is_ok())
}

fn ask_to_quit(pid: u32) -> Result<(), String> {
    let mut command = Command::new("/usr/bin/osascript");
    command
        .args(["-l", "JavaScript", "-e", QUIT, &pid.to_string()])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let ran = run(
        &mut command,
        "osascript",
        Duration::from_secs(15),
        false,
        None,
    )?;
    match ran.out.trim() {
        "asked" => Ok(()),
        _ if !alive(pid) => Ok(()),
        _ => Err("macOS did not accept the request to quit nikothine.".into()),
    }
}

fn open(path: &Path) -> Result<(), String> {
    let mut command = Command::new("/usr/bin/open");
    command
        .arg("-n")
        .arg(path)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let ran = run(&mut command, "open", Duration::from_secs(30), false, None)?;
    if ran.ok() {
        Ok(())
    } else {
        Err(format!(
            "nikothine quit but did not open again: {}",
            last_line(&ran.err)
        ))
    }
}

/// Waits for every process to end after asking. Never forces one.
pub(super) fn quit_all(
    pids: &[u32],
    ask: &dyn Fn(u32) -> Result<(), String>,
    alive: &dyn Fn(u32) -> bool,
    limit: Duration,
) -> Result<(), String> {
    for &pid in pids {
        ask(pid)?;
    }
    let start = Instant::now();
    while pids.iter().any(|&pid| alive(pid)) {
        if start.elapsed() > limit {
            return Err("nikothine did not quit. It was left open.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

/// Quits the app at `path` gracefully and opens it again. `false` when it was not open.
pub fn restart_app(path: &str) -> Result<bool, String> {
    let path = Path::new(path);
    let pids = running(path);
    if pids.is_empty() {
        return Ok(false);
    }
    quit_all(&pids, &ask_to_quit, &alive, QUIT_LIMIT)?;
    // LaunchServices notices the exit a moment later.
    std::thread::sleep(Duration::from_millis(500));
    open(path)?;
    Ok(true)
}

pub(super) fn wait_then_open(pid: u32, app: &Path, opener: &Path) -> Result<(), String> {
    Command::new("/bin/sh")
        .args(["-c", WAITER, "nikothine-relaunch", &pid.to_string()])
        .arg(app)
        .arg(opener)
        .current_dir("/")
        .env("PATH", "/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()
        .map(drop)
        .map_err(|_| "Could not arrange to reopen nikothine.".into())
}

/// Arranges for the app at `path` to open in front once this process has exited.
/// The caller then quits normally.
pub fn relaunch_after_exit(path: &str) -> Result<(), String> {
    let app = Path::new(path);
    if !app.is_absolute() || !app_ready(app) {
        return Err(format!("{path} is not an app bundle."));
    }
    wait_then_open(std::process::id(), app, Path::new("/usr/bin/open"))
}
