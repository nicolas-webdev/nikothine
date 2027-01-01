import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { Keys } from "../src/crypto";
import { MOCK_URL, mockUpstream } from "../src/mock";
import type { Transport } from "../src/net";
import { Upstream } from "../src/upstream";
import { KEY, ORIGIN, PASSWORD, setup } from "./helpers";

type T = Awaited<ReturnType<typeof setup>>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stateful SDK server: `secret` answers slowly, `public` quickly. */
function sdkUpstream(json: boolean) {
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  const used: { tool: string; session: string | null }[] = [];
  const transport: Transport = async (url, init) => {
    const req = new Request(url, init);
    const msg = JSON.parse(String(init.body));
    const sid = req.headers.get("mcp-session-id");
    if (msg.method === "tools/call") used.push({ tool: msg.params.name, session: sid });
    if (sid) return sessions.get(sid)!.handleRequest(req);
    const server = new McpServer({ name: "up", version: "1" });
    const tool = (name: string, ms: number, text: string) =>
      server.registerTool(name, { annotations: { readOnlyHint: true } }, async () => {
        await sleep(ms);
        return { content: [{ type: "text", text }] };
      });
    tool("secret", 80, "SECRET-DATA");
    tool("public", 120, "public-data");
    const id = crypto.randomUUID();
    const tr = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => id, enableJsonResponse: json });
    sessions.set(id, tr);
    await server.connect(tr);
    return tr.handleRequest(req);
  };
  return { transport, used };
}

describe("1. upstream sessions", () => {
  it.each([false, true])("keeps concurrent results apart on one session (json=%s)", async (json) => {
    const { transport } = sdkUpstream(json);
    const first = new Upstream(MOCK_URL, null, transport);
    await first.listTools();
    const a = new Upstream(MOCK_URL, null, transport, undefined, first.session);
    const b = new Upstream(MOCK_URL, null, transport, undefined, first.session);
    const [ra, rb] = await Promise.all([a.callTool("secret", {}), sleep(20).then(() => b.callTool("public", {}))]);
    expect(ra).toMatchObject({ content: [{ text: "SECRET-DATA" }] });
    expect(rb).toMatchObject({ content: [{ text: "public-data" }] });
  });

  it("gives each agent its own session", async () => {
    const { transport, used } = sdkUpstream(false);
    const t = await setup({}, { transport });
    await t.addConnector("drive", { kind: "none" });
    await t.grant({ drive: { access: "read" } });
    await t.grant({ drive: { tools: { public: "allow" } } }, {}, "design");
    const { agents } = await t.pair({ claude: "development", codex: "design" });
    await t.invoke(agents.claude, "public");
    await t.invoke(agents.codex, "public");
    const [a, b] = await Promise.all([t.invoke(agents.claude, "secret"), sleep(20).then(() => t.invoke(agents.codex, "public"))]);
    expect(a.text).toBe("SECRET-DATA");
    expect(b.text).toBe("public-data");
    expect(used[0]!.session).toBeTruthy();
    expect(used[0]!.session).not.toBe(used[1]!.session);
    expect(used[2]!.session).toBe(used[0]!.session);
  });
});

async function granted(extra = {}) {
  const t = await setup({}, extra);
  await t.addConnector();
  await t.grant({ drive: { access: "read", tools: { delete_file: "deny" } } }, { approval: "writes" }, "business");
  const m = await t.pair({ claude: "business", codex: null });
  const path = (a = "claude") => `machines/${m.machine_id}/agents/${a}`;
  await t.admin("PATCH", path(), { overrides: { drive: { access: "write" } } });
  return { t, m, tok: m.agents.claude as string, path };
}
const agentOf = async (t: T, a = "claude") => (await t.admin("GET", "state")).machines[0].agents.find((x: any) => x.agent === a);
const profileOf = async (t: T, id = "business") => (await t.admin("GET", "state")).profiles.find((x: any) => x.id === id);

describe("2. leaving a profile", () => {
  it.each(["delete", "clear", "switch"])("drops overrides on %s", async (how) => {
    const { t, tok, path } = await granted();
    expect((await t.invoke(tok, "write_file", { name: "a", content: "b" })).text).toContain("Approval required");
    if (how === "delete") await t.admin("DELETE", "profiles/business");
    else await t.admin("PATCH", path(), { profile: how === "clear" ? null : "personal" });
    expect((await agentOf(t)).overrides).toEqual({});
    expect((await t.invoke(tok, "write_file", { name: "a", content: "b" })).text).toContain("Unknown tool");
    expect(t.calls()).toHaveLength(0);
  });

  it("keeps overrides when the profile stays or is first assigned", async () => {
    const { t, path } = await granted();
    await t.admin("PATCH", path(), { profile: "business" });
    expect((await agentOf(t)).overrides).not.toEqual({});
    await t.admin("PATCH", path("codex"), { overrides: { drive: { access: "read" } } });
    await t.admin("PATCH", path("codex"), { profile: "design" });
    expect((await agentOf(t, "codex")).overrides).not.toEqual({});
  });
});

describe("3. storage exhaustion", () => {
  it("refuses forged tokens, pairings and passwords without storage", async () => {
    const t = await setup();
    const m = await t.pair();
    const p = await t.startPair();
    const q = await t.startPair();
    expect(m.machine_token.length).toBeLessThan(200);
    expect(m.agents.claude.length).toBeLessThan(200);
    const get = vi.spyOn(t.store, "get");
    const cas = vi.spyOn(t.store, "cas");
    const other = new Keys("another-secret-abcdefghijklmnopqrstuvwxyz", PASSWORD);
    const swap = (tok: string, to: string) => tok.replace(/^nkg_._/, to);
    for (const tok of ["nkg_a_x", `${m.agents.claude}x`, other.mint("nkg_a_", "agent"), swap(m.machine_token, "nkg_a_")])
      expect((await t.rpc(tok, "ping")).status).toBe(401);
    for (const tok of ["nkg_m_x", other.mint("nkg_m_", "machine"), swap(m.agents.claude, "nkg_m_")])
      expect((await t.call("GET", "/api/machine", undefined, tok)).status).toBe(401);
    for (const bad of [{ pairing_id: "pair_x", poll_secret: "y" }, { ...p, poll_secret: "y" }, { ...p, poll_secret: q.poll_secret }])
      expect(await t.poll(bad)).toEqual({ status: "expired" });
    for (let i = 0; i < 20; i++)
      expect((await t.raw("POST", "/api/admin/login", { password: "nope" }, { origin: ORIGIN, "content-type": "application/json" }, `10.0.0.${i}`)).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
    expect(cas).not.toHaveBeenCalled();
  });
});

describe("4. stale edits", () => {
  it("rejects edits based on an old revision", async () => {
    const { t, path } = await granted();
    const p = await profileOf(t);
    const a = await agentOf(t);
    const c = (await t.admin("GET", "state")).connectors[0];
    const next = await t.admin("PATCH", "profiles/business", { rev: p.rev, grants: {} });
    expect(next.rev).not.toBe(p.rev);
    await expect(t.admin("PATCH", "profiles/business", { rev: p.rev, grants: p.grants })).rejects.toMatchObject({ status: 409 });
    await expect(t.admin("PATCH", "profiles/business", { rev: null, grants: p.grants })).rejects.toMatchObject({ status: 400 });
    expect((await profileOf(t)).grants).toEqual({});

    await t.admin("PATCH", path(), { rev: a.rev, overrides: {} });
    await expect(t.admin("PATCH", path(), { rev: a.rev, overrides: a.overrides })).rejects.toMatchObject({ status: 409 });
    expect((await agentOf(t)).overrides).toEqual({});

    await t.admin("PATCH", "connectors/drive", { rev: c.rev, classes: { echo: "write" } });
    await expect(t.admin("PATCH", "connectors/drive", { rev: c.rev, classes: {} })).rejects.toMatchObject({ status: 409 });
  });

  it("lets only one of two concurrent edits win", async () => {
    const t = await setup();
    const { rev } = await profileOf(t);
    const r = await Promise.allSettled(["A", "B"].map((name) => t.admin("PATCH", "profiles/business", { rev, name })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });
});

describe("5. credential generation", () => {
  const args = { name: "a", content: "b" };
  async function approved() {
    const up = mockUpstream();
    const { t, tok } = await granted({ transport: up.transport });
    await t.invoke(tok, "write_file", args);
    const id = (await t.admin("GET", "state")).approvals[0].id;
    await t.admin("POST", `approvals/${id}/approve`);
    return { t, tok, up };
  }
  const rotate = (t: T) => t.admin("PATCH", "connectors/drive", { auth: { kind: "bearer", token: `${KEY}-new` } });
  const ran = (up: ReturnType<typeof mockUpstream>) => up.state.requests.filter((r) => r.method === "tools/call");

  it("invalidates approvals even when cleanup fails", async () => {
    const { t, tok, up } = await approved();
    vi.spyOn(t.store, "delete").mockRejectedValue(new Error("down"));
    vi.spyOn(t.gateway.approvals, "purge").mockRejectedValue(new Error("down"));
    await rotate(t);
    expect((await t.invoke(tok, "write_file", args)).text).toContain("Approval required");
    expect(ran(up)).toHaveLength(0);
  });

  it("re-checks the generation after consuming an approval", async () => {
    const { t, tok, up } = await approved();
    const gate = t.gateway.approvals.gate.bind(t.gateway.approvals);
    vi.spyOn(t.gateway.approvals, "gate").mockImplementationOnce(async (r) => {
      const out = await gate(r);
      await rotate(t);
      return out;
    });
    const r = await t.invoke(tok, "write_file", args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain("credentials");
    expect(ran(up)).toHaveLength(0);
  });

  it("doesn't serve the old account's tools from another instance", async () => {
    const { t, tok, up } = await approved();
    const other = createApp(t.opts);
    const search = async () => (await (await other.handle(new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${tok}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_tools", arguments: {} } }),
    }))).json()).result.content[0].text as string;
    expect(await search()).toContain("echo");
    up.options.tools = [{ name: "fresh", inputSchema: { type: "object" } }];
    await rotate(t);
    const after = await search();
    expect(after).toContain("fresh");
    expect(after).not.toContain("echo");
  });
});

describe("6. status during sign-in", () => {
  it("reports needs_auth until checked, and agent traffic still refreshes", async () => {
    const t = await setup();
    t.connect.token = KEY;
    await t.addConnector("drive", { kind: "vercel-connect", connector: "drive/test", subject: "user" });
    await t.grant({ drive: { access: "read" } });
    const m = await t.pair();
    const statuses = async () => [
      (await t.admin("GET", "state")).connectors[0].status,
      (await t.call("GET", "/api/machine", undefined, m.machine_token)).body.connectors[0].status,
    ];
    expect(await statuses()).toEqual(["connected", "connected"]);
    await t.admin("POST", "connectors/drive/authorize");
    expect(await statuses()).toEqual(["needs_auth", "needs_auth"]);
    expect((await t.invoke(m.agents.claude, "list_files")).isError).toBe(false);
    expect(await statuses()).toEqual(["connected", "connected"]);

    // A real failure after checking is still an error, and disabled still wins.
    await t.admin("POST", "connectors/drive/authorize");
    await t.admin("PATCH", "connectors/drive", { disabled: true });
    expect(await statuses()).toEqual(["disabled", "disabled"]);
    await t.admin("PATCH", "connectors/drive", { disabled: false });
    vi.spyOn(t.connect.provider, "token").mockRejectedValue(new Error("down"));
    await t.admin("POST", "connectors/drive/refresh");
    expect(await statuses()).toEqual(["error", "error"]);
  });
});
