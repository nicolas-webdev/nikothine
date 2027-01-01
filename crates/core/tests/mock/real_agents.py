#!/usr/bin/env python3
"""Proves the bridge with the real agents installed on this machine, in a throwaway home.

    python3 crates/core/tests/mock/real_agents.py target/debug/nikothine [http://127.0.0.1:4410]

Without an address a built-in mock gateway answers. A given address must be a dev gateway
started with GATEWAY_DEV_AUTOPAIR=1. Only commands that call no model are used.
Set NIKOTHINE_REAL_<AGENT>, such as NIKOTHINE_REAL_FX, to use another binary.
"""
import http.client, http.server, json, os, queue, shutil, signal, socket, subprocess, sys, tempfile, threading, time
from urllib.parse import urlparse

AGENTS = ["claude", "codex", "grok", "opencode", "agy", "fx"]
seen, tokens = [], {}
upstream = urlparse(sys.argv[2]) if len(sys.argv) > 2 else None


def mock(path, body, who):
    if path == "/api/pair/start":
        return 200, {"pairing_id": "p", "poll_secret": "s", "code": "AB-CD", "verify_url": origin + "/pair", "expires_in": 60, "interval": 1}
    if path == "/api/pair/poll":
        return 200, {"status": "approved", "machine_id": "m", "machine_token": "mt", "agents": {a: "t-" + a for a in AGENTS}}
    if path == "/api/machine":
        return 200, {"machine": {"id": "m", "name": "proof"}, "dashboard_url": origin + "/", "pending_approvals": 0, "connectors": [],
                     "agents": [{"agent": a, "profile": "Dev", "enabled": True, "tools": 1} for a in AGENTS]}
    if path == "/api/machine/revoke":
        return 200, {"revoked": True}
    if path != "/mcp":
        return 404, {"error": "not_found", "message": "Not found."}
    if not who:
        return 401, {"error": "unauthorized", "message": "No."}
    if "id" not in body:
        return 202, None
    method, params = body.get("method"), body.get("params") or {}
    tool = {"name": "proof_echo", "description": "Echo", "inputSchema": {"type": "object", "properties": {}}}
    result = {
        "initialize": {"protocolVersion": params.get("protocolVersion"), "capabilities": {"tools": {}}, "serverInfo": {"name": "nikothine", "version": "0"}},
        "tools/list": {"tools": [tool]}, "ping": {},
    }.get(method)
    reply = {"jsonrpc": "2.0", "id": body["id"]}
    reply.update({"result": result} if result is not None else {"error": {"code": -32601, "message": "Method not found"}})
    return 200, reply


class Front(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def handle_any(self):
        raw = self.rfile.read(int(self.headers.get("content-length", 0)))
        body = json.loads(raw) if raw else {}
        who = tokens.get(self.headers.get("authorization", "")[7:])
        if upstream:
            c = http.client.HTTPConnection(upstream.hostname, upstream.port, timeout=60)
            headers = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "connection")}
            c.request(self.command, self.path, raw or None, headers)
            r = c.getresponse()
            status, data = r.status, r.read()
            if self.path.startswith("/api/"):
                data = data.replace(upstream.geturl().rstrip("/").encode(), origin.encode())
        else:
            status, out = mock(self.path, body, who)
            data = b"" if out is None else json.dumps(out).encode()
        out = json.loads(data) if data else {}
        if self.path == "/api/pair/poll":
            tokens.update({t: a for a, t in out.get("agents", {}).items()})
        if self.path == "/mcp":
            result = out.get("result") or {}
            seen.append({"as": who, "method": body.get("method"), "ok": status < 300 and "error" not in out,
                         "tools": len(result.get("tools", [])) if isinstance(result, dict) else 0})
        self.send_response(status)
        if data:
            self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = handle_any


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Front)
origin = f"http://127.0.0.1:{server.server_port}"
threading.Thread(target=server.serve_forever, daemon=True).start()

root = os.path.realpath(tempfile.mkdtemp(prefix="nikothine-proof-"))
home, work, bins, tmp = (os.path.join(root, d) for d in ("home", "work", "bin", "tmp"))
for d in (home, work, bins, tmp):
    os.mkdir(d)
shutil.copy(sys.argv[1], os.path.join(bins, "nikothine"))
env = {"HOME": home, "TMPDIR": tmp, "TERM": "dumb", "LANG": "en_US.UTF-8", "USER": "proof",
       "PATH": f"{bins}:/usr/bin:/bin:/usr/sbin:/sbin", "DISABLE_AUTOUPDATER": "1", "OPENCODE_DISABLE_AUTOUPDATE": "1"}


def run(*cmd, limit=60):
    try:
        p = subprocess.run(cmd, cwd=work, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=limit)
        return p.returncode, (p.stdout + p.stderr).strip()
    except subprocess.TimeoutExpired:
        return 124, "timed out"


def rpc(cmd, *messages):
    p = subprocess.Popen(cmd, cwd=work, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True)
    lines, last = queue.Queue(), {}
    threading.Thread(target=lambda: [lines.put(l) for l in p.stdout], daemon=True).start()
    try:
        for m in messages:
            p.stdin.write(json.dumps(m) + "\n")
            p.stdin.flush()
            end = time.time() + 30
            while "id" in m and time.time() < end:
                try:
                    got = json.loads(lines.get(timeout=1))
                except (queue.Empty, ValueError):
                    continue
                if got.get("id") == m["id"]:
                    last = got
                    break
        end = time.time() + 10
        while time.time() < end and not listed():
            time.sleep(0.2)
        return 0, json.dumps(last)
    finally:
        os.killpg(p.pid, signal.SIGKILL)


def listed():
    return [s for s in seen if s["method"] == "tools/list" and s["ok"]]


def claude():
    path = os.path.join(home, ".claude.json")
    config = json.load(open(path))
    config.setdefault("projects", {})[work] = {"hasTrustDialogAccepted": True}
    json.dump(config, open(path, "w"))
    code, out = run("claude", "mcp", "list")
    return code or ("Connected" not in out), out


def codex():
    code, out = rpc(["codex", "app-server"], {"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "proof", "version": "1"}}},
                    {"method": "initialized"}, {"id": 2, "method": "mcpServerStatus/list", "params": {}})
    data = json.loads(out).get("result", {}).get("data", [])
    return not any(d.get("tools") for d in data), out


def opencode():
    run("opencode", "service", "set", "port", str(free_port()))
    run("opencode", "service", "start")
    try:
        for _ in range(10):
            code, out = run("opencode", "mcp", "list")
            if "connected" in out:
                return code, out
            time.sleep(1)
        return 1, out
    finally:
        run("opencode", "service", "stop")


def agy():
    code, out = run("agy", "mcp", "list")
    if code or "nikothine" not in out:
        return 1, out
    rpc(["agy", "acp", "--disable-telemetry"],
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": 1, "clientCapabilities": {}}},
        {"jsonrpc": "2.0", "id": 2, "method": "session/new", "params": {"cwd": work, "mcpServers": []}})
    return 0, out


CHECKS = {
    "claude": ("claude mcp list", claude),
    "codex": ("codex app-server mcpServerStatus/list", codex),
    "grok": ("grok mcp doctor", lambda: run("grok", "mcp", "doctor")),
    "opencode": ("opencode mcp list", opencode),
    "agy": ("agy mcp list + agy acp session/new", agy),
    "fx": ("fx mcp show nikothine", lambda: run("fx", "mcp", "show", "nikothine")),
}

failed = 0
try:
    found = []
    for a in AGENTS:
        # NIKOTHINE_REAL_<AGENT> names a binary to use instead of the one on PATH.
        path = os.environ.get("NIKOTHINE_REAL_" + a.upper()) or shutil.which(a)
        if path:
            os.symlink(os.path.realpath(path), os.path.join(bins, a))
            found.append(a)
        else:
            print(f"SKIPPED {a}: not installed")
    for cmd in (["connect", origin, "--no-open", "--name", "proof"], ["install", *found, "--apply"]):
        code, out = run("nikothine", "gateway", *cmd)
        if code:
            sys.exit(out)
    for a in found:
        version = run(a, "--version")[1].splitlines()[0]
        name, check = CHECKS[a]
        seen.clear()
        bad, out = check()
        tools = listed()
        good = not bad and tools and tools[0]["tools"] > 0 and all(s["as"] == a for s in seen)
        failed += not good
        calls = ", ".join(f"{s['method']}{'' if s['ok'] else ' (refused)'}" for s in seen)
        print(f"{'PROVEN' if good else 'FAILED'} {a} [{version}] via `{name}`: {tools[0]['tools'] if tools else 0} tools; {calls}")
        if not good:
            print(out[:1500])
    for cmd in (["disconnect"], ["uninstall", "--apply"]):
        code, out = run("nikothine", "gateway", *cmd)
        print(out)
        failed += bool(code)
finally:
    shutil.rmtree(root, ignore_errors=True)
sys.exit(1 if failed else 0)
