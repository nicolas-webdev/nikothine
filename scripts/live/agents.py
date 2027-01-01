#!/usr/bin/env python3
"""Live acceptance test: real Codex and Grok pick up changes made by nikothine.

  scripts/live/agents.py [cli]

Both agents run in a fresh temporary home without credentials. Each change is
checked with `nikothine verify` and with the agent's own list of skills.
"""
import sys

sys.dont_write_bytecode = True

import argparse
import json
import os
import queue
import re
import shutil
import subprocess
import threading

from common import (Failure, Log, check, clean_env, cli_path, default_cli, hide_agents, read,
                    remove_dir, run, same, skill, temp_dir, write)

AGENTS = ("codex", "grok")
SKILLS = ("live-alpha", "live-beta", "live-gamma")
CONFIGS = {"codex": ".codex/config.toml", "grok": ".grok/config.toml"}


class World:
    def __init__(self, cli, top, log):
        self.cli, self.log = cli, log
        self.home, self.bins, tmp = f"{top}/home", f"{top}/bin", f"{top}/tmp"
        for folder in (self.home, self.bins, tmp):
            os.mkdir(folder)
        self.env = clean_env(self.home, self.bins, tmp)

    def call(self, *argv, ok=True):
        try:
            done = subprocess.run(argv, env=self.env, cwd=self.home, stdin=subprocess.DEVNULL,
                                  capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired:
            raise Failure(f"`{' '.join(argv)}` did not finish")
        if ok and done.returncode != 0:
            raise Failure(f"`{' '.join(argv[1:])}` exited {done.returncode}: "
                          f"{(done.stderr or done.stdout).strip()[:500]}")
        return done

    def nk(self, *args):
        return self.call(self.cli, *args).stdout

    def change(self, *args):
        out = self.nk(*args)
        found = re.search(r"nikothine undo (\S+?)`", out)
        check(found, f"`{' '.join(args)}` made no change", out)
        return found.group(1)

    def configs(self):
        paths = {a: f"{self.home}/{p}" for a, p in CONFIGS.items()}
        return {a: read(p) if os.path.exists(p) else None for a, p in paths.items()}

    def codex_listing(self):
        """`skills/list` of the Codex app server, which `nikothine verify` does not use."""
        child = subprocess.Popen([f"{self.bins}/codex", "app-server"], env=self.env, cwd=self.home,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                 stderr=subprocess.DEVNULL, text=True)
        lines = queue.Queue()

        def pump():
            for line in child.stdout:
                lines.put(line)
            lines.put(None)

        threading.Thread(target=pump, daemon=True).start()

        def send(message):
            child.stdin.write(json.dumps(message) + "\n")
            child.stdin.flush()

        def ask(number, method, params):
            send({"id": number, "method": method, "params": params})
            while True:
                try:
                    line = lines.get(timeout=60)
                except queue.Empty:
                    raise Failure(f"Codex did not answer {method}")
                check(line is not None, f"Codex stopped before answering {method}")
                reply = json.loads(line)
                if reply.get("id") == number:
                    check("result" in reply, f"Codex {method}", reply.get("error"))
                    return reply["result"]

        try:
            hello = ask(1, "initialize", {"clientInfo": {"name": "nikothine-live", "version": "1"}})
            same(os.path.realpath(hello["codexHome"]), f"{self.home}/.codex", "Codex home")
            send({"method": "initialized"})
            data = ask(2, "skills/list", {"cwds": [self.home], "forceReload": True})["data"]
            return {s["name"]: s["enabled"] for d in data for s in d["skills"]}
        finally:
            child.kill()
            child.wait()

    def grok_listing(self):
        report = json.loads(self.call(f"{self.bins}/grok", "inspect", "--json").stdout)
        for s in report["skills"]:
            if s["name"] in SKILLS:
                check(s["source"]["path"].startswith(self.home + "/"), "Grok reads another home")
        return {s["name"]: s.get("disabled") is not True for s in report["skills"]}

    def verified(self):
        done = self.call(self.cli, "verify", "--json", ok=False)
        checks = dict(json.loads(done.stdout))
        counts = {}
        for agent in AGENTS:
            result = checks.get(agent, {})
            same(result.get("result"), "compared", f"verify {agent} ({result.get('error', '')})")
            same(result["skills"]["unexplained"], [], f"verify {agent} skills")
            if result.get("instructions"):
                same(result["instructions"]["unexplained"], [], f"verify {agent} instructions")
            counts[agent] = result["skills"]["matched"]
        others = [a for a in checks if a not in AGENTS]
        if not others:
            same(done.returncode, 0, "verify exit code")
        return counts

    def expect(self, what, off=(), only=False):
        """`off` holds (agent, skill) pairs that must be off. Everything else is on.
        With `only`, the skills bundled with an agent go off too."""
        scan = json.loads(self.nk("scan", "--json"))
        ours = {(c["agent"], s["name"]): c["switch"]["state"]
                for s in scan["skills"] for c in s["cells"]}
        counts = self.verified()
        listings = {"codex": self.codex_listing(), "grok": self.grok_listing()}
        for agent in AGENTS:
            for name in SKILLS:
                on = (agent, name) not in off
                same(ours.get((agent, name)), "on" if on else "off", f"{what}: scan {agent} {name}")
                same(listings[agent].get(name), on, f"{what}: {agent}'s own list for {name}")
            fewer = sum(1 for a, _ in off if a == agent)
            if only:
                bundled = [n for n, on in listings[agent].items() if on and n not in SKILLS]
                same(bundled, [], f"{what}: other skills still on in {agent}")
                same(counts[agent], len(SKILLS) - fewer, f"{what}: verify {agent} matched")
            elif hasattr(self, "base"):
                same(counts[agent], self.base[agent] - fewer, f"{what}: verify {agent} matched")
        self.base = getattr(self, "base", counts)
        self.log.ok(f"{what}: verify matched codex {counts['codex']}, grok {counts['grok']}; "
                    "both agents' own lists agree")


def find(agent):
    extra = [os.path.expanduser(p) for p in ("~/.local/bin", f"~/.{agent}/bin")]
    extra += ["/opt/homebrew/bin", "/usr/local/bin"]
    path = os.pathsep.join([os.environ.get("PATH", ""), *extra])
    return shutil.which(agent, path=path)


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("cli", nargs="?", default=default_cli(),
                        help="path to the nikothine command to test (default: %(default)s)")
    cli = cli_path(parser.parse_args().cli)
    log = Log("agents")
    top = temp_dir()

    def body():
        w = World(cli, top, log)
        for agent in AGENTS:
            found = find(agent)
            check(found, f"{agent} is not installed")
            real = os.path.realpath(found)
            with open(real, "rb") as f:
                script = f.read(2) == b"#!"
            if script:
                # A launcher script may need its interpreter and its own location.
                write(f"{w.bins}/{agent}", "#!/bin/sh\n"
                      f"PATH=\"$PATH:{os.path.dirname(found)}:{os.path.dirname(shutil.which('node') or '/usr/bin/node')}\"\n"
                      f"exec '{real}' \"$@\"\n", 0o755)
            else:
                os.symlink(real, f"{w.bins}/{agent}")
        hide_agents(w.bins, keep=AGENTS)
        log.info(w.nk("--version").strip())
        for agent in AGENTS:
            log.info(w.call(f"{w.bins}/{agent}", "--version").stdout.strip())
            os.makedirs(f"{w.home}/.{agent}", exist_ok=True)
        for name in SKILLS:
            write(f"{w.home}/.agents/skills/{name}/SKILL.md", skill(name))
        write(f"{w.home}/{CONFIGS['codex']}", "# live acceptance fixture\n")
        write(f"{w.home}/{CONFIGS['grok']}", "# live acceptance fixture\n")

        # The first run lets the agents unpack their bundled skills.
        w.codex_listing()
        w.grok_listing()
        w.expect("before any change")
        before = w.configs()

        def undone(what, *ids):
            for one in reversed(ids):
                w.nk("undo", one)
            same(w.configs(), before, f"{what}: undo did not restore the settings")
            w.expect(f"{what}, undone")

        ids = [w.change("off", "live-alpha", agent) for agent in AGENTS]
        w.expect("skill off in both", {(a, "live-alpha") for a in AGENTS})
        undone("skill off", *ids)

        one = w.change("off", "live-beta", "codex")
        w.expect("skill off in Codex only", {("codex", "live-beta")})
        back = w.change("on", "live-beta", "codex")
        w.expect("skill on again in Codex")
        undone("off and on", one, back)

        w.nk("profile", "save", "Live", "live-alpha", "live-gamma")
        w.nk("profile", "off", "Live", *AGENTS)
        same(w.configs(), before, "a profile preview wrote settings")
        one = w.change("profile", "off", "Live", *AGENTS, "--apply")
        w.expect("profile off", {(a, s) for a in AGENTS for s in ("live-alpha", "live-gamma")})
        undone("profile off", one)

        one = w.change("profile", "only", "Live", *AGENTS, "--apply")
        w.expect("only the profile", {(a, "live-beta") for a in AGENTS}, only=True)
        undone("only the profile", one)

    return run(log, body, lambda: remove_dir(top))


if __name__ == "__main__":
    sys.exit(main())
