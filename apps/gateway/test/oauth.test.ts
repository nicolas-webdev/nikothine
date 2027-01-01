import { createHash } from "node:crypto";
import { Client as Client2, StreamableHTTPClientTransport as Transport2 } from "@modelcontextprotocol/client";
import { UnauthorizedError, auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it, vi } from "vitest";
import { mockUpstream } from "../src/mock";
import { checkRedirect, redirectAllowed } from "../src/oauth";
import { KEY, ORIGIN, setup } from "./helpers";

type T = Awaited<ReturnType<typeof setup>>;
const CB = "https://app.example.com/cb";
const DOC = "https://app.example.com/oauth/client.json";
const MCP = "https://mcp.gw.example.com";

async function world(extra = {}, doc: object = {}) {
  const up = mockUpstream({ token: KEY });
  const fetched: string[] = [];
  const t = await setup({}, {
    transport: async (url, init) => {
      if (url !== DOC) return up.transport(url, init);
      fetched.push(url);
      return Response.json({ client_id: DOC, client_name: "Doc App", redirect_uris: [CB], token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"], grant_types: ["authorization_code", "urn:x"], ...doc });
    },
    ...extra,
  });
  await t.addConnector();
  await t.grant({ drive: { access: "write" } });
  return { ...t, up, fetched };
}

function provider(meta: object = {}, extra: object = {}) {
  const s: any = {};
  const p: any = {
    redirectUrl: CB,
    clientMetadata: { client_name: "SDK App", redirect_uris: [CB], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", ...meta },
    state: () => "st",
    clientInformation: () => s.info,
    saveClientInformation: (i: any) => void (s.info = i),
    tokens: () => s.tokens,
    saveTokens: (t: any) => void (s.tokens = t),
    redirectToAuthorization: (u: URL) => void (s.url = u),
    saveCodeVerifier: (v: string) => void (s.verifier = v),
    codeVerifier: () => s.verifier,
    ...extra,
  };
  return { s, p };
}
const via = (t: T) => ((url: any, init?: any) => t.handle(new Request(url, init))) as any;

async function consent(t: T, url: URL | string, profile = "development") {
  const u = new URL(url);
  expect((await t.handle(new Request(u))).status).toBe(200);
  const query = u.search.slice(1);
  const { shown } = await t.admin("POST", "oauth/describe", { query });
  const { redirect } = await t.admin("POST", "oauth/approve", { query, shown, profile });
  return new URL(redirect);
}

describe("official SDK clients", () => {
  it.each([
    ["public", { token_endpoint_auth_method: "none" }, {}],
    ["basic", { token_endpoint_auth_method: "client_secret_basic" }, {}],
    ["post", { token_endpoint_auth_method: "client_secret_post" }, {}],
    ["default", { token_endpoint_auth_method: undefined }, {}],
    ["cimd", {}, { clientMetadataUrl: DOC }],
  ])("v1 flow and refresh (%s)", async (_n, meta, extra) => {
    const t = await world();
    const { s, p } = provider(meta, extra);
    const url = new URL(`${ORIGIN}/mcp`);
    const tr = new StreamableHTTPClientTransport(url, { authProvider: p, fetch: via(t) });
    await expect(new Client({ name: "t", version: "1" }).connect(tr)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(s.url.searchParams.get("resource")).toBe(`${ORIGIN}/mcp`);
    const back = await consent(t, s.url);
    expect(back.searchParams.get("state")).toBe("st");
    await tr.finishAuth(back.searchParams.get("code")!);
    const first = s.tokens.refresh_token;
    t.clock.t += 3601_000;
    const c = new Client({ name: "t", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(url, { authProvider: p, fetch: via(t) }));
    expect(s.tokens.refresh_token).not.toBe(first);
    const r: any = await c.callTool({ name: "call_tool", arguments: { connector: "drive", tool: "echo", arguments: { message: "hi" } } });
    expect(r.content[0].text).toBe("hi");
    expect((await t.admin("GET", "activity")).items[0]).toMatchObject({ agent: "oauth", machine: "clientMetadataUrl" in extra ? "Doc App" : "SDK App" });
    await c.close();
  });

  it.each([["dcr", {}], ["cimd", { clientMetadataUrl: DOC }]])("v2 flow across split origins (%s)", async (_n, extra) => {
    const t = await world({ mcpOrigin: MCP });
    const { s, p } = provider({}, extra);
    const url = new URL(`${MCP}/mcp`);
    const tr = new Transport2(url, { authProvider: p, fetch: via(t) });
    await expect(new Client2({ name: "t", version: "1" }).connect(tr)).rejects.toThrow();
    expect(s.url.origin).toBe(ORIGIN);
    const back = await consent(t, s.url);
    expect(back.searchParams.get("iss")).toBe(ORIGIN);
    await tr.finishAuth(back.searchParams);
    t.clock.t += 3601_000;
    const c = new Client2({ name: "t", version: "1" });
    await c.connect(new Transport2(url, { authProvider: p, fetch: via(t) }));
    expect((await c.listTools()).tools).toHaveLength(4);
    await c.close();
    // The token is bound to the MCP host.
    expect((await t.rpc(s.tokens.access_token, "ping")).status).toBe(401);
  });

  it("starts over after revocation", async () => {
    const t = await world();
    const { s, p } = provider();
    const o = { serverUrl: `${ORIGIN}/mcp`, fetchFn: via(t) };
    await auth(p, o);
    await auth(p, { ...o, authorizationCode: (await consent(t, s.url)).searchParams.get("code")! });
    await t.admin("POST", `clients/${(await t.admin("GET", "state")).clients[0].id}/revoke`);
    p.invalidateCredentials = () => void (s.tokens = undefined);
    expect(await auth(p, o)).toBe("REDIRECT");
  });
});

const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const form = async (t: T, path: string, body: Record<string, string>) => {
  const r = await t.handle(new Request(ORIGIN + path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() }));
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const register = async (t: T, more = {}) => (await t.call("POST", "/oauth/register", { client_name: "App", redirect_uris: [CB], token_endpoint_auth_method: "none", ...more })).body;
const query = (id: string, more: Record<string, string> = {}) =>
  new URLSearchParams({ client_id: id, redirect_uri: CB, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", resource: `${ORIGIN}/mcp`, state: "x", ...more }).toString();
async function code(t: T) {
  const { client_id } = await register(t);
  const back = await consent(t, `${ORIGIN}/oauth/authorize?${query(client_id)}`);
  return { grant_type: "authorization_code", client_id, code: back.searchParams.get("code")!, code_verifier: verifier, redirect_uri: CB };
}
async function tokens(t: T) {
  const req = await code(t);
  return { req, ...(await form(t, "/oauth/token", req)).body };
}
const refresh = (t: T, k: any) => form(t, "/oauth/token", { grant_type: "refresh_token", client_id: k.req.client_id, refresh_token: k.refresh_token });

describe("authorization server", () => {
  it("publishes metadata and a challenge", async () => {
    const t = await setup();
    const r = await t.call("POST", "/mcp", {});
    expect(r.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="mcp"`);
    expect((await t.rpc("junk", "ping")).headers.get("www-authenticate")).toContain('error="invalid_token"');
    expect((await t.call("GET", "/api/machine")).headers.get("www-authenticate")).toBe("Bearer");
    for (const p of ["", "/mcp"]) expect((await t.call("GET", `/.well-known/oauth-protected-resource${p}`)).body).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN] });
    expect((await t.call("GET", "/.well-known/oauth-authorization-server")).body).toMatchObject({ issuer: ORIGIN, code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true });
  });

  it("needs no cookie or storage to serve the consent page, and a session to decide", async () => {
    const t = await world();
    const get = vi.spyOn(t.store, "get");
    const q = query(DOC);
    const r = await t.raw("GET", `/oauth/authorize?${q}`, undefined, { "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    await register(t);
    expect(get).not.toHaveBeenCalled();
    expect((await t.call("POST", "/api/admin/oauth/approve", { query: q })).status).toBe(403);
    expect((await t.raw("POST", "/api/admin/oauth/approve", { query: q }, { ...t.adminHeaders, cookie: "" })).status).toBe(401);
    expect(t.fetched).toHaveLength(0);
    const seen = await t.admin("POST", "oauth/describe", { query: q });
    expect(seen).toMatchObject({ name: "Doc App", verified: "app.example.com", redirect: "app.example.com", local: false });
    const back = new URL((await t.admin("POST", "oauth/deny", { query: q, shown: seen.shown })).redirect);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: "access_denied", state: "x", iss: ORIGIN });
  });

  it("validates authorization requests", async () => {
    const t = await world();
    const { client_id } = await register(t);
    for (const bad of [{ redirect_uri: "https://evil.example/cb" }, { code_challenge_method: "plain" }, { code_challenge: "" }, { response_type: "token" }, { resource: "https://evil.example/mcp" }, { client_id: "nkgc_x.y" }, { client_id: "https://127.0.0.1/c" }] as Record<string, string>[])
      await expect(t.admin("POST", "oauth/describe", { query: query(client_id, bad) })).rejects.toMatchObject({ status: 400 });
    const other = await world({}, { client_id: "https://else.example/c" });
    await expect(other.admin("POST", "oauth/describe", { query: query(DOC) })).rejects.toMatchObject({ status: 400 });
  });

  it("limits and checks registrations", async () => {
    for (const u of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "http://example.com/cb", "https://a.example/cb#x", "vbscript:x"]) expect(() => checkRedirect(u)).toThrow();
    for (const u of [CB, "http://localhost:3000/cb", "cursor://anysphere.cursor-mcp/oauth/callback", "com.example.app:/cb"]) expect(checkRedirect(u)).toBe(u);
    expect(redirectAllowed(["http://localhost/callback"], "http://localhost:5555/callback")).toBe(true);
    expect(redirectAllowed(["http://localhost/callback"], "http://localhost:5555/other")).toBe(false);
    expect(redirectAllowed([CB], "https://app.example.com:444/cb")).toBe(false);
    const t = await setup();
    expect((await t.call("POST", "/oauth/register", { redirect_uris: ["http://evil.example"] })).body.error).toBe("invalid_redirect_uri");
    for (let i = 0; i < 9; i++) await register(t);
    expect((await t.call("POST", "/oauth/register", { redirect_uris: [CB] })).status).toBe(429);
  });

  it("enforces PKCE, client binding, expiry and single use", async () => {
    const t = await world();
    const req = await code(t);
    const err = async (more: object) => (await form(t, "/oauth/token", { ...req, ...more })).body.error;
    expect(await err({ code_verifier: "w".repeat(50) })).toBe("invalid_grant");
    expect(await err({ redirect_uri: "https://app.example.com/other" })).toBe("invalid_grant");
    expect(await err({ client_id: (await register(t)).client_id })).toBe("invalid_grant");
    expect(await err({ resource: "https://evil.example/mcp" })).toBe("invalid_target");
    expect(await err({ grant_type: "password" })).toBe("unsupported_grant_type");
    const conf = await register(t, { token_endpoint_auth_method: "client_secret_post" });
    expect(await err({ client_id: conf.client_id, client_secret: "no" })).toBe("invalid_client");
    const ok = (await form(t, "/oauth/token", req)).body;
    expect(ok).toMatchObject({ token_type: "Bearer", expires_in: 3600 });
    for (const s of [ok.access_token, ok.refresh_token, req.code]) expect(t.dump()).not.toContain(s);
    expect((await t.rpc(ok.access_token, "ping")).status).toBe(200);
    expect((await t.rpc(ok.refresh_token, "ping")).status).toBe(401);
    expect(await err({})).toBe("invalid_grant");
    expect((await t.rpc(ok.access_token, "ping")).status).toBe(401);
    const late = await code(t);
    t.clock.t += 121_000;
    expect((await form(t, "/oauth/token", late)).body.error).toBe("invalid_grant");
  });

  it("rotates refresh tokens and revokes the family on reuse", async () => {
    const t = await world();
    const a = await tokens(t);
    expect((await t.invoke(a.access_token, "delete_file", { name: "x" })).text).toContain("Approval required");
    await t.admin("POST", `approvals/${(await t.admin("GET", "state")).approvals[0].id}/approve`);
    t.clock.t += 1000;
    const b = { ...(await refresh(t, a)).body, req: a.req };
    expect(b.refresh_token).not.toBe(a.refresh_token);
    // Approvals survive rotation.
    expect((await t.invoke(b.access_token, "delete_file", { name: "x" })).isError).toBe(false);
    const c = { ...(await refresh(t, b)).body, req: a.req };
    expect((await refresh(t, a)).body.error).toBe("invalid_grant");
    expect((await t.rpc(c.access_token, "ping")).status).toBe(401);
    expect((await refresh(t, c)).body.error).toBe("invalid_grant");
    expect((await t.admin("GET", "state")).clients).toEqual([]);
  });

  it("refuses expired access tokens without storage and expired refresh tokens", async () => {
    const t = await world();
    const a = await tokens(t);
    t.clock.t += 3600_000;
    const get = vi.spyOn(t.store, "get");
    expect((await t.rpc(a.access_token, "ping")).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
    t.clock.t += 31 * 86400_000;
    expect((await refresh(t, a)).body.error).toBe("invalid_grant");
  });

  it("revokes through RFC 7009 and manages clients", async () => {
    const t = await world();
    const a = await tokens(t);
    const [c] = (await t.admin("GET", "state")).clients;
    expect(c).toMatchObject({ name: "App", profile: "development", redirect: "app.example.com" });
    await t.admin("PATCH", `clients/${c.id}`, { overrides: { drive: { access: "none" } } });
    expect((await t.invoke(a.access_token, "list_files")).isError).toBe(true);
    await t.admin("DELETE", "profiles/development");
    expect((await t.admin("GET", "state")).clients[0]).toMatchObject({ profile: null, overrides: {} });
    const stranger = (await register(t)).client_id;
    expect((await form(t, "/oauth/revoke", { client_id: stranger, token: a.refresh_token })).status).toBe(200);
    expect((await t.rpc(a.access_token, "ping")).status).toBe(200);
    expect((await form(t, "/oauth/revoke", { client_id: a.req.client_id, token: a.refresh_token })).status).toBe(200);
    expect((await t.rpc(a.access_token, "ping")).status).toBe(401);
    expect((await form(t, "/oauth/revoke", { client_id: a.req.client_id, token: "junk" })).status).toBe(200);
  });
});
