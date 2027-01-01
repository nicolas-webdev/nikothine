#!/usr/bin/env python3
"""Live acceptance test of the `nikothine machine` protocol over real SSH.

  scripts/live/ssh.py [--old | --old-path PATH] <mac cli> <host> <remote cli path>

<remote cli path> is a local build for the other machine. It is copied into a
fresh temporary folder there. `remote:/path` copies a build already on that machine.
Both sides use only temporary homes. The installed nikothine is never changed.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import hashlib
import json
import os
import queue
import re
import shlex
import subprocess
import threading

from common import (AGENTS, PREFIX, ROOT, SYSTEM_BINS, Failure, Log, check, clean_env, cli_path,
                    remove_dir, run, same, skill, temp_dir)

HELLO = "nikothine/1"
OLDER = "That machine has an older nikothine."
PRIVATE = "live-private-marker"
# The options of `ssh_command` in crates/core/src/machine/update.rs, except that
# one private connection carries every command of this run.
SSH = ["-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes", "-oUpdateHostKeys=no",
       "-oForwardAgent=no", "-oForwardX11=no", "-oClearAllForwardings=yes",
       "-oPermitLocalCommand=no", "-oConnectTimeout=8", "-oConnectionAttempts=1",
       "-oServerAliveInterval=15", "-oServerAliveCountMax=2"]
# The same gates as `Remote::ask` in apps/desktop/src-tauri/src/ssh.rs.
GATES = {
    "environments": {"preview_environment", "apply_environment"},
    "installs": {"preview_install", "install", "audit"},
    "batch_changes": {"share_files", "preview_missing", "receive_missing", "preview_copies",
                      "sync_copies", "preview_servers", "change_servers"},
}
q = shlex.quote


class Closed(Exception):
    pass


class Refused(Exception):
    pass


class Side:
    """One machine. `sh` runs a POSIX shell script there."""

    def __init__(self, name, host=None, control=None):
        self.name, self.host, self.control = name, host, control
        self.top = None

    def argv(self, script):
        if self.host is None:
            return ["/bin/sh", "-c", script]
        return ["/usr/bin/ssh", *SSH, f"-oControlPath={self.control}", "--", self.host,
                f"exec /bin/sh -c {q(script)}"]

    def sh(self, script, data=b"", ok=True):
        done = subprocess.run(self.argv("umask 022\n" + script), input=data,
                              capture_output=True, timeout=180)
        if ok and done.returncode != 0:
            raise Failure(f"{self.name}: `{script[:120]}` exited {done.returncode}: "
                          f"{done.stderr.decode(errors='replace').strip()}")
        return done.stdout if ok else done

    def text(self, script):
        return self.sh(script).decode().strip()

    def prepare(self):
        if self.host is None:
            self.top = temp_dir()
        else:
            top = self.text(f'd=$(mktemp -d /tmp/{PREFIX}XXXXXXXX) && cd "$d" && pwd -P')
            check(re.fullmatch(rf"(/private)?/tmp/{re.escape(PREFIX)}[A-Za-z0-9]+", top),
                  "unexpected temporary folder", top)
            self.top = top
        self.bins, self.tmp = f"{self.top}/bin", f"{self.top}/tmp"
        # Stand-ins keep scans from starting agents installed system-wide.
        self.sh(f"""set -e; mkdir {self.bins} {self.tmp}
for a in {' '.join(AGENTS)}; do
  for d in {' '.join(SYSTEM_BINS)}; do
    if [ -f "$d/$a" ]; then printf '#!/bin/sh\\nexit 1\\n' > {self.bins}/$a; chmod 755 {self.bins}/$a; fi
  done
done""")

    def home(self, name):
        home = Home(self, f"{self.top}/{name}")
        self.sh(f"mkdir {home.path}")
        return home

    def remove(self):
        if self.top is None:
            return
        if self.host is None:
            remove_dir(self.top)
        else:
            self.sh(f"chmod -R u+rwx {self.top} 2>/dev/null; rm -rf {self.top}; test ! -e {self.top}")


class Home:
    def __init__(self, side, path):
        self.side, self.path = side, path

    def env(self):
        return clean_env(self.path, self.side.bins, self.side.tmp)

    def command(self, program, *args):
        pairs = " ".join(q(f"{k}={v}") for k, v in self.env().items())
        return f"cd {self.path} && exec env -i {pairs} {q(program)} {' '.join(map(q, args))}"

    def put(self, rel, text, mode="644"):
        path = q(f"{self.path}/{rel}")
        self.side.sh(f'mkdir -p "$(dirname {path})" && cat > {path} && chmod {mode} {path}',
                     text.encode())

    def get(self, rel):
        return self.side.sh(f"cat {q(f'{self.path}/{rel}')}")

    def has(self, rel):
        return self.side.sh(f"test -e {q(f'{self.path}/{rel}')}", ok=False).returncode == 0

    def drop(self, rel):
        self.side.sh(f"rm -f {q(f'{self.path}/{rel}')}")

    def snapshot(self):
        """Every file an agent reads, with its hash and executable bit."""
        return self.side.text(f"""cd {self.path}
if command -v sha256sum >/dev/null; then sum=sha256sum; else sum='shasum -a 256'; fi
for d in .codex .grok .agents .claude; do
  [ -d $d ] || continue
  find $d -type f | LC_ALL=C sort | while IFS= read -r f; do
    x=-; [ -x "$f" ] && x=x
    echo "$x $($sum < "$f" | cut -d' ' -f1) $f"
  done
done""")

    def rel(self, path):
        check(path.startswith(self.path + "/"), f"{path} is outside the temporary home")
        return path[len(self.path) + 1:]


class Pipe:
    """One `nikothine machine` connection."""

    def __init__(self, home, program, gated=False):
        self.home, self.gated, self.flags = home, gated, {}
        self.child = subprocess.Popen(home.side.argv(home.command(program, "machine")),
                                      stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                      stderr=subprocess.DEVNULL)
        self.lines = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        try:
            same(self._line(30), HELLO, f"{home.side.name} handshake")
        except Closed:
            raise Failure(f"{home.side.name}: `{program} machine` did not start")

    def _read(self):
        for line in self.child.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def _line(self, wait=90):
        try:
            line = self.lines.get(timeout=wait)
        except queue.Empty:
            self.child.kill()
            raise Failure(f"{self.home.side.name}: no answer after {wait} seconds")
        if line is None or not line.endswith(b"\n"):
            raise Closed(f"{self.home.side.name} closed the connection")
        return line[:-1].decode()

    def raw(self, op, **args):
        if self.gated:
            for flag, ops in GATES.items():
                if op in ops and self.flags.get(flag) is not True:
                    raise Refused(OLDER)
        try:
            self.child.stdin.write(json.dumps({"op": op, **args}).encode() + b"\n")
            self.child.stdin.flush()
        except BrokenPipeError:
            raise Closed(f"{self.home.side.name} closed the connection on {op}")
        try:
            line = self._line()
        except Closed:
            raise Closed(f"{self.home.side.name} closed the connection on {op}")
        check(PRIVATE not in line, f"{op} leaked private settings")
        reply = json.loads(line)
        check(isinstance(reply, dict) and len(reply) == 1 and ("Ok" in reply or "Err" in reply),
              f"{op}: malformed reply")
        if op == "scan" and "Ok" in reply:
            same(reply["Ok"]["home"], self.home.path, "the helper reads another home")
            self.flags = reply["Ok"]
        return reply

    def ask(self, op, **args):
        try:
            reply = self.raw(op, **args)
        except (Closed, Refused) as error:
            raise Failure(str(error))
        check("Ok" in reply, f"{self.home.side.name} {op}", reply.get("Err"))
        return reply["Ok"]

    def refuse(self, op, expect=None, **args):
        try:
            reply = self.raw(op, **args)
        except Closed as error:
            raise Failure(str(error))
        except Refused as error:
            reply = {"Err": str(error)}
        check("Err" in reply, f"{self.home.side.name} {op} should have been refused")
        if expect:
            check(expect in reply["Err"], f"{op} refusal", reply["Err"])
        return reply["Err"]

    def scan(self):
        return self.ask("scan")["scan"]

    def close(self):
        try:
            self.child.stdin.close()
        except BrokenPipeError:
            pass
        try:
            return self.child.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.child.kill()
            return self.child.wait()


def cell(scan, name, agent):
    for found in scan["skills"]:
        if found["name"] == name:
            for c in found["cells"]:
                if c["agent"] == agent:
                    return c["switch"]["state"]
    return None


def place(scan, agent, name):
    for server in scan["servers"]:
        for p in server["places"]:
            if p["agent"] == agent and p["name"] == name:
                return server, p
    raise Failure(f"no MCP server {name} in {agent}")


def server_action(scan, agent, name, enabled):
    server, p = place(scan, agent, name)
    check(p["editable"], f"{name} in {agent} is not editable")
    return {"agent": agent, "name": name, "path": p["path"], "enabled": enabled,
            "expected": server["identity_hash"]}


def entry(inventory, kind, name):
    for f in inventory["files"]:
        if f["file"] == {"kind": kind, "name": name}:
            return f
    return None


def selection(inventory, kind, name):
    f = entry(inventory, kind, name)
    check(f is not None, f"{name} is not in the inventory")
    check(f["digest"], f"{name} cannot be transferred", f.get("protected"))
    return {"file": f["file"], "digest": f["digest"]}


CODEX = f"""# kept comment
model = "{PRIVATE}"

[mcp_servers.docs]
url = "https://example.org/{PRIVATE}-docs"

[mcp_servers.notes]
url = "https://example.org/{PRIVATE}-notes"
"""
GROK = f"""# kept comment
[mcp_servers.wiki]
url = "https://example.org/{PRIVATE}-wiki"
"""


def seed(home, tag):
    home.put(".codex/config.toml", CODEX, "600")
    home.put(".grok/config.toml", GROK)
    home.put(".codex/skills/shared/SKILL.md", skill("shared", f"Written on {tag}."))
    home.put(".codex/skills/shared/notes.md", f"Notes from {tag}.\n")
    home.put(".codex/AGENTS.md", f"# Rules\n\nGuidance from {tag}: café, \"quotes\" and \\slashes.\n")
    home.put(f".codex/skills/only-{tag}/SKILL.md", skill(f"only-{tag}"))
    home.put(f".codex/skills/only-{tag}/ref/more.md", "Supporting text.\n")
    home.put(f".codex/skills/only-{tag}/run.sh", "#!/bin/sh\necho hello\n", "755")
    home.put(f".codex/skills/also-{tag}/SKILL.md", skill(f"also-{tag}"))


def undo(pipe, receipt, before):
    same(pipe.ask("undo", id=receipt["id"])["undone"], True, "undo")
    same(pipe.home.snapshot(), before, "undo did not restore the files byte for byte")


def transfer(log, source, target, tag):
    way = f"{source.home.side.name} -> {target.home.side.name}"
    src, dst = source.ask("inventory"), target.ask("inventory")
    before, src_before = target.home.snapshot(), source.home.snapshot()

    # Replace one existing instruction file, with a stale preview first.
    pick = selection(src, "instruction", ".codex/AGENTS.md")
    text = source.ask("share_file", **pick)
    same(text.encode(), source.home.get(".codex/AGENTS.md"), "shared text")
    target.refuse("preview_file", **pick, text=text + "tampered")
    plan = target.ask("preview_file", **pick, text=text)
    same(target.home.snapshot(), before, "a preview wrote files")
    original = target.home.get(".codex/AGENTS.md").decode()
    target.home.put(".codex/AGENTS.md", original + "Edited meanwhile.\n")
    target.refuse("receive_file", "changed since preview", **pick, text=text, stamp=plan["stamp"])
    same(target.home.get(".codex/AGENTS.md").decode(), original + "Edited meanwhile.\n",
         "a stale preview overwrote a newer edit")
    target.home.put(".codex/AGENTS.md", original)
    receipt = target.ask("receive_file", **pick, text=text, stamp=plan["stamp"])
    same(target.home.get(".codex/AGENTS.md"), source.home.get(".codex/AGENTS.md"), "copied file")
    undo(target, receipt, before)
    log.ok(f"{way}: replace an instruction file, refuse tampered and stale requests, undo")

    # Replace a whole skill folder.
    pick = selection(src, "skill", "shared")
    text = source.ask("share_file", **pick)
    plan = target.ask("preview_file", **pick, text=text)
    receipt = target.ask("receive_file", **pick, text=text, stamp=plan["stamp"])
    for name in ("SKILL.md", "notes.md"):
        rel = f".codex/skills/shared/{name}"
        same(target.home.get(rel), source.home.get(rel), rel)
    undo(target, receipt, before)
    log.ok(f"{way}: replace a skill folder and undo")

    # Add two missing skills in one batch.
    picks = [selection(src, "skill", f"{n}-{tag}") for n in ("only", "also")]
    source.refuse("share_files", files=[{**picks[0], "digest": "0" * 64}])
    files = source.ask("share_files", files=picks)
    plan = target.ask("preview_missing", files=files)
    same(len(plan["edits"]), 2, "edits in the batch")
    target.refuse("receive_missing", "changed since preview", files=files[:1], stamp=plan["stamp"])
    same(target.home.snapshot(), before, "a refused batch wrote files")
    receipt = target.ask("receive_missing", files=files, stamp=plan["stamp"])
    now = target.ask("inventory")
    for pick, edit in zip(picks, plan["edits"]):
        name = pick["file"]["name"]
        same(selection(now, "skill", name), pick, f"{name} after the copy")
        rel = target.home.rel(edit["path"])
        same(os.path.basename(rel), name, "destination folder")
        for part in ("SKILL.md", "ref/more.md", "run.sh") if name.startswith("only") else ("SKILL.md",):
            same(target.home.get(f"{rel}/{part}"), source.home.get(f".codex/skills/{name}/{part}"), part)
        if name.startswith("only"):
            check(any(line.startswith("x ") and line.endswith(f"{rel}/run.sh")
                      for line in target.home.snapshot().splitlines()), "executable bit was lost")
    target.refuse("receive_missing", files=files, stamp=plan["stamp"])
    undo(target, receipt, before)
    same(target.ask("inventory")["files"], dst["files"], "inventory after undo")
    same(source.home.snapshot(), src_before, "the source changed")
    log.ok(f"{way}: add two skills in one batch, refuse a replay, undo")


def exercise(log, remote, program, local):
    home = remote.home
    opened = remote.ask("scan")
    for flag in ("environments", "comparison", "installs", "batch_changes"):
        same(opened.get(flag), True, f"capability {flag}")
    scan = opened["scan"]
    same(scan["problems"], [], "scan problems")
    agents = {a["id"] for a in scan["agents"]}
    check({"codex", "grok"} <= agents, "agents in the scan", agents)
    same(cell(scan, "shared", "codex"), "on", "skill switch")
    same(place(scan, "codex", "docs")[0]["target"], "", "MCP address over SSH")
    log.ok(f"scan: {len(agents)} agents, {len(scan['skills'])} skills, settings stay private")

    inventory = remote.ask("inventory")
    check(not inventory["incomplete"], "incomplete inventory")
    check("Guidance" not in json.dumps(inventory), "the inventory holds file text")
    same(selection(inventory, "skill", "shared")["file"]["name"], "shared", "inventory")
    same(sorted(s["name"] for s in inventory["servers"]), ["docs", "notes", "wiki"], "servers")
    remote.refuse("share_file", file={"kind": "instruction", "name": ".codex/config.toml"}, digest="")
    log.ok(f"inventory: {len(inventory['files'])} files, {len(inventory['servers'])} servers")

    files = remote.ask("instructions", folder=None)
    doc = next(f for a in files["agents"] for f in a["files"] if f["path"].endswith(".codex/AGENTS.md"))
    same(remote.ask("instruction_text", folder=None, path=doc["path"], digest=doc["digest"]).encode(),
         home.get(".codex/AGENTS.md"), "instruction text")
    check(remote.ask("resources").get("memory"), "resources")
    remote.ask("repairs")
    remote.ask("health", places=[])
    remote.refuse("cloud_connection", "only on the machine itself")
    log.ok("instructions, resources, repairs and health answer; GitHub sync is refused over SSH")

    transfer(log, local, remote, "here")
    transfer(log, remote, local, "there")

    before = home.snapshot()
    # One MCP switch.
    action = server_action(remote.scan(), "codex", "docs", False)
    plan = remote.ask("preview_server", action=action)
    home.put(".codex/config.toml", CODEX + "# edited meanwhile\n", "600")
    remote.refuse("change_server", "changed since the preview", action=action, stamp=plan["stamp"])
    home.put(".codex/config.toml", CODEX, "600")
    receipt = remote.ask("change_server", action=action, stamp=plan["stamp"])
    remote.refuse("repairs", "read this machine again")
    same(place(remote.scan(), "codex", "docs")[1]["on"], False, "MCP switch")
    check(b"# kept comment" in home.get(".codex/config.toml"), "comment lost")
    undo(remote, receipt, before)
    log.ok("MCP switch: stale preview refused, applied, undone")

    scan = remote.scan()
    actions = [server_action(scan, "codex", "docs", False),
               server_action(scan, "codex", "notes", False),
               server_action(scan, "grok", "wiki", False)]
    plan = remote.ask("preview_servers", actions=actions)
    receipt = remote.ask("change_servers", actions=actions, stamp=plan["stamp"])
    scan = remote.scan()
    for a in actions:
        same(place(scan, a["agent"], a["name"])[1]["on"], False, a["name"])
    undo(remote, receipt, before)
    log.ok("MCP batch: three switches in two agents, one undo")

    # A setup, the way `setup_peer` does it: each request on its own connection.
    def peer(op, refuse=None, **args):
        pipe = Pipe(home, program, gated=True)
        try:
            pipe.scan()
            return pipe.refuse(op, refuse, **args) if refuse else pipe.ask(op, **args)
        finally:
            pipe.close()

    scan = remote.scan()
    document = {"item": {"kind": "skill", "name": "delivered"},
                "files": {"SKILL.md": skill("delivered")}, "programs": [], "upstream": None}
    setup = {"skills": [{"do": "switch", "skill": "shared", "agent": "codex", "on": False}],
             "servers": [server_action(scan, "codex", "docs", False),
                         server_action(scan, "grok", "wiki", False)],
             "copies": [{"document": document, "agent": "codex", "baseline": None}]}
    plan = peer("preview_environment", setup=setup)
    same(home.snapshot(), before, "a setup preview wrote files")
    home.put(".codex/config.toml", CODEX + "# edited meanwhile\n", "600")
    peer("apply_environment", "setup changed", setup=setup, stamp=plan["stamp"])
    home.put(".codex/config.toml", CODEX, "600")
    receipt = peer("apply_environment", setup=setup, stamp=plan["stamp"])
    scan = remote.scan()
    same(cell(scan, "shared", "codex"), "off", "skill in the setup")
    same(place(scan, "codex", "docs")[1]["on"], False, "docs in the setup")
    same(place(scan, "grok", "wiki")[1]["on"], False, "wiki in the setup")
    same(cell(scan, "delivered", "codex"), "on", "delivered skill")
    check(any(r["id"] == receipt["id"] for r in remote.ask("repairs")["history"]), "history")
    undo(remote, receipt, before)
    remote.refuse("undo", id=receipt["id"])
    log.ok("setup: skill, MCP and delivery in one change over separate connections, undone")

    # A shared profile with its files.
    local.scan()
    profile = local.ask("save_profile", profile={"id": "", "name": "Live", "about": "Fixture",
                                                 "skills": ["only-here", "shared"]},
                        expected=None, restore_id=None)
    text = local.ask("export_setup", ids=[profile["id"]], with_files=True, preview=False)["text"]
    remote.scan()
    plan = remote.ask("preview_import", text=text, take_skills=True)
    made = remote.ask("import_setup", text=text, take_skills=True, stamp=plan["stamp"])
    same([p["name"] for p in made["profiles"]], ["Live"], "imported profile")
    same(cell(remote.scan(), "only-here", "codex"), "on", "imported skill")
    turn = {"profile": made["profiles"][0], "agents": ["codex"], "turn": "off"}
    plan = remote.ask("preview_turn", **turn)
    receipt = remote.ask("turn_profile", **turn, stamp=plan["plan"]["stamp"])
    same(cell(remote.scan(), "shared", "codex"), "off", "profile switch")
    remote.ask("undo", id=receipt["id"])
    undo(remote, made["receipt"], before)
    remote.ask("remove_profile", id=made["profiles"][0]["id"], expected=None)
    log.ok("profile: exported here, imported and applied there, undone")

    # Undo survives a reconnect.
    remote.scan()
    receipt = remote.ask("change", action={"do": "switch", "skill": "shared", "agent": "codex",
                                           "on": False}, stamp=None)
    same(remote.close(), 0, "helper exit code")
    again = Pipe(home, program)
    try:
        same(cell(again.scan(), "shared", "codex"), "off", "change after reconnect")
        undo(again, receipt, before)
    finally:
        again.close()
    log.ok("a change and its undo survive a reconnect")

    broken = Pipe(home, program)
    try:
        broken.raw("no_such_request")
        raise Failure("an unknown request was answered")
    except Closed:
        log.ok("an unknown request ends the connection")
    finally:
        broken.close()


def probes(home, scan):
    """Every request shape the app may send to an older helper, none of them harmful."""
    server, p = place(scan, "codex", "docs")
    action = {"agent": "codex", "name": "docs", "path": p["path"], "enabled": False,
              "expected": server["identity_hash"]}
    key = {"kind": "skill", "name": "absent"}
    pick = {"file": key, "digest": "0"}
    incoming = {"source": pick, "text": "{}"}
    doc = {"item": key, "files": {"SKILL.md": skill("absent")}, "programs": [],
           "upstream": {"repo": "example/none", "path": "absent", "commit": "0" * 40}}
    where = {"item": key, "agent": "codex"}
    delivery = {"document": doc, "agent": "codex", "baseline": None}
    install = {"document": doc, "agents": ["codex"]}
    profile = {"id": "absent", "name": "Absent", "about": "", "skills": ["shared"]}
    turn = {"profile": profile, "agents": ["codex"], "turn": "only"}
    folder = f"{home.path}/.codex/skills/shared"
    setup = {"skills": [], "servers": [action], "copies": []}
    out = [("library_check", {"places": [where, {"item": {"kind": "instructions"}, "agent": "codex"}]}),
           ("health", {"places": [where]}),
           ("library_preview", {"delivery": delivery}),
           ("library_apply", {"delivery": delivery, "stamp": "x"}),
           ("preview_install", {"install": install}),
           ("install", {"install": install, "stamp": "x"}),
           ("audit", {}), ("inventory", {}), ("share_file", pick),
           ("share_files", {"files": [pick]}),
           ("preview_missing", {"files": [incoming]}),
           ("receive_missing", {"files": [incoming], "stamp": "x"}),
           ("preview_file", {**pick, "text": "{}"}),
           ("receive_file", {**pick, "text": "{}", "stamp": "x"}),
           ("usage", {}),
           ("instruction_text", {"folder": None, "path": folder, "digest": "x"}),
           ("preview_plugins", {}), ("disable_plugins", {"stamp": "x"}),
           ("instructions", {"folder": None}),
           ("compare", {"first": folder, "second": folder}),
           ("repairs", {}), ("apply", {"wanted": [{"id": "absent", "stamp": "x"}]}),
           ("undo", {"id": "absent"}),
           ("change", {"action": {"do": "switch", "skill": "absent", "agent": "codex", "on": False},
                       "stamp": None}),
           ("preview_server", {"action": action}),
           ("change_server", {"action": action, "stamp": "x"}),
           ("preview_copies", {"skills": ["absent"]}),
           ("sync_copies", {"skills": ["absent"], "stamp": "x"}),
           ("preview_environment", {"setup": setup}),
           ("apply_environment", {"setup": setup, "stamp": "x"}),
           ("preview_servers", {"actions": [action]}),
           ("change_servers", {"actions": [action], "stamp": "x"}),
           ("preview_zapier", {"agents": ["codex"]}),
           ("add_zapier", {"agents": ["codex"], "stamp": "x"}),
           ("ignored", {}), ("save_ignored", {"all": []}), ("profiles", {}),
           ("save_profile", {"profile": profile, "expected": profile, "restore_id": None}),
           ("remove_profile", {"id": "absent", "expected": profile}),
           ("preview_turn", turn), ("turn_profile", {**turn, "stamp": "x"}),
           ("export_setup", {"ids": ["absent"], "with_files": True, "preview": False}),
           ("preview_import", {"text": "{}", "take_skills": True}),
           ("import_setup", {"text": "{}", "take_skills": True, "stamp": "x"}),
           ("read_proposal", {}), ("stop_asking", {}),
           ("accept", {"problem": "p", "title": "t", "stamp": "x", "steps": [
               {"do": "replace", "path": folder, "find": "a", "replace": "b"},
               {"do": "switch", "skill": "absent", "agent": "codex", "on": False}]}),
           ("resources", {}), ("tokens", {"refresh": False})]
    for a in ({"do": "add", "skill": "shared", "agent": "grok", "from": folder, "way": "copy"},
              {"do": "delete", "skill": "shared", "path": folder},
              {"do": "sync", "skill": "shared", "from": folder}):
        out.append(("preview", {"action": a}))
    for service in ("zapier", "figma", "notion", "linear"):
        out.append(("preview_public", {"agent": "codex", "service": service}))
        out.append(("add_public", {"agent": "codex", "service": service, "stamp": "x"}))
    # The app offers this only where the scan names a service to test.
    for s in scan.get("servers", []):
        for spot in s["places"]:
            if spot.get("connection_test"):
                out.append(("connector_access", {"agent": spot["agent"], "name": "absent",
                                                 "service": spot["connection_test"]}))
    return out


def older(log, home, program, local):
    log.info(f"older helper: {home.side.text(home.command(program, '--version'))}")
    before = home.snapshot()
    pipe = Pipe(home, program, gated=True)
    try:
        scan = pipe.scan()
        flags = {flag: pipe.flags.get(flag) is True for flag in GATES}
        same(cell(scan, "shared", "codex"), "on", "older helper scan")
        log.ok("older helper: handshake and scan, capabilities "
               + ", ".join(f"{k}={'yes' if v else 'no'}" for k, v in flags.items()))

        sent, held, lost = 0, set(), []
        for op, args in probes(home, scan):
            try:
                pipe.raw(op, **args)
                sent += 1
            except Refused:
                held.add(op)
            except Closed:
                lost.append(op)
                pipe.close()
                pipe = Pipe(home, program, gated=True)
                pipe.scan()
            if op in ("apply", "undo", "change", "change_server", "sync_copies", "change_servers",
                      "apply_environment", "add_zapier", "add_public", "turn_profile",
                      "import_setup", "accept", "receive_file", "receive_missing",
                      "library_apply", "install", "disable_plugins"):
                pipe.scan()
        check(not lost, "the older helper ended the connection on requests the app sends",
              ", ".join(sorted(set(lost))))
        same(home.snapshot(), before, "probes changed files")
        log.ok(f"older helper: answered {sent} requests the app can send"
               + (f"; held back {', '.join(sorted(held))}" if held else ""))

        for flag, ops in GATES.items():
            if flags[flag]:
                continue
            op, args = next((o, a) for o, a in probes(home, scan) if o in ops)
            direct = Pipe(home, program)
            try:
                direct.scan()
                direct.raw(op, **args)
                log.info(f"{op} is known to this helper although it does not announce {flag}")
            except Closed:
                log.ok(f"older helper: {op} would end the connection, and the app holds it back")
            finally:
                direct.close()

        # Work across versions in both directions.
        if pipe.flags.get("comparison"):
            for source, target, tag in ((local, pipe, "here"), (pipe, local, "there")):
                pick = selection(source.ask("inventory"), "skill", f"only-{tag}")
                text = source.ask("share_file", **pick)
                was = target.home.snapshot()
                plan = target.ask("preview_file", **pick, text=text)
                receipt = target.ask("receive_file", **pick, text=text, stamp=plan["stamp"])
                same(selection(target.ask("inventory"), "skill", f"only-{tag}"), pick, "copy")
                undo(target, receipt, was)
            log.ok("older helper: files move between versions in both directions")
        scan = pipe.scan()
        action = server_action(scan, "codex", "docs", False)
        plan = pipe.ask("preview_server", action=action)
        receipt = pipe.ask("change_server", action=action, stamp=plan["stamp"])
        same(place(pipe.scan(), "codex", "docs")[1]["on"], False, "older MCP switch")
        undo(pipe, receipt, before)
        log.ok("older helper: MCP switch and undo")
        # Left for the newer helper, as after an update.
        pipe.ask("save_profile", profile={"id": "", "name": "Kept", "about": "",
                                          "skills": ["shared"]}, expected=None, restore_id=None)
        return pipe.ask("change", action={"do": "switch", "skill": "shared", "agent": "codex",
                                          "on": False}, stamp=None), before
    finally:
        pipe.close()


def gates_match():
    """Fails when the app's gates changed and this script did not."""
    core = os.path.join(ROOT, "crates/core/src/machine/mod.rs")
    app = os.path.join(ROOT, "apps/desktop/src-tauri/src/ssh.rs")
    if not (os.path.isfile(core) and os.path.isfile(app)):
        return
    with open(core) as f:
        core = f.read()
    with open(app) as f:
        app = f.read().split("#[cfg(test)]")[0]

    def ops(text):
        return {re.sub(r"(?<!^)(?=[A-Z])", "_", n).lower()
                for n in re.findall(r"(?:\bSelf|\bRequest)::([A-Z]\w*)", text)}

    def body(name):
        return core.split(f"fn {name}")[1].split("\n    }\n")[0]

    same(ops(body("is_batch")), GATES["batch_changes"], "GATES is out of date with is_batch")
    same(ops(body("is_recent")), GATES["installs"], "GATES is out of date with is_recent")
    same(ops(app) - {"scan"}, GATES["environments"], "GATES is out of date with ssh.rs")


INSTALLED = ('for p in "$HOME/.local/bin/nikothine" "$HOME/.cargo/bin/nikothine" '
             '"$(command -v nikothine || :)"; do '
             'if [ -n "$p" ] && [ -x "$p" ]; then echo "$p"; exit 0; fi; done; exit 3')


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("cli", metavar="mac-cli", help="nikothine for this machine")
    parser.add_argument("host", help="SSH alias, host or user@host")
    parser.add_argument("remote_cli", metavar="remote-cli-path",
                        help="local build for the host, or remote:/path of one on the host")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--old", dest="old", action="store_const", const="",
                       help="also test the older nikothine installed on the host")
    group.add_argument("--old-path", dest="old", metavar="PATH",
                       help="also test this older helper on the host")
    args = parser.parse_args()
    cli = cli_path(args.cli)
    if not re.fullmatch(r"([A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9_][A-Za-z0-9._:-]*", args.host):
        sys.exit("Enter an SSH alias, host or user@host.")
    on_host = args.remote_cli.startswith("remote:")
    if not on_host and not os.path.isfile(args.remote_cli):
        sys.exit(f"{args.remote_cli} is not on this machine. Name a local build for {args.host}, "
                 f"or write remote:{args.remote_cli} for a build that is already there.")
    build = args.remote_cli[7:] if on_host else cli_path(args.remote_cli)

    log = Log(f"ssh-{args.host}")
    control = temp_dir()
    here, there = Side("local"), Side(args.host, args.host, f"{control}/c")
    master = ["/usr/bin/ssh", *SSH, f"-oControlPath={control}/c"]
    pipes = []

    def body():
        gates_match()
        done = subprocess.run([*master, "-oControlMaster=yes", "-oControlPersist=600", "-fN",
                               "--", args.host], stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30)
        check(done.returncode == 0, f"SSH to {args.host}", done.stderr.decode().strip())
        system = there.text("uname -sm")
        old = None
        if args.old is not None:
            old = args.old or there.sh(INSTALLED, ok=False).stdout.decode().strip()
            check(old, f"no installed nikothine found on {args.host}")
        here.prepare()
        there.prepare()
        program = f"{there.top}/nikothine"
        if on_host:
            there.sh(f"cp {q(build)} {program} && chmod 755 {program}")
        else:
            with open(build, "rb") as f:
                data = f.read()
            there.sh(f"cat > {program} && chmod 755 {program}", data)
            digest = there.text(f"(sha256sum {program} 2>/dev/null || shasum -a 256 {program})"
                                " | cut -d' ' -f1")
            same(digest, hashlib.sha256(data).hexdigest(), "checksum of the copied build")
        mine, theirs = here.home("home"), there.home("home")
        log.info(f"local: {here.text(mine.command(cli, '--version'))}")
        log.info(f"{args.host} ({system}): {there.text(theirs.command(program, '--version'))}")
        seed(mine, "here")
        seed(theirs, "there")
        local = Pipe(mine, cli)
        pipes.append(local)
        local.scan()
        remote = Pipe(theirs, program)
        pipes.append(remote)
        log.ok(f"handshake {HELLO} over SSH")
        exercise(log, remote, program, local)
        if old:
            # Run in place with a temporary home. The installed file is only read.
            stamp = there.text(f"cksum < {q(old)}; ls -ln {q(old)}")
            spare = there.home("old-home")
            seed(spare, "there")
            # The same requests must be valid for the new helper, or the probes prove nothing.
            check_home = there.home("probe-home")
            seed(check_home, "there")
            pipe = Pipe(check_home, program)
            pipes.append(pipe)
            for op, request in probes(check_home, pipe.scan()):
                try:
                    pipe.raw(op, **request)
                except Closed as error:
                    raise Failure(f"probe is not a valid request: {error}")
            pipe.close()
            receipt, before = older(log, spare, old, local)
            pipe = Pipe(spare, program)
            pipes.append(pipe)
            same(cell(pipe.scan(), "shared", "codex"), "off", "change made by the older helper")
            same([p["name"] for p in pipe.ask("profiles")], ["Kept"], "profile of the older helper")
            undo(pipe, receipt, before)
            log.ok("the new helper reads the older one's profile and undoes its change")
            same(there.text(f"cksum < {q(old)}; ls -ln {q(old)}"), stamp, "the older helper changed")

    def cleanup():
        for pipe in pipes:
            pipe.close()
        try:
            there.remove()
            if there.top:
                log.info(f"removed {there.top} on {args.host}")
        finally:
            here.remove()
            subprocess.run([*master, "-O", "exit", "--", args.host], capture_output=True, timeout=10)
            remove_dir(control)

    return run(log, body, cleanup)


if __name__ == "__main__":
    sys.exit(main())
