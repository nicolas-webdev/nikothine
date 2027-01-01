import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { connectParams } from "../src/connect";
import { sha256 } from "../src/crypto";
import { AGENTS } from "../src/model";
import { classify } from "../src/policy";
import { KEY, ORIGIN, PASSWORD, SECRET, setup } from "./helpers";

const read = { name: "hello.txt" };
const FIXTURE = "Hello from the nikothine gateway mock.";

describe("pairing", () => {
  it("follows the contract and delivers tokens once", async () => {
    const t = await setup();
    const p = await t.startPair("Studio");
    expect(p.code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
    expect(p).toMatchObject({ verify_url: `${ORIGIN}/pair?code=${p.code}`, expires_in: 600, interval: 3 });
    expect(await t.poll(p)).toEqual({ status: "pending" });
    await t.addConnector();
    await t.grant({ drive: { access: "read" } });
    await t.admin("POST", `pairings/${p.pairing_id}/approve`, { agents: { codex: "development", fx: null } });
    expect(await t.poll({ ...p, poll_secret: "wrong" })).toEqual({ status: "expired" });
    const [a, b] = await Promise.all([t.poll(p), t.poll(p)]);
    const ok = [a, b].filter((x) => x.status === "approved");
    expect(ok).toHaveLength(1);
    const m = ok[0];
    expect(Object.keys(m.agents)).toEqual(["codex", "fx"]);
    expect(Buffer.from(m.machine_token.slice(6).split(".")[0], "base64url")).toHaveLength(32);
    expect(t.dump()).not.toContain(m.machine_token);
    expect(t.dump()).not.toContain(m.agents.codex);
    expect(t.dump()).not.toContain(p.poll_secret);
    expect(t.dump()).toContain(sha256(m.machine_token));
    expect((await t.call("GET", "/api/machine", undefined, m.machine_token)).body).toEqual({
      machine: { id: m.machine_id, name: "Studio" },
      dashboard_url: `${ORIGIN}/`,
      approvals_url: `${ORIGIN}/approvals`,
      pending_agents: [],
      claimable_agents: [],
      pending_approvals: 0,
      agents: [
        { agent: "codex", profile: "Development", enabled: true, tools: 3 },
        { agent: "fx", profile: null, enabled: true, tools: 0 },
      ],
      connectors: [{ id: "drive", name: "drive", status: "connected", tools: 5 }],
    });
  });

  it("handles denial, expiry and bad input", async () => {
    const t = await setup();
    const p = await t.startPair();
    await t.admin("POST", `pairings/${p.pairing_id}/deny`);
    expect(await t.poll(p)).toEqual({ status: "denied" });
    const q = await t.startPair();
    t.clock.t += 601_000;
    expect(await t.poll(q)).toEqual({ status: "expired" });
    await expect(t.admin("POST", `pairings/${q.pairing_id}/approve`, { agents: {} })).rejects.toMatchObject({ status: 404 });
    for (const body of [{ machine: "", platform: "macos" }, { machine: "x".repeat(65), platform: "macos" }, { machine: "a", platform: "windows" }]) {
      const r = await t.call("POST", "/api/pair/start", body);
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: "invalid_request", message: expect.any(String) });
    }
  });

  it("rate-limits pairing across instances", async () => {
    const t = await setup();
    for (let i = 0; i < 10; i++) await t.startPair();
    const other = createApp(t.opts);
    const r = await other.handle(new Request(`${ORIGIN}/api/pair/start`, { method: "POST", body: JSON.stringify({ machine: "a", platform: "linux" }) }), "1.1.1.1");
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
  });

  it("auto-pairs only when the dev option is set", async () => {
    process.env.GATEWAY_DEV_AUTOPAIR = "1";
    const t = await setup();
    expect((await t.poll(await t.startPair())).status).toBe("pending");
    delete process.env.GATEWAY_DEV_AUTOPAIR;
    const d = await setup({}, { dev: { autoPair: true } });
    expect(Object.keys((await d.poll(await d.startPair())).agents)).toEqual([...AGENTS]);
  });
});

describe("revocation", () => {
  it("two clients share one upstream; revoking A leaves B working", async () => {
    const t = await setup();
    t.connect.token = KEY;
    await t.addConnector("drive", { kind: "vercel-connect", connector: "drive/test", subject: "user" });
    await t.grant({ drive: { access: "none", tools: { read_file: "allow" } } });
    const A = await t.pair({ claude: "development" }, "A");
    const B = await t.pair({ claude: "development" }, "B");
    expect((await t.invoke(A.agents.claude, "read_file", read)).text).toBe(FIXTURE);
    expect((await t.invoke(B.agents.claude, "read_file", read)).text).toBe(FIXTURE);

    await t.admin("POST", `machines/${A.machine_id}/revoke`);
    const before = t.up.state.requests.length;
    const denied = await t.rpc(A.agents.claude, "tools/call", { name: "call_tool", arguments: { connector: "drive", tool: "read_file", arguments: read } });
    expect(denied.status).toBe(401);
    expect(denied.body.error).toBe("revoked");
    // The contract has no refresh token: the only ways to obtain credentials again are denied.
    expect(await t.poll(A.pairing)).toEqual({ status: "expired" });
    expect((await t.call("GET", "/api/machine", undefined, A.machine_token)).body.error).toBe("revoked");
    expect(t.up.state.requests.length).toBe(before);

    expect((await t.invoke(B.agents.claude, "read_file", read)).text).toBe(FIXTURE);
    // A cold instance still serves B without a new upstream sign-in.
    const cold = createApp(t.opts);
    const r = await cold.handle(new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${B.agents.claude}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "call_tool", arguments: { connector: "drive", tool: "read_file", arguments: read } } }),
    }));
    expect((await r.json()).result.content[0].text).toBe(FIXTURE);
    expect(t.connect.authorizations).toHaveLength(0);
  });

  it("revokes a single agent, seen at once by other instances", async () => {
    const t = await setup();
    const m = await t.pair();
    const other = createApp(t.opts);
    const ping = (tok: string) => other.handle(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tok}` }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' }));
    expect((await ping(m.agents.claude)).status).toBe(200);
    await t.admin("POST", `machines/${m.machine_id}/agents/claude/revoke`);
    expect((await ping(m.agents.claude)).status).toBe(401);
    expect((await ping(m.agents.codex)).status).toBe(200);
    expect((await t.call("POST", "/api/machine/revoke", {}, m.machine_token)).body).toEqual({ revoked: true });
    expect((await ping(m.agents.codex)).status).toBe(401);
  });

  it("keeps token kinds apart", async () => {
    const t = await setup();
    const m = await t.pair();
    expect((await t.rpc(m.machine_token, "ping")).status).toBe(401);
    expect((await t.call("GET", "/api/machine", undefined, m.agents.claude)).body.error).toBe("unauthorized");
    expect((await t.call("GET", "/api/admin/state", undefined, m.machine_token)).status).toBe(401);
    expect((await t.call("POST", "/api/admin/approvals/x/approve", {}, m.machine_token)).status).toBe(403);
    expect((await t.call("GET", "/mcp")).status).toBe(405);
    const n = await t.call("POST", "/mcp", { jsonrpc: "2.0", method: "notifications/initialized" }, m.agents.claude);
    expect(n).toMatchObject({ status: 202, body: null });
  });
});

describe("permissions", () => {
  it("classifies conservatively", () => {
    const c = (name: string, annotations?: object) => classify({ name, inputSchema: {}, annotations });
    expect(c("get_thing")).toBe("write");
    expect(c("get_thing", { readOnlyHint: true })).toBe("read");
    expect(c("x", { readOnlyHint: true, destructiveHint: true })).toBe("destructive");
    expect(c("deleteRepo")).toBe("destructive");
    expect(c("remove_label", { destructiveHint: false })).toBe("write");
  });

  it("denies by default and hides tools exactly like missing ones", async () => {
    const t = await setup();
    await t.addConnector();
    const tok = (await t.pair()).agents.claude;
    const before = t.up.state.requests.length;
    expect(JSON.parse((await t.tool(tok, "list_connectors")).text).connectors).toEqual([]);
    const hidden = await t.invoke(tok, "read_file", read);
    expect(hidden.isError).toBe(true);
    expect(hidden.result).toEqual((await t.invoke(tok, "nope", read, "nothing")).result);
    expect((await t.tool(tok, "get_tool", { connector: "drive", tool: "read_file" })).result).toEqual((await t.tool(tok, "get_tool", { connector: "x", tool: "y" })).result);
    expect(t.up.state.requests.length).toBe(before);

    await t.grant({ drive: { access: "read", tools: { echo: "deny" } } });
    const found = JSON.parse((await t.tool(tok, "search_tools", { query: "" })).text);
    expect(found.tools.map((x: any) => x.tool)).toEqual(["list_files", "read_file"]);
    expect((await t.invoke(tok, "write_file", { name: "a", content: "b" })).result).toEqual((await t.invoke(tok, "missing")).result);
    expect((await t.invoke(tok, "constructor")).result).toEqual(hidden.result);
    expect(t.calls()).toHaveLength(0);
  });

  it("applies per-agent overrides", async () => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "read", tools: { write_file: "allow" } } });
    const m = await t.pair();
    await t.admin("PATCH", `machines/${m.machine_id}/agents/claude`, { overrides: { drive: { access: "none" } } });
    await t.admin("PATCH", `machines/${m.machine_id}/agents/codex`, { overrides: { drive: { tools: { echo: "deny" } } } });
    expect((await t.invoke(m.agents.claude, "write_file", { name: "a", content: "b" })).isError).toBe(true);
    expect((await t.invoke(m.agents.codex, "write_file", { name: "a", content: "b" })).isError).toBe(false);
    expect((await t.invoke(m.agents.codex, "echo", { message: "x" })).isError).toBe(true);
  });

  it("enforces the same rules in direct mode", async () => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "read", tools: { delete_file: "approve" } } }, { mode: "direct" });
    const tok = (await t.pair()).agents.claude;
    const names = (await t.rpc(tok, "tools/list")).body.result.tools.map((x: any) => x.name);
    expect(names).toEqual(["drive__list_files", "drive__read_file", "drive__delete_file", "drive__echo"]);
    expect((await t.tool(tok, "drive__read_file", read)).text).toBe(FIXTURE);
    const hidden = await t.tool(tok, "drive__write_file", {});
    expect(hidden.error).toBeTruthy();
    expect(hidden.error).toEqual((await t.tool(tok, "drive__nothing", {})).error);
    expect((await t.tool(tok, "drive__delete_file", read)).text).toContain(`${ORIGIN}/approvals`);
  });

  it("drops grants with a removed connector and blocks disabled ones", async () => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "write" } });
    const tok = (await t.pair()).agents.claude;
    await t.admin("PATCH", "connectors/drive", { disabled: true });
    expect((await t.invoke(tok, "list_files")).isError).toBe(true);
    await t.admin("DELETE", "connectors/drive");
    await t.addConnector();
    expect((await t.invoke(tok, "list_files")).isError).toBe(true);
  });
});

describe("discovery", () => {
  it("lists, searches and describes", async () => {
    const t = await setup({ sse: true, sessions: true, pageSize: 2 });
    await t.addConnector();
    await t.grant({ drive: { access: "write" } });
    const tok = (await t.pair()).agents.claude;
    expect((await t.rpc(tok, "tools/list")).body.result.tools.map((x: any) => x.name)).toEqual(["list_connectors", "search_tools", "get_tool", "call_tool"]);
    expect(JSON.parse((await t.tool(tok, "list_connectors")).text).connectors).toEqual([{ connector: "drive", name: "drive", status: "connected", tools: 5 }]);
    const s = JSON.parse((await t.tool(tok, "search_tools", { query: "delete file", limit: 1 })).text);
    expect(s.tools).toEqual([expect.objectContaining({ tool: "delete_file", needs_approval: true })]);
    const g = JSON.parse((await t.tool(tok, "get_tool", { connector: "drive", tool: "read_file" })).text);
    expect(g.inputSchema.required).toEqual(["name"]);
  });
});

describe("vercel connect", () => {
  it("uses the fixed subject", () => {
    expect(connectParams({ kind: "vercel-connect", connector: "a/b", subject: "user", scopes: [] })).toEqual({ subject: { type: "user", id: "owner" } });
    expect(connectParams({ kind: "vercel-connect", connector: "a/b", subject: "app", scopes: ["b", "a"] })).toEqual({ subject: { type: "app" }, scopes: ["a", "b"] });
  });

  it("waits for sign-in and serves discovery from cache", async () => {
    const t = await setup();
    const c = await t.addConnector("drive", { kind: "vercel-connect", connector: "drive/test", scopes: ["read"] });
    expect(c.status).toBe("needs_auth");
    await t.grant({ drive: { access: "read" } });
    const m = await t.pair();
    const n = t.connect.calls;
    await t.tool(m.agents.claude, "search_tools", {});
    expect(t.connect.calls).toBe(n);
    expect((await t.call("GET", "/api/machine", undefined, m.machine_token)).body.agents[0].tools).toBeNull();

    expect((await t.admin("POST", "connectors/drive/authorize")).url).toBe("https://connect.example.com/authorize");
    expect(t.connect.authorizations[0]!.cb).toEqual(expect.stringMatching(/^https:\/\/gw\.example\.com\/connectors\?connected=drive&signin=s_/));
    t.connect.token = KEY;
    expect((await t.admin("POST", "connectors/drive/refresh")).status).toBe("connected");
    const k = t.connect.calls;
    t.clock.t += 60_000;
    await t.tool(m.agents.claude, "list_connectors");
    await t.tool(m.agents.claude, "search_tools", { query: "file" });
    await t.call("GET", "/api/machine", undefined, m.machine_token);
    expect(t.connect.calls).toBe(k);
  });
});

describe("secrets and activity", () => {
  it("never leaks secrets, arguments or results", async () => {
    const t = await setup({ call: (_n, a) => ({ content: [{ type: "text", text: `RESULT-MARKER ${KEY} ${a.message}` }] }) });
    await t.admin("POST", "connectors", { name: "drive", url: "https://mock.example.com/s/abcdef1234567890abcdef/mcp?key=URLSECRET", auth: { kind: "bearer", token: KEY } });
    await t.grant({ drive: { access: "write" } });
    const m = await t.pair();
    t.seen.length = 0;
    const r = await t.invoke(m.agents.claude, "echo", { message: "ARG-MARKER" });
    expect(r.text).toContain("[redacted]");
    await t.invoke(m.agents.claude, "ARG-MARKER-2", {}, "drive");
    await t.invoke(m.agents.claude, "delete_file", { name: "ARG-MARKER-3" });
    t.up.options.token = "rotated";
    await t.invoke(m.agents.claude, "echo", { message: "ARG-MARKER" });
    await t.admin("GET", "state");
    await t.admin("GET", "connectors/drive/tools");
    await t.call("GET", "/api/machine", undefined, m.machine_token);
    const { items } = await t.admin("GET", "activity");
    expect(items.map((i: any) => i.outcome)).toEqual(["error", "approval_required", "denied", "ok"]);
    expect(Object.keys(items[0]).sort()).toEqual(["agent", "connector", "durationMs", "machine", "machineId", "outcome", "time", "tool"]);
    const all = t.seen.join("\n");
    for (const s of [KEY, PASSWORD, SECRET, "URLSECRET", "abcdef1234567890abcdef", m.machine_token, m.agents.claude, sha256(m.agents.claude)]) expect(all).not.toContain(s);
    for (const s of [KEY, "URLSECRET", "ARG-MARKER", "RESULT-MARKER"]) expect(t.dump()).not.toContain(s);
  });
});
