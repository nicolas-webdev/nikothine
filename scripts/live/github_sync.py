"""The steps of scripts/live/github.sh."""
import sys

sys.dont_write_bytecode = True

import argparse
import json
import os
import re
import secrets
import shlex
import shutil
import subprocess

import gh_guard
from common import (Failure, Log, check, clean_env, cli_path, default_cli, hide_agents, read,
                    remove_dir, run, same, skill, temp_dir, write)

KEEP_ENV = ("HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", "XDG_CONFIG_HOME",
            "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR",
            "DBUS_SESSION_BUS_ADDRESS", "GH_CONFIG_DIR", "HTTPS_PROXY", "https_proxy",
            "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE")
RULES = ".codex/AGENTS.md"


class Hub:
    """Direct access to the throwaway repository, to check what nikothine did."""

    def __init__(self, gh, top):
        self.config = {"gh": gh, "name": f"nikothine-livetest-{secrets.token_hex(6)}",
                       "login": "", "log": f"{top}/gh.log", "marker": f"{top}/created",
                       "env": {k: os.environ[k] for k in KEEP_ENV if k in os.environ}}
        self.env = dict(os.environ, GH_HOST="github.com", GH_PROMPT_DISABLED="1",
                        GH_NO_UPDATE_NOTIFIER="1", NO_COLOR="1")
        for key in ("GH_DEBUG", "DEBUG", "GH_REPO"):
            self.env.pop(key, None)
            self.config["env"].pop(key, None)

    def gh(self, *args, body=None):
        extra = ["--input", "-"] if body is not None else []
        return subprocess.run([self.config["gh"], "api", *args, *extra], env=self.env, cwd="/",
                              input=json.dumps(body) if body is not None else "",
                              capture_output=True, text=True, timeout=90)

    def get(self, *args, body=None):
        done = self.gh(*args, body=body)
        # gh's own text is left out, in case it ever quotes a credential.
        status = re.search(r"HTTP [0-9]{3}", done.stderr)
        check(done.returncode == 0, f"gh api {' '.join(args)} failed",
              status.group() if status else f"exit {done.returncode}")
        return done.stdout

    @property
    def repo(self):
        return f"{self.config['login']}/{self.config['name']}"

    def sign_in(self):
        head = self.get("-i", "user")
        scopes = re.search(r"(?im)^x-oauth-scopes:(.*)$", head)
        self.scopes = None if scopes is None else [s.strip() for s in scopes.group(1).split(",")]
        self.config["login"] = json.loads(self.get("user"))["login"]
        done = self.gh(f"repos/{self.repo}")
        check(done.returncode != 0 and "HTTP 404" in done.stderr,
              f"could not confirm that {self.repo} is free")

    def about(self):
        return json.loads(self.get(f"repos/{self.repo}"))

    def cloud(self, ref=None):
        at = f"?ref={ref}" if ref else ""
        return json.loads(self.get("-H", gh_guard.RAW,
                                   f"repos/{self.repo}/contents/{gh_guard.FILE}{at}"))

    def commits(self):
        return [c["sha"] for c in json.loads(self.get(f"repos/{self.repo}/commits?per_page=50"))]

    def dispose(self, log):
        if not os.path.exists(self.config["marker"]):
            return
        name = self.config["name"]
        check(gh_guard.THROWAWAY.fullmatch(name), "refusing to remove another repository")
        done = self.gh(f"repos/{self.repo}")
        if done.returncode != 0 and "HTTP 404" in done.stderr:
            log.info(f"{self.repo} was not created")
            return
        check(done.returncode == 0, f"could not look up {self.repo}; remove it by hand")
        about = json.loads(done.stdout)
        check(about["full_name"].lower() == self.repo.lower()
              and about.get("description") == gh_guard.description(name),
              f"{self.repo} is not the repository of this run; left alone")
        if self.scopes is None or "delete_repo" in self.scopes:
            if self.gh("-X", "DELETE", f"repos/{self.repo}").returncode == 0:
                log.info(f"deleted {self.repo}")
                return
        done = self.gh("-X", "PATCH", f"repos/{self.repo}", body={"archived": True})
        check(done.returncode == 0 and json.loads(done.stdout).get("archived") is True,
              f"could not delete or archive {self.repo}; remove it by hand")
        log.say(f"NOTE  gh may not delete repositories, so {self.repo} was archived. "
                f"Delete it with: gh auth refresh -s delete_repo && gh repo delete {self.repo}")


class Mac:
    def __init__(self, cli, top, name, bins):
        self.cli, self.name, self.home = cli, name, f"{top}/{name}"
        os.makedirs(f"{self.home}/.codex")
        self.env = clean_env(self.home, bins, f"{top}/tmp")
        for key in ("GH_TOKEN", "GITHUB_TOKEN"):
            if os.environ.get(key):
                self.env[f"LIVE_{key}"] = os.environ[key]

    def call(self, *args, data=""):
        return subprocess.run([self.cli, *args], input=data, env=self.env, cwd=self.home,
                              capture_output=True, text=True, timeout=300)

    def nk(self, *args):
        done = self.call(*args)
        check(done.returncode == 0, f"{self.name}: {' '.join(args)}", done.stderr.strip())
        return done.stdout

    def rpc(self, method, **args):
        done = self.call("rpc", method, data=json.dumps(args))
        check(done.returncode == 0, f"{self.name}: {method}", done.stderr.strip())
        return json.loads(done.stdout)

    def fails(self, method, expect, **args):
        done = self.call("rpc", method, data=json.dumps(args))
        check(done.returncode != 0 and expect in done.stderr,
              f"{self.name}: {method} should fail with '{expect}'", done.stderr.strip() or "it worked")

    def put(self, rel, text):
        write(f"{self.home}/{rel}", text)

    def get(self, rel):
        path = f"{self.home}/{rel}"
        return read(path).decode() if os.path.exists(path) else None

    def preview(self, keep=None):
        plan = self.rpc("cloud_preview", keep=keep or {})
        same(plan["left_out"], [], f"{self.name}: left out")
        return plan

    def sync(self, keep=None, plan=None):
        plan = plan or self.preview(keep)
        return plan, self.rpc("cloud_sync", keep=keep or {}, stamp=plan["stamp"])

    def profiles(self):
        return {p["name"]: p["skills"] for p in json.loads(self.nk("profiles", "--json"))}


def keys(steps):
    return sorted(s["key"] for s in steps)


def scenario(log, hub, a, b):
    mine = ".codex/skills/live-draft/SKILL.md"
    theirs = ".agents/skills/live-draft/SKILL.md"
    v1, r1 = skill("live-draft", "First draft."), "# Rules\n\nFirst rules: café.\n"
    a.put(mine, v1)
    a.put(RULES, r1)
    a.put(".codex/config.toml", '[mcp_servers.docs]\nurl = "https://example.org/live-hidden"\n')
    a.nk("profile", "save", "Live", "live-draft")
    options = {"skills": True, "instructions": True, "mcp": True}

    start = a.rpc("cloud_connection")
    same((start["repo"], start["gh"]), (None, True), "state before connecting")
    a.fails("cloud_preview", "sync is off", keep={})
    link = a.rpc("cloud_connect", **options)
    same(link["repo"], f"{hub.config['login']}/{gh_guard.FIXED}", "connected repository")
    about = hub.about()
    same(about["private"], True, "the repository is private")
    same(a.rpc("cloud_versions"), [], "history of a new repository")
    log.ok(f"connect: created the private repository {hub.repo}, empty history")

    plan = a.preview()
    same(plan["quiet"], False, "the first sync needs confirmation")
    same(sorted(s["thing"] for s in plan["up"]), ["instruction", "mcp", "profile", "skill"], "upload plan")
    same(a.rpc("cloud_versions"), [], "a preview uploaded something")
    _, done = a.sync(plan=plan)
    check(done["connection"]["last"], "no time of the last sync")
    cloud = hub.cloud()
    same(cloud["skills"]["live-draft"]["files"]["SKILL.md"], v1, "skill on GitHub")
    same(cloud["instructions"][RULES], r1, "instructions on GitHub")
    same([p["name"] for p in cloud["profiles"]], ["Live"], "profile on GitHub")
    check("live-hidden" not in json.dumps(cloud), "an MCP address reached GitHub")
    first = hub.commits()
    same(len(first), 1, "commits after the upload")
    again = a.preview()
    same((again["up"], again["down"], again["conflicts"]), ([], [], []), "second preview")
    log.ok("upload: profile, skill, instructions and MCP list are on GitHub")

    same(b.rpc("cloud_connect", **options)["repo"], link["repo"], "second home's repository")
    plan = b.preview()
    same(sorted(s["thing"] for s in plan["down"]), ["instruction", "profile", "skill"], "download plan")
    same(list(plan["mcp"]), [link["inventory"]], "MCP list of the first home")
    same(b.get(theirs), None, "a preview wrote files")
    _, done = b.sync(plan=plan)
    same((b.get(theirs), b.get(RULES)), (v1, r1), "downloaded files")
    same(b.profiles(), {"Live": ["live-draft"]}, "downloaded profile")
    same(b.get(".codex/config.toml"), None, "an MCP list configured an agent")
    check(done["receipt"], "no receipt for the download")
    same(hub.commits(), first, "a download made a commit")
    log.ok("download: the second home received the same bytes")

    # Both sides edit the same two things.
    v2a, v2b = skill("live-draft", "Second draft from A."), skill("live-draft", "Second draft from B.")
    r2a, r2b = "# Rules\n\nRules from A.\n", "# Rules\n\nRules from B.\n"
    b.put(theirs, v2b)
    b.put(RULES, r2b)
    stale = b.preview()
    a.put(mine, v2a)
    a.put(RULES, r2a)
    a.sync()
    b.fails("cloud_sync", "changed since the preview", keep={}, stamp=stale["stamp"])
    plan = b.preview()
    both = [f"instruction/{RULES}", "skill/live-draft"]
    same(keys(plan["conflicts"]), both, "conflicts")
    same((plan["up"], plan["down"], plan["quiet"]), ([], [], False), "undecided conflicts")
    b.sync(plan=plan)
    same((b.get(theirs), b.get(RULES)), (v2b, r2b), "undecided conflicts changed this home")
    same(hub.cloud()["instructions"][RULES], r2a, "undecided conflicts changed GitHub")
    keep = {both[0]: "github", both[1]: "mac"}
    plan = b.preview(keep)
    same((keys(plan["up"]), keys(plan["down"]), plan["quiet"]), ([both[1]], [both[0]], False),
         "resolved plan")
    _, done = b.sync(keep, plan)
    cloud = hub.cloud()
    same((b.get(RULES), b.get(theirs)), (r2a, v2b), "resolved files here")
    same((cloud["instructions"][RULES], cloud["skills"]["live-draft"]["files"]["SKILL.md"]),
         (r2a, v2b), "resolved files on GitHub")
    log.ok("conflict: stale preview refused, undecided left alone, each side kept once")

    count = len(hub.commits())
    b.nk("undo", done["receipt"]["id"])
    same(b.get(RULES), r2b, "undo did not restore the instructions")
    plan = b.preview()
    same([(s["key"], s["undone"], s["step"]) for s in plan["up"]], [(both[0], True, "change")],
         "plan after undo")
    same(plan["quiet"], False, "an undone download needs confirmation")
    same(len(hub.commits()), count, "undo wrote to GitHub")
    b.sync(plan=plan)
    same(hub.cloud()["instructions"][RULES], r2b, "undone state on GitHub")
    log.ok("undo: restored the bytes, marked the next upload as undone, then sent it")

    versions = a.rpc("cloud_versions")
    same([v["id"] for v in versions], hub.commits(), "history")
    same(len(versions), 4, "number of versions")
    same(versions[-1]["id"], first[0], "oldest version")
    check(all(v["about"] and v["at"] for v in versions), "version without text or time")
    a.fails("cloud_restore", "already the newest", id=versions[0]["id"])
    a.rpc("cloud_restore", id=first[0])
    same(hub.cloud(), hub.cloud(first[0]), "restored file on GitHub")
    same(a.get(mine), v2a, "restore changed this home before a sync")
    newest = a.rpc("cloud_versions")
    same(len(newest), 5, "restore keeps the history")
    check(newest[0]["about"].startswith("Go back to version"), "restore message", newest[0]["about"])
    a.sync()
    b.sync()
    same((a.get(mine), a.get(RULES), b.get(theirs), b.get(RULES)), (v1, r1, v1, r1),
         "restored files")
    log.ok("history: four versions listed, the first restored and synced to both homes")

    same(b.rpc("cloud_disconnect")["repo"], None, "disconnect")
    same(len(hub.commits()), 5, "disconnect changed the repository")
    log.ok("disconnect: the repository stays")


def guard_selftest(guard, login):
    """The guard must refuse other repositories before nikothine gets to use it."""
    for args in (["api", f"repos/{login}/other"], ["api", f"repos/someone-else/{gh_guard.FIXED}"],
                 ["api", f"repos/{login}/{gh_guard.FIXED}/../other"],
                 ["api", "-X", "DELETE", f"repos/{login}/{gh_guard.FIXED}"],
                 ["api", "graphql"], ["repo", "delete", f"{login}/{gh_guard.FIXED}"],
                 ["auth", "token"]):
        done = subprocess.run([guard, *args], input="", capture_output=True, text=True, timeout=30)
        check(done.returncode != 0 and "guard refused" in done.stderr, f"guard allowed {args}")


def main():
    parser = argparse.ArgumentParser(prog="scripts/live/github.sh",
                                     description="Sync two temporary homes through real GitHub.")
    parser.add_argument("cli", nargs="?", default=default_cli(),
                        help="path to the nikothine command to test (default: %(default)s)")
    cli = cli_path(parser.parse_args().cli)
    gh = shutil.which("gh")
    if not gh:
        sys.exit("The GitHub command `gh` is not installed.")
    log = Log("github")
    top = temp_dir()
    hub = Hub(os.path.abspath(gh), top)

    def body():
        bins = f"{top}/bin"
        os.makedirs(bins)
        os.makedirs(f"{top}/tmp")
        hub.sign_in()
        log.info(f"signed in as {hub.config['login']}; scopes: "
                 f"{', '.join(hub.scopes) if hub.scopes is not None else 'not reported'}")
        log.info(f"throwaway repository: {hub.repo}")
        config = f"{top}/guard.json"
        write(config, json.dumps(hub.config), 0o600)
        command = " ".join(map(shlex.quote, [sys.executable, "-I", "-B",
                                             os.path.abspath(gh_guard.__file__), config]))
        write(f"{bins}/gh", f'#!/bin/sh\nexec {command} "$@"\n', 0o755)
        write(f"{bins}/curl", "#!/bin/sh\nexit 1\n", 0o755)
        hide_agents(bins)
        guard_selftest(f"{bins}/gh", hub.config["login"])
        os.remove(hub.config["log"])
        log.ok("guard: other repositories and commands are refused")
        a, b = Mac(cli, top, "a", bins), Mac(cli, top, "b", bins)
        log.info(a.nk("--version").strip())
        scenario(log, hub, a, b)
        calls = read(hub.config["log"]).decode().splitlines()
        same([c for c in calls if c.startswith("REFUSED")], [], "refused requests")
        log.ok(f"guard: {len(calls)} requests, all to the throwaway repository or `user`")

    def cleanup():
        try:
            if os.path.exists(hub.config["log"]):
                calls = read(hub.config["log"]).decode()
                write(os.path.join(os.path.dirname(log.path), "github-requests.log"), calls)
                for line in calls.splitlines():
                    if line.startswith("REFUSED"):
                        log.say(f"FAIL  {line}")
        finally:
            try:
                hub.dispose(log)
            finally:
                remove_dir(top)

    return run(log, body, cleanup)


if __name__ == "__main__":
    sys.exit(main())
