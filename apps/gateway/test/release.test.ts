import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { CATALOG } from "../src/catalog";
import { devPort, loadConfig } from "../src/config";
import { Keys, sha256 } from "../src/crypto";
import { MOCK_TOOLS, MOCK_URL } from "../src/mock";
import { brokenLimit, globMatch, suggestRead } from "../src/policy";
import { network } from "../src/records";
import { MemoryStore } from "../src/store";
import { connectCommands } from "../src/ui/commands";
import { VERSION, canonical } from "../src/util";
import { KEY, ORIGIN, PASSWORD, SECRET, setup } from "./helpers";

type T = Awaited<ReturnType<typeof setup>>;
const MCP = "https://mcp.gw.example.com";
const OLD = "https://gw-old.vercel.app";
const env = { GATEWAY_ADMIN_PASSWORD: PASSWORD, GATEWAY_SECRET: SECRET, BLOB_STORE_ID: "s", VERCEL_URL: "gw.example.com" };
const at = (t: T, origin: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  t.handle(new Request(origin + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
const pairBody = { machine: "m", platform: "linux" };

describe("domains", () => {
  it("reads config", () => {
    expect(loadConfig(env).mcpOrigin).toBeUndefined();
    expect(loadConfig({ ...env, GATEWAY_ORIGIN: ORIGIN }).mcpOrigin).toBeUndefined();
    expect(loadConfig({ ...env, GATEWAY_ORIGIN: ORIGIN, GATEWAY_MCP_ORIGIN: `${MCP}/` }).mcpOrigin).toBe(MCP);
    expect(() => loadConfig({ ...env, GATEWAY_MCP_ORIGIN: MCP })).toThrow(/GATEWAY_ORIGIN/);
    expect(() => loadConfig({ ...env, GATEWAY_ORIGIN: ORIGIN, GATEWAY_MCP_ORIGIN: "http://x.example" })).toThrow();
    expect(loadConfig({ ...env, GATEWAY_VERCEL_PROJECT: "gw", GATEWAY_VERCEL_TEAM: "acme" }).vercel).toEqual({ project: "gw", team: "acme" });
    expect(() => loadConfig({ ...env, GATEWAY_VERCEL_TEAM: "a; rm -rf" })).toThrow();
    expect(devPort({})).toBe(4410);
    expect(devPort({ GATEWAY_DEV_PORT: "5000", PORT: "6000" })).toBe(5000);
    expect(devPort({ PORT: "6000" })).toBe(6000);
    expect(() => devPort({ GATEWAY_DEV_PORT: "99999" })).toThrow();
  });

  it("splits dashboard and MCP hosts", async () => {
    const t = await setup({}, { mcpOrigin: MCP });
    const r = await at(t, MCP, "GET", "/");
    expect([r.status, r.headers.get("location")]).toEqual([302, `${ORIGIN}/`]);
    expect((await at(t, MCP, "GET", "/pair?code=A")).headers.get("location")).toBe(`${ORIGIN}/pair?code=A`);
    expect((await at(t, MCP, "GET", "/oauth/authorize?a=1")).headers.get("location")).toBe(`${ORIGIN}/oauth/authorize?a=1`);
    const m = await t.pair();
    for (const host of [MCP, OLD, ORIGIN]) {
      const p = await (await at(t, host, "POST", "/api/pair/start", pairBody)).json();
      expect(p).toMatchObject({ dashboard_origin: ORIGIN, verify_url: `${ORIGIN}/pair?code=${p.code}` });
      const auth = { authorization: `Bearer ${m.machine_token}` };
      expect(await (await at(t, host, "GET", "/api/machine", undefined, auth)).json()).toMatchObject({ dashboard_url: `${ORIGIN}/`, approvals_url: `${ORIGIN}/approvals` });
      expect((await (await at(t, host, "POST", "/api/machine/agents", { agent: "fx" }, auth)).json()).approvals_url).toBe(`${ORIGIN}/approvals`);
      expect((await at(t, host, "POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "ping" }, { authorization: `Bearer ${m.agents.claude}` })).status).toBe(200);
      const login = (o: string) => at(t, host, "POST", "/api/admin/login", { password: PASSWORD }, { origin: o, "content-type": "application/json" });
      expect((await login(host)).status).toBe(200);
      expect((await login(host === ORIGIN ? MCP : ORIGIN)).status).toBe(403);
    }
    expect((await at(t, OLD, "GET", "/")).status).toBe(200);
    await t.addConnector("drive", { kind: "vercel-connect", connector: "a/b" });
    await at(t, OLD, "POST", "/api/admin/connectors/drive/authorize", {}, { ...t.adminHeaders, origin: OLD });
    expect(t.connect.authorizations[0]!.cb.startsWith(`${ORIGIN}/connectors?`)).toBe(true);
    expect((await t.admin("GET", "state")).origin).toBe(MCP);
  });

  it("keeps 0.1 clients on the host they called", async () => {
    const t = await setup({}, { mcpOrigin: MCP });
    const p = await (await at(t, OLD, "POST", "/api/pair/start", pairBody, { "user-agent": "nikothine/0.1.0" })).json();
    expect(p.verify_url).toBe(`${OLD}/pair?code=${p.code}`);
  });

  it("is unchanged without split origins", async () => {
    const t = await setup();
    expect((await at(t, OLD, "GET", "/")).status).toBe(200);
    const p = await (await at(t, OLD, "POST", "/api/pair/start", pairBody)).json();
    expect(p).toMatchObject({ dashboard_origin: OLD, verify_url: `${OLD}/pair?code=${p.code}` });
  });
});

describe("adding agents later", () => {
  async function world() {
    const t = await setup();
    const m = await t.pair({ claude: "development" });
    const ask = async (agent = "fx") => (await t.call("POST", "/api/machine/agents", { agent }, m.machine_token)).body;
    const claim = async (agent = "fx") => (await t.call("POST", "/api/machine/agents/claim", { agent }, m.machine_token)).body;
    const info = async () => (await t.call("GET", "/api/machine", undefined, m.machine_token)).body;
    const decide = async (verb: string, profile: string | null = "design") => {
      const [r] = (await t.admin("GET", "state")).requests;
      return t.admin("POST", `machines/${m.machine_id}/agents/${r.agent}/${verb}`, { request: r.id, profile });
    };
    return { t, m, ask, claim, info, decide };
  }

  it("adds and restores with approval, delivering once", async () => {
    const { t, m, ask, claim, info, decide } = await world();
    expect(await claim()).toEqual({ status: "none" });
    expect(await ask()).toEqual({ status: "pending", approvals_url: `${ORIGIN}/approvals` });
    await ask();
    expect((await info()).pending_agents).toEqual(["fx"]);
    expect(await claim()).toEqual({ status: "pending" });
    await expect(t.admin("POST", `machines/${m.machine_id}/agents/fx/approve`, { request: "other" })).rejects.toMatchObject({ status: 404 });
    await decide("approve");
    expect(await info()).toMatchObject({ pending_agents: [], claimable_agents: ["fx"] });
    const both = await Promise.all([claim(), claim()]);
    const ok = both.filter((x) => x.status === "approved");
    expect(ok).toHaveLength(1);
    expect(await claim()).toEqual({ status: "none" });
    expect((await info()).agents).toContainEqual({ agent: "fx", profile: "Design", enabled: true, tools: 0 });
    await t.admin("POST", `machines/${m.machine_id}/agents/fx/revoke`);
    await ask();
    expect((await t.admin("GET", "state")).requests[0]).toMatchObject({ previous: "revoked", previousProfile: "design" });
    await decide("approve");
    const again = await claim();
    expect((await t.rpc(again.token, "ping")).status).toBe(200);
    expect((await t.rpc(ok[0].token, "ping")).status).toBe(401);
  });

  it("handles denial, expiry and bad callers", async () => {
    const { t, m, ask, claim, decide } = await world();
    await ask();
    await decide("deny");
    expect(await claim()).toEqual({ status: "denied" });
    await ask();
    t.clock.t += 3601_000;
    expect(await claim()).toEqual({ status: "none" });
    expect((await ask("nope")).error).toBe("invalid_request");
    expect((await t.call("POST", "/api/machine/agents", { agent: "fx" }, m.agents.claude)).status).toBe(401);
    await t.admin("POST", `machines/${m.machine_id}/revoke`);
    expect((await claim()).error).toBe("revoked");
  });
});

describe("resource limits", () => {
  it("matches values and globs", () => {
    expect(globMatch("acme/*", "acme/web")).toBe(true);
    expect(globMatch("a?c*e", "abcde")).toBe(true);
    expect(globMatch("a*b", "acbd")).toBe(false);
    expect(globMatch("\\*", "x")).toBe(false);
    const schema = { type: "object", properties: { r: {}, f: { type: "object", properties: { team: {} } } } };
    const ok = (allowed: string[], v: unknown) => !brokenLimit({ r: allowed }, { r: v }, schema);
    expect(ok(["acme/*"], "acme/web")).toBe(true);
    expect(ok(["acme/*"], "acme/../other")).toBe(false);
    expect(ok(["acme/*"], "acme/%2e%2e/other")).toBe(false);
    expect(ok(["7"], 7)).toBe(true);
    expect(ok(["a", "b"], ["a", "b"])).toBe(true);
    for (const v of [["a", "c"], [], { a: 1 }, null, undefined, "A"]) expect(ok(["a"], v)).toBe(false);
    expect(brokenLimit({ r: ["a"] }, { r: "a", R: "b" }, schema)).toBeTruthy();
    expect(brokenLimit({ "f.team": ["a"] }, { f: { team: "a" } }, schema)).toBeNull();
    expect(brokenLimit({ constructor: ["*"] }, {}, schema)).toBeTruthy();
  });

  it.each(["discovery", "direct"])("enforces on every call (%s)", async (mode) => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "write", tools: { write_file: "allow" }, limits: { name: ["hello.*", "ok"] } } }, { mode });
    const m = await t.pair();
    const run = (tool: string, args: object) => (mode === "direct" ? t.tool(m.agents.claude, `drive__${tool}`, args) : t.invoke(m.agents.claude, tool, args));
    expect((await run("read_file", { name: "hello.txt" })).isError).toBe(false);
    expect((await run("read_file", { name: "secret" })).text).toContain("Blocked");
    expect((await run("write_file", { name: "secret", content: "" })).text).toContain("Blocked");
    expect((await run("read_file", {})).text).toContain('"name" is required');
    const hidden = await run("list_files", { name: "ok" });
    expect(hidden.isError || !!hidden.error).toBe(true);
    expect((await run("delete_file", { name: "secret" })).text).toContain("Blocked");
    expect((await t.admin("GET", "state")).approvals).toEqual([]);
    expect(t.calls()).toHaveLength(1);
    expect((await t.admin("GET", "activity")).items[0].outcome).toBe("denied");
    await t.admin("PATCH", `machines/${m.machine_id}/agents/claude`, { overrides: { drive: { limits: { name: ["secret"] } } } });
    expect((await run("read_file", { name: "secret" })).text).toBe("No such file.");
    expect((await run("read_file", { name: "ok" })).text).toContain("Blocked");
  });

  it("re-checks after an approval and validates input", async () => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "write" } });
    const tok = (await t.pair()).agents.claude;
    await t.invoke(tok, "delete_file", { name: "a" });
    await t.admin("POST", `approvals/${(await t.admin("GET", "state")).approvals[0].id}/approve`);
    const gate = t.gateway.approvals.gate.bind(t.gateway.approvals);
    vi.spyOn(t.gateway.approvals, "gate").mockImplementationOnce(async (r) => {
      const out = await gate(r);
      await t.grant({ drive: { access: "write", limits: { name: ["b"] } } });
      return out;
    });
    expect((await t.invoke(tok, "delete_file", { name: "a" })).text).toContain("Blocked");
    expect(JSON.parse((await t.tool(tok, "get_tool", { connector: "drive", tool: "read_file" })).text).allowed_arguments).toEqual({ name: ["b"] });
    for (const limits of [{ name: [] }, { name: "a" }, { "": ["a"] }, []]) await expect(t.grant({ drive: { limits } })).rejects.toMatchObject({ status: 400 });
  });
});

describe("setup help", () => {
  it("grants while adding", async () => {
    const t = await setup();
    const body = { name: "drive", url: MOCK_URL, auth: { kind: "bearer", token: KEY } };
    await expect(t.admin("POST", "connectors", { ...body, grants: { nope: "read" } })).rejects.toMatchObject({ status: 404 });
    await t.admin("POST", "connectors", { ...body, grants: { development: "read", design: "none" } });
    const s = await t.admin("GET", "state");
    expect(s.connectors).toHaveLength(1);
    expect(s.profiles[0].grants).toEqual({ drive: { access: "read" } });
    expect(s.profiles[1].grants).toEqual({});
  });

  it("only suggests read classification", async () => {
    const sug = (name: string, annotations?: object) => suggestRead({ name, inputSchema: {}, annotations });
    for (const n of ["get_issue", "listRepos", "notion-search", "fetch"]) expect(sug(n)).toBe(true);
    for (const n of ["get_or_create_user", "create_issue", "find_and_delete", "run_query", "checkout"]) expect(sug(n)).toBe(false);
    expect(sug("get_x", { readOnlyHint: false })).toBe(false);
    const t = await setup({ tools: [{ name: "get_thing", inputSchema: { type: "object", properties: { id: {} } } }] });
    expect((await t.addConnector()).suggested).toBe(1);
    expect((await t.admin("GET", "connectors/drive/tools")).tools[0]).toMatchObject({ class: "write", suggested: true, args: ["id"] });
    await t.admin("PATCH", "connectors/drive", { classes: { get_thing: "read" } });
    expect((await t.admin("GET", "connectors/drive/tools")).tools[0]).toMatchObject({ class: "read", suggested: false });
  });

  it("writes exact commands", () => {
    const e = (id: string) => CATALOG.find((x) => x.id === id)!;
    expect(connectCommands(e("gmail"), { project: "gw", team: "acme" })).toBe(
      "vercel connect create google-gmail --connection-method google-child --name gmail --scope acme\nvercel connect attach google-gmail/gmail -e production --project gw --scope acme");
    expect(connectCommands(e("github-api"), { project: null, team: null }, "scl_1")).toBe("vercel connect create github --name github-api\nvercel connect attach scl_1 -e production");
  });
});

describe("hardening", () => {
  async function signing() {
    const t = await setup();
    t.connect.token = KEY;
    await t.addConnector("drive", { kind: "vercel-connect", connector: "a/b" });
    await t.grant({ drive: { access: "write" } });
    const tok = (await t.pair()).agents.claude;
    const run = () => t.invoke(tok, "delete_file", { name: "a" });
    await t.admin("POST", "connectors/drive/authorize");
    const signin = new URL(t.connect.authorizations[0]!.cb).searchParams.get("signin")!;
    return { t, tok, run, signin };
  }

  it("holds gated calls during re-sign-in and starts fresh after", async () => {
    const { t, tok, run, signin } = await signing();
    expect((await run()).text).toContain("signing in");
    expect((await t.invoke(tok, "list_files")).isError).toBe(false);
    const during = (await t.gateway.control.read()).connectors[0]!.gen;
    expect((await t.admin("POST", "connectors/drive/refresh", { signin: "stale" })).signingIn).toBe(true);
    expect((await t.admin("POST", "connectors/drive/refresh", { signin })).signingIn).toBe(false);
    expect((await t.gateway.control.read()).connectors[0]!.gen).not.toBe(during);
    expect((await run()).text).toContain("Approval required");
  });

  it("invalidates an approval filed during the sign-in", async () => {
    const { t, tok, run } = await signing();
    const c = (await t.gateway.control.read()).connectors[0]!;
    const req = { machineId: "m", machine: "m", agent: "claude" as const, connector: "drive", connectorName: "d", connectorUid: c.uid, connectorGen: `${c.uid}.${c.gen}`, tokenHash: sha256(tok), tool: "delete_file", toolClass: "destructive" as const, args: { name: "a" } };
    await t.gateway.approvals.gate(req);
    await t.gateway.approvals.decide((await t.gateway.approvals.list())[0]!.id, true);
    vi.spyOn(t.gateway.approvals, "purge").mockRejectedValue(new Error("down"));
    await t.admin("POST", "connectors/drive/refresh");
    expect((await run()).text).toContain("Approval required");
    expect((await t.gateway.control.read()).connectors[0]!.reauth).toBeUndefined();
    expect(t.calls()).toHaveLength(0);
  });

  it("bounds storage use of pairing starts", async () => {
    const t = await setup();
    const cas = vi.spyOn(t.store, "cas");
    await t.startPair();
    expect(cas).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 9; i++) await t.startPair();
    const other = createApp(t.opts);
    const start = (ip: string) => other.handle(new Request(`${ORIGIN}/api/pair/start`, { method: "POST", body: JSON.stringify(pairBody) }), ip);
    expect((await start("1.1.1.1")).status).toBe(429);
    const get = vi.spyOn(t.store, "get");
    for (let i = 0; i < 100; i++) expect((await start("1.1.1.1")).status).toBe(429);
    expect(get).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) expect((await start(`2.2.2.${i}`)).status).toBe(200);
    expect((await start("3.3.3.3")).status).toBe(429);
    get.mockClear();
    expect((await start("4.4.4.4")).status).toBe(429);
    expect(get).not.toHaveBeenCalled();
    await t.gateway.control.update((c) => void (c.pairBudget = { "86400000:*": { start: t.clock.t, count: 300 } }));
    t.clock.t += 700_000;
    expect((await t.call("POST", "/api/pair/start", pairBody)).status).toBe(429);
    expect(network("2001:db8:0:1::5")).toBe(network("2001:0db8::1:2:3:4:5"));
  });
});

describe("release", () => {
  it("loads state stored by 0.1", async () => {
    const k = new Keys(SECRET, PASSWORD);
    const mt = k.mint("nkg_m_", "machine"), atk = k.mint("nkg_a_", "agent");
    const now = Date.parse("2027-01-01T00:00:00Z");
    const store = new MemoryStore();
    const put = (key: string, data: unknown) => store.cas(key, JSON.stringify({ rev: "00", data }), null);
    const args = { name: "a" };
    await put("control.json", {
      epoch: 3,
      connectors: [{ id: "github", uid: "c_old", name: "GitHub", catalog: "github", sealedUrl: k.encrypt(MOCK_URL, "url:c_old"), displayUrl: "https://api.githubcopilot.com/mcp/", auth: { kind: "bearer", sealed: k.encrypt(KEY, "bearer:c_old") }, disabled: false, approval: null, classes: {}, createdAt: "2026-12-01T00:00:00.000Z" }],
      profiles: [{ id: "development", name: "Development", mode: "discovery", approval: "destructive", grants: { github: { access: "write", tools: { echo: "deny" } } } }],
      machines: [{ id: "m_old", name: "Old", platform: "macos", hash: sha256(mt), createdAt: "2026-12-01T00:00:00.000Z", revokedAt: null, agents: { claude: { hash: sha256(atk), profile: "development", enabled: true, overrides: {} } } }],
      pairings: [],
    });
    await put("tools/c_old.json", { tools: MOCK_TOOLS, fetchedAt: now, checkedAt: now, status: "connected", error: null });
    await put("limits.json", { windows: { "pair:*": { start: now, count: 60 } } });
    await put("approvals.json", { items: [{ id: "apr_1", binding: k.digest("approval", canonical([sha256(atk), "github", "c_old", "c_old", "delete_file", canonical(args)])), machineId: "m_old", machine: "Old", agent: "claude", connector: "github", connectorName: "GitHub", tool: "delete_file", toolClass: "destructive", sealedArgs: null, status: "approved", createdAt: now, expiresAt: now + 60_000 }] });
    await put("activity.json", { items: [{ time: "2026-12-01T00:00:00.000Z", machineId: "m_old", machine: "Old", agent: "claude", connector: "github", tool: "x", outcome: "ok", durationMs: 1 }] });
    const t = await setup({}, { store });
    expect((await t.call("GET", "/api/machine", undefined, mt)).body.agents[0].tools).toBe(4);
    expect((await t.invoke(atk, "delete_file", args, "github")).isError).toBe(false);
    expect((await t.admin("GET", "state")).connectors[0]).toMatchObject({ builtin: null, status: "connected" });
    expect((await t.admin("GET", "activity")).items).toHaveLength(2);
    expect((await t.startPair()).code).toBeTruthy();
    await t.admin("DELETE", "connectors/github");
  });

  it("reports its package version and gates deploys on tests", () => {
    const read = (f: string) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
    const pkg = read("package.json");
    expect(pkg.version).toBe(VERSION);
    const script = read("vercel.json").buildCommand.replace("npm run ", "");
    expect(pkg.scripts[script]).toBe(`vitest run && ${pkg.scripts.build}`);
  });
});
