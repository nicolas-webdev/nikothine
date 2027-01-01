import { describe, expect, it } from "vitest";
import { admin } from "../src/admin";
import { createApp } from "../src/app";
import { CATALOG } from "../src/catalog";
import { MOCK_URL, mockUpstream } from "../src/mock";
import { mockAuth, type MockAuthOptions } from "../src/mock-oauth";
import { safeTransport, type Transport } from "../src/net";
import { takeCallback } from "../src/paths";
import { MemoryStore } from "../src/store";
import { detect, discover, parseChallenge } from "../src/upstream-oauth";
import { KEY, ORIGIN, PASSWORD, setup } from "./helpers";

const CB = `${ORIGIN}/oauth/callback`;

async function world(o: MockAuthOptions = {}) {
  const up = mockUpstream();
  const as = mockAuth(o);
  const t = await setup({}, { transport: as.guard(up.transport) });
  const add = (auth: object = {}, more: object = {}) => t.admin("POST", "connectors", { name: "drive", url: MOCK_URL, auth: { kind: "oauth", ...auth }, signin: true, grants: { development: "write" }, ...more });
  const finish = (back: URL) => t.admin("POST", "callback", { query: back.search.slice(1) });
  const connect = async (auth: object = {}) => finish(as.approve((await add(auth)).signinUrl));
  const conn = async () => (await t.gateway.control.read()).connectors[0]!;
  const refreshes = () => as.state.tokenCalls.filter((c) => c.grant_type === "refresh_token").length;
  return { t, up, as, add, finish, connect, conn, refreshes };
}

describe("discovery", () => {
  const up = mockUpstream().transport;
  it("parses challenges", () => {
    expect(parseChallenge('Bearer resource_metadata="https://a.b/c",scope="x y",error=invalid_token')).toEqual({ resource_metadata: "https://a.b/c", scope: "x y", error: "invalid_token" });
    expect(parseChallenge('Basic realm="x"')).toEqual({});
  });

  it("follows the challenge and well-known paths", async () => {
    const hinted = mockAuth({ metadata: "https://mock.example.com/meta" });
    expect(await discover(hinted.guard(up), MOCK_URL)).toMatchObject({ issuer: "https://auth.example.com", resource: MOCK_URL, scopes: ["read", "write"], issRequired: true });
    for (const metadata of [undefined, "https://mock.example.com/.well-known/oauth-protected-resource"])
      expect((await discover(mockAuth({ metadata, challenge: false }).guard(up), MOCK_URL)).issuer).toBe("https://auth.example.com");
  });

  it("finds issuers with a path through RFC 8414 and OIDC", async () => {
    for (const serverPath of ["/.well-known/oauth-authorization-server/t1", "/.well-known/openid-configuration/t1", "/t1/.well-known/openid-configuration"])
      expect((await discover(mockAuth({ issuer: "https://auth.example.com/t1", serverPath }).guard(up), MOCK_URL)).token).toBe("https://auth.example.com/t1/token");
    expect((await discover(mockAuth({ serverPath: "/.well-known/openid-configuration" }).guard(up), MOCK_URL)).register).toBeTruthy();
  });

  it("accepts a parent resource and adds offline_access", async () => {
    const as = mockAuth({ prm: { resource: "https://mock.example.com" }, server: { scopes_supported: ["offline_access"] } });
    expect(await discover(as.guard(up), MOCK_URL)).toMatchObject({ resource: "https://mock.example.com", scopes: ["read", "write", "offline_access"] });
  });

  it.each<[string, MockAuthOptions]>([
    ["foreign resource", { prm: { resource: "https://bank.example.com/mcp" } }],
    ["sibling resource", { prm: { resource: "https://mock.example.com/other" } }],
    ["issuer mismatch", { server: { issuer: "https://evil.example.com" } }],
    ["no S256", { server: { code_challenge_methods_supported: ["plain"] } }],
    ["private token endpoint", { server: { token_endpoint: "https://169.254.169.254/token" } }],
    ["http authorize", { server: { authorization_endpoint: "http://auth.example.com/a" } }],
    ["javascript authorize", { server: { authorization_endpoint: "javascript:alert(1)" } }],
    ["private issuer", { prm: { authorization_servers: ["https://localhost"] } }],
    ["private metadata", { metadata: "https://10.0.0.1/meta" }],
  ])("refuses %s", async (_n, o) => {
    await expect(discover(mockAuth(o).guard(up), MOCK_URL)).rejects.toMatchObject({ code: "invalid" });
  });

  it("goes through the SSRF-safe transport", async () => {
    await expect(detect(safeTransport(async () => ["10.0.0.5"]), "https://rebind.example.com/mcp")).rejects.toThrow(/private/);
  });

  it("detects how a custom server authenticates", async () => {
    expect(await detect(up, MOCK_URL)).toEqual({ kind: "none" });
    expect(await detect(mockAuth().guard(up), MOCK_URL)).toMatchObject({ kind: "oauth", manual: false, issuer: "auth.example.com" });
    expect(await detect(mockAuth({ dcr: false }).guard(up), MOCK_URL)).toMatchObject({ kind: "oauth", manual: true });
    expect((await detect(mockUpstream({ token: KEY }).transport, MOCK_URL)).kind).toBe("bearer");
    await expect(detect(async () => new Response("", { status: 404 }), MOCK_URL)).rejects.toThrow(/No MCP server/);
  });

  it("prefers OAuth in the catalog", () => {
    for (const e of CATALOG) {
      if (e.oauth?.manual) expect(e.auth).toContain("oauth");
      else if (e.auth.includes("oauth") && e.auth[0] !== "none") expect(e.auth[0], e.id).toBe("oauth");
      expect(e.auth.at(-1) === "vercel-connect" || !e.auth.includes("vercel-connect"), e.id).toBe(true);
    }
    expect(CATALOG.filter((e) => e.auth[0] === "oauth" && !e.oauth?.manual).length).toBeGreaterThan(20);
  });
});

describe("upstream OAuth", () => {
  it("connects end to end and keeps secrets sealed", async () => {
    const w = await world({ methods: ["client_secret_basic"] });
    const made = await w.add();
    expect(made).toMatchObject({ status: "needs_auth", signingIn: true, auth: { kind: "oauth" } });
    expect(w.as.state.registrations[0]).toMatchObject({ redirect_uris: [CB], token_endpoint_auth_method: "client_secret_basic", grant_types: ["authorization_code", "refresh_token"] });
    const q = new URL(made.signinUrl).searchParams;
    expect(Object.fromEntries(q)).toMatchObject({ response_type: "code", redirect_uri: CB, code_challenge_method: "S256", resource: MOCK_URL, scope: "read write" });

    const back = w.as.approve(made.signinUrl);
    // The cross-site return carries no cookie and only loads the page.
    const page = await w.t.handle(new Request(back, { headers: { "sec-fetch-site": "cross-site" } }));
    expect(page.status).toBe(200);
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect((await w.t.raw("POST", "/api/admin/callback", { query: back.search.slice(1) }, { origin: ORIGIN, "content-type": "application/json" })).status).toBe(401);

    expect(await w.finish(back)).toMatchObject({ status: "connected", signingIn: false, tools: 5, readTools: 3 });
    expect(w.as.state.tokenCalls[0]).toMatchObject({ grant_type: "authorization_code", resource: MOCK_URL, how: "client_secret_basic" });
    const tok = (await w.t.pair()).agents.claude;
    expect((await w.t.invoke(tok, "list_files")).text).toContain("hello.txt");
    await w.t.admin("GET", "state");
    for (const s of w.as.state.issued) {
      expect(w.t.dump()).not.toContain(s);
      expect(w.t.seen.join()).not.toContain(s);
    }
    await w.t.admin("DELETE", "connectors/drive");
    expect(w.as.state.revoked).toHaveLength(1);
    expect([...w.t.store.docs.keys()].some((k) => k.startsWith("oauth/"))).toBe(false);
  });

  it("works against another gateway's authorization server", async () => {
    const other = await setup();
    await other.addConnector();
    await other.grant({ drive: { access: "read" } });
    const O2 = "https://second.example.com";
    const { gateway } = createApp({ ...other.opts, origin: O2, store: new MemoryStore(), transport: (url, init) => other.handle(new Request(url, init)) });
    const made: any = await admin(gateway, "POST", ["connectors"], { name: "up", url: `${ORIGIN}/mcp`, signin: true });
    const query = new URL(made.signinUrl).search.slice(1);
    const { shown } = await other.admin("POST", "oauth/describe", { query });
    const { redirect } = await other.admin("POST", "oauth/approve", { query, shown, profile: "development" });
    expect(await admin(gateway, "POST", ["callback"], { query: new URL(redirect).search.slice(1) })).toMatchObject({ status: "connected", tools: 4 });
  });

  it("binds state to the session and spends it once", async () => {
    const w = await world();
    const back = w.as.approve((await w.add()).signinUrl);
    const r = await w.t.raw("POST", "/api/admin/login", { password: PASSWORD }, { origin: ORIGIN, "content-type": "application/json" });
    const thief = { origin: ORIGIN, "content-type": "application/json", cookie: r.headers.get("set-cookie")!.split(";")[0]!, "x-csrf-token": (await r.json()).csrf };
    expect((await w.t.raw("POST", "/api/admin/callback", { query: back.search.slice(1) }, thief)).status).toBe(403);
    await expect(w.t.admin("POST", "callback", { query: `code=x&state=${"a".repeat(43)}` })).rejects.toThrow(/expired/);
    await expect(w.t.admin("POST", "callback", { query: `${back.search.slice(1)}&code=y` })).rejects.toThrow(/repeats/);
    const both = await Promise.allSettled([w.finish(back), w.finish(back)]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(w.as.state.tokenCalls).toHaveLength(1);
  });

  it("checks iss, errors and expiry", async () => {
    const w = await world();
    await w.add();
    const start = async () => (await w.t.admin("POST", "connectors/drive/authorize")).url;
    await expect(w.finish(w.as.approve(await start(), { iss: "https://evil.example.com" }))).rejects.toThrow(/unexpected provider/);
    await expect(w.finish(w.as.approve(await start(), { iss: null }))).rejects.toThrow(/unexpected provider/);
    await expect(w.finish(w.as.approve(await start(), { error: "access_denied", code: null }))).rejects.toThrow(/wasn't granted/);
    expect((await w.conn()).reauth).toBeUndefined();
    const late = w.as.approve(await start());
    w.t.clock.t += 16 * 60_000;
    await expect(w.finish(late)).rejects.toThrow(/expired/);
    expect(w.as.state.tokenCalls).toHaveLength(0);
    const lax = await world({ iss: false });
    expect((await lax.connect()).status).toBe("connected");
  });

  it("refreshes once across instances", async () => {
    const w = await world({ delay: 30 });
    await w.connect();
    const tok = (await w.t.pair()).agents.claude;
    w.t.clock.t += 3600_000;
    const apps = [w.t, createApp(w.t.opts), createApp(w.t.opts)];
    const call = async (h: typeof w.t.handle) => (await (await h(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tok}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "call_tool", arguments: { connector: "drive", tool: "list_files" } } }) }))).json()).result;
    const out = await Promise.all([...apps, ...apps].map((a) => call(a.handle)));
    for (const r of out) expect(r.isError).toBeUndefined();
    expect(w.refreshes()).toBe(1);
    expect(w.as.state.tokenCalls[1]).toMatchObject({ resource: MOCK_URL });
  });

  it("retries once with a fresh token after a 401", async () => {
    const w = await world();
    await w.connect();
    const tok = (await w.t.pair()).agents.claude;
    w.t.clock.t += 60_000;
    w.as.state.access.clear();
    expect((await w.t.invoke(tok, "list_files")).isError).toBe(false);
    expect(w.refreshes()).toBe(1);
  });

  it("tells outages from revoked grants", async () => {
    const w = await world();
    await w.connect();
    const tok = (await w.t.pair()).agents.claude;
    w.t.clock.t += 3700_000;
    w.as.state.failToken = { status: 503, error: "down" };
    expect((await w.t.invoke(tok, "list_files")).text).toContain("couldn't renew");
    w.as.state.failToken = null;
    expect((await w.t.invoke(tok, "list_files")).isError).toBe(false);
    w.t.clock.t += 3700_000;
    w.as.state.refresh.clear();
    expect((await w.t.invoke(tok, "list_files")).text).toContain("reconnect");
    expect((await w.t.admin("GET", "state")).connectors[0].status).toBe("needs_auth");
    expect((await w.finish(w.as.approve((await w.t.admin("POST", "connectors/drive/authorize")).url))).status).toBe("connected");
  });

  it("takes over an abandoned refresh lease", async () => {
    const w = await world();
    await w.connect();
    const key = [...w.t.store.docs.keys()].find((k) => k.startsWith("oauth/"))!;
    const d = (await w.t.store.get(key))!;
    const body = JSON.parse(d.body);
    body.data.lease = { id: "dead", until: w.t.clock.t + 1000 };
    await w.t.store.cas(key, JSON.stringify(body), d.etag);
    w.t.clock.t += 3700_000;
    await w.t.gateway.grants.token(await w.conn());
    expect(w.refreshes()).toBe(1);
  });

  it("applies the re-sign-in rules", async () => {
    const w = await world();
    await w.connect();
    const tok = (await w.t.pair()).agents.claude;
    const run = () => w.t.invoke(tok, "delete_file", { name: "a" });
    await run();
    await w.t.admin("POST", `approvals/${(await w.t.admin("GET", "state")).approvals[0].id}/approve`);
    const g0 = (await w.conn()).gen;
    const { url } = await w.t.admin("POST", "connectors/drive/authorize");
    const g1 = (await w.conn()).gen;
    expect(g1).not.toBe(g0);
    expect((await run()).text).toContain("signing in");
    expect((await w.t.invoke(tok, "list_files")).isError).toBe(false);
    await w.finish(w.as.approve(url));
    expect((await w.conn()).gen).not.toBe(g1);
    expect((await run()).text).toContain("Approval required");
    expect([...w.t.store.docs.keys()].filter((k) => k.startsWith("oauth/"))).toHaveLength(1);
    const cancelled = w.as.approve((await w.t.admin("POST", "connectors/drive/authorize")).url);
    await w.t.admin("POST", "connectors/drive/refresh");
    await expect(w.finish(cancelled)).rejects.toThrow(/expired/);
  });

  it("redacts tokens echoed upstream", async () => {
    const w = await world();
    await w.connect();
    w.up.options.call = () => ({ content: [{ type: "text", text: w.as.state.issued.join(" ") }] });
    const tok = (await w.t.pair()).agents.claude;
    expect((await w.t.invoke(tok, "list_files")).text).toBe("[redacted] [redacted]");
  });

  it("accepts a client entered by hand", async () => {
    const w = await world({ dcr: false, client: { id: "mine", secret: "hand-secret-123" }, methods: ["client_secret_post"] });
    await expect(w.add()).rejects.toThrow(/client ID/);
    await expect(w.t.admin("POST", "connectors", { url: MOCK_URL, signin: true })).rejects.toThrow(/client ID/);
    expect((await w.t.admin("GET", "state")).connectors).toHaveLength(0);
    const c = await w.connect({ clientId: "mine", clientSecret: "hand-secret-123", scopes: ["read"] });
    expect(c.auth).toEqual({ kind: "oauth", scopes: ["read"], clientId: "mine", hasSecret: true });
    expect(w.as.state.tokenCalls[0]!.how).toBe("client_secret_post");
    expect(w.t.dump() + w.t.seen.join()).not.toContain("hand-secret-123");
    const same = await w.t.admin("PATCH", "connectors/drive", { auth: { kind: "oauth", clientId: "mine", clientSecret: "", scopes: ["read"] } });
    expect(same.rev).toBe(c.rev);
    // The secret never follows the server to another issuer.
    await w.t.gateway.control.update((x) => void ((x.connectors[0]!.auth as any).issuer = "https://old.example.com"));
    await expect(w.t.admin("POST", "connectors/drive/authorize")).rejects.toThrow(/different authorization server/);
  });

  it("stores nothing when registration is refused", async () => {
    const w = await world();
    w.as.state.failRegister = 403;
    const r = await w.t.raw("POST", "/api/admin/connectors", { name: "x", url: MOCK_URL, auth: { kind: "oauth" }, signin: true }, w.t.adminHeaders);
    expect((await r.json()).error).toBe("needs_client");
    expect((await w.t.admin("GET", "state")).connectors).toHaveLength(0);
  });

  it("detects auth when adding a custom URL and grants on request", async () => {
    const w = await world();
    expect((await w.t.admin("POST", "detect", { url: MOCK_URL })).kind).toBe("oauth");
    await expect(w.t.admin("POST", "detect", { url: "https://127.0.0.1/mcp" })).rejects.toThrow();
    const c = await w.t.admin("POST", "connectors", { url: MOCK_URL, signin: true });
    expect(c).toMatchObject({ name: "mock.example.com", auth: { kind: "oauth" } });
    expect((await w.t.admin("GET", "state")).profiles.every((p: any) => !Object.keys(p.grants).length)).toBe(true);
    await w.t.admin("PUT", `connectors/${c.id}/access`, { profile: "design", access: "read" });
    expect((await w.t.admin("GET", "state")).profiles[1].grants).toEqual({ [c.id]: { access: "read" } });
    const keyed = await setup();
    await expect(keyed.admin("POST", "connectors", { url: MOCK_URL })).rejects.toThrow(/API key/);
  });

  it("signs in to Google with the owner's own client", async () => {
    const G = "https://www.googleapis.com/auth/";
    const as = mockAuth({ issuer: "https://accounts.google.com", client: { id: "gid", secret: "gsecret" }, iss: false });
    const transport: Transport = async (url, init) =>
      url === "https://oauth2.googleapis.com/token" ? (await as.handle("https://accounts.google.com/token", init))! : Response.json({ messages: [], items: [] });
    const t = await setup({}, { transport });
    await expect(t.admin("POST", "connectors", { catalog: "google-calendar", auth: { kind: "oauth" } })).rejects.toThrow(/client ID/);
    const made = await t.admin("POST", "connectors", { catalog: "google-calendar", signin: true, auth: { kind: "oauth", clientId: "gid", clientSecret: "gsecret", scopes: [`${G}calendar.readonly`, `${G}calendar.events`] } });
    const u = new URL(made.signinUrl);
    expect(u.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ access_type: "offline", prompt: "consent", client_id: "gid" });
    expect(u.searchParams.has("resource")).toBe(false);
    as.state.grantedScope = `${G}calendar.readonly`;
    const c = await t.admin("POST", "callback", { query: as.approve(made.signinUrl).search.slice(1) });
    expect(c.status).toBe("connected");
    expect((await t.admin("GET", "connectors/google-calendar/tools")).tools.every((x: any) => x.class === "read")).toBe(true);
  });

  it("strips the callback from history", () => {
    const seen: string[] = [];
    const loc = { pathname: "/oauth/callback", search: "?code=1" };
    const hist = { replaceState: (_a: unknown, _b: string, u?: string | URL | null) => { seen.push(String(u)); loc.search = ""; } };
    expect(takeCallback(loc, hist)).toBe("code=1");
    expect(takeCallback({ pathname: "/", search: "?code=1" }, hist)).toBeNull();
    expect(seen).toEqual(["/connectors"]);
  });
});
