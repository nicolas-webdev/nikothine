"""Shared pieces of the live acceptance scripts: logging, checks and temporary homes."""
import datetime
import os
import re
import shutil
import signal
import sys
import tempfile
import traceback

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
AGENTS = ["claude", "codex", "grok", "opencode", "agy", "fx"]
# nikothine also looks for agents in these folders, whatever PATH says.
SYSTEM_BINS = ["/opt/homebrew/bin", "/usr/local/bin"]
PREFIX = "nikothine-live."


class Failure(Exception):
    pass


def check(ok, what, detail=""):
    if not ok:
        raise Failure(f"{what}: {detail}" if detail != "" else what)


def same(got, want, what):
    check(got == want, what, f"got {got!r}, expected {want!r}")


class Log:
    def __init__(self, name):
        folder = os.environ.get("NIKOTHINE_LIVE_LOGS") or os.path.join(
            ROOT, ".ui-shots", "release", "live"
        )
        os.makedirs(folder, exist_ok=True)
        self.path = os.path.join(folder, re.sub(r"[^A-Za-z0-9._-]", "_", name) + ".log")
        self.file = open(self.path, "w", encoding="utf-8")
        self.passed = 0
        self.say(f"# {name} {datetime.datetime.now().astimezone().isoformat(timespec='seconds')}")

    def say(self, text):
        print(text, flush=True)
        self.file.write(text + "\n")
        self.file.flush()

    def ok(self, text):
        self.passed += 1
        self.say(f"ok    {text}")

    def info(self, text):
        self.say(f"      {text}")


def run(log, body, cleanup):
    """Runs `body`, always cleans up, and returns the exit code."""
    code = 0

    def stop(number, _frame):
        raise Failure(f"stopped by signal {number}")

    for number in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, stop)
    try:
        body()
    except Failure as error:
        log.say(f"FAIL  {error}")
        code = 1
    except KeyboardInterrupt:
        log.say("FAIL  interrupted")
        code = 130
    except Exception:
        log.say("FAIL  " + traceback.format_exc())
        code = 1
    finally:
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, signal.SIG_IGN)
        try:
            cleanup()
        except Exception as error:
            log.say(f"FAIL  cleanup: {error}")
            code = code or 1
    log.say(f"{'PASS' if code == 0 else 'FAILED'}: {log.passed} checks passed. Log: {log.path}")
    return code


def default_cli():
    target = os.environ.get("CARGO_TARGET_DIR") or os.path.join(ROOT, "target")
    return os.path.join(target, "debug", "nikothine")


def cli_path(path):
    path = os.path.abspath(path)
    if not (os.path.isfile(path) and os.access(path, os.X_OK)):
        sys.exit(f"{path} is not an executable. Build it with `cargo build` or name another one.")
    return path


def temp_dir():
    # A short, resolved path: Unix sockets and comparisons of paths need it.
    return os.path.realpath(tempfile.mkdtemp(prefix=PREFIX, dir="/tmp"))


def remove_dir(path):
    if path and os.path.basename(path).startswith(PREFIX) and os.path.isdir(path):
        for folder, dirs, _ in os.walk(path):
            for name in dirs:
                full = os.path.join(folder, name)
                if not os.path.islink(full):
                    os.chmod(full, 0o700)
        shutil.rmtree(path)


def clean_env(home, bins, tmp):
    """Nothing of the caller's environment, so no CODEX_HOME or API key leaks in."""
    return {
        "HOME": home,
        "PATH": ":".join([bins, "/usr/bin", "/bin", "/usr/sbin", "/sbin"]),
        "TMPDIR": tmp,
        "LANG": "en_US.UTF-8",
        "USER": os.environ.get("USER", "live"),
        "LOGNAME": os.environ.get("USER", "live"),
        "NO_COLOR": "1",
        "TERM": "dumb",
    }


def write(path, text, mode=0o644):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as file:
        file.write(text)
    os.chmod(path, mode)


def read(path):
    with open(path, "rb") as file:
        return file.read()


def hide_agents(bins, keep=()):
    """Stand-ins for agents installed system-wide, so that a scan never starts them."""
    for agent in AGENTS:
        if agent not in keep and any(os.path.isfile(os.path.join(d, agent)) for d in SYSTEM_BINS):
            write(os.path.join(bins, agent), "#!/bin/sh\nexit 1\n", 0o755)


def skill(name, body="Say hello to the reader."):
    return f"---\nname: {name}\ndescription: Live acceptance fixture {name}\n---\n\n{body}\n"
