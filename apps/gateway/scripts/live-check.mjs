// End-to-end check of a deployed gateway. Adds a temporary connector, profile, machine and
// OAuth app, and removes them again. The password (GATEWAY_PASSWORD) or owner key
// (GATEWAY_ADMIN_PASSWORD) comes from stdin.
//   <password> | node scripts/live-check.mjs <dashboard origin> [mcp origin] [nikothine cli]
// Without a CLI path, the checks that pair a machine are skipped.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const [O, M = O, CLI] = process.argv.slice(2);
if (!O) { console.error("Usage: <password> | node scripts/live-check.mjs <dashboard origin> [mcp origin] [nikothine cli]"); process.exit(2); }
const password = readFileSync(0, "utf8").replace(/\r?\n$/, "");
const tag = "live-check-" + randomBytes(3).toString("hex");
const h = { origin: O, "content-type": "application/json" };
const login = await fetch(O + "/api/admin/login", { method: "POST", headers: h, body: JSON.stringify({ password }) });
assert.equal(login.status, 200, "login");
h.cookie = login.headers.get("set-cookie").split(";")[0];
h["x-csrf-token"] = (await login.json()).csrf;
const admin = async (m, p, b) => {
  const res = await fetch(`${O}/api/admin/${p}`, { method: m, headers: h, body: m === "GET" ? undefined : JSON.stringify(b ?? {}) });
  const d = await res.json();
  if (!res.ok) throw new Error(`${m} ${p}: ${res.status} ${d.message}`);
  return d;
};
const state = () => admin("GET", "state");
const home = mkdtempSync(join(tmpdir(), "nkg-"));
mkdirSync(join(home, ".codex"));
const env = { HOME: home, PATH: "/usr/bin:/bin" };
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));
// Other instances may reuse control state for up to 3 seconds.
const settle = () => sleep(3500);
const run = (args) => new Promise((ok) => {
  const c = spawn(CLI, args, { env });
  let out = "";
  c.stdout.on("data", (d) => (out += d));
  c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => ok({ code, out }));
  c.stdin.end();
});
const init = { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "live-check", version: "1" } } };
const callMsg = (name, args) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
const mcp = (agent, name, args = {}) => new Promise((ok, no) => {
  const c = spawn(CLI, ["gateway", "serve", "--agent", agent], { env });
  let buf = "";
  const t = setTimeout(() => { c.kill(); no(new Error("timeout")); }, 70000);
  c.stdout.on("data", (d) => {
    buf += d;
    for (const l of buf.split("\n").slice(0, -1)) {
      const m = JSON.parse(l);
      if (m.id === 1 || m.error) { clearTimeout(t); c.stdin.end(); ok(m); }
    }
  });
  c.on("close", () => { clearTimeout(t); no(new Error("bridge closed: " + buf.slice(0, 200))); });
  c.stdin.write([init, callMsg(name, args)].map((m) => JSON.stringify(m)).join("\n") + "\n");
});
const good = (m) => !!m.result && !m.result.isError;
const text = (m) => m.result?.content?.[0]?.text ?? JSON.stringify(m.error);
const pass = (s) => console.log("ok  " + s);
const cleanup = [];

try {
  const root = await fetch(M + "/", { redirect: "manual" });
  if (M !== O) { assert.ok(root.headers.get("location")?.startsWith(O)); pass("MCP host redirects to the dashboard"); }

  // One-time sign-in link, minted on the MCP host and redeemed on the dashboard.
  const post = (url, body, headers = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const mint = (body, headers) => post(M + "/api/owner/link", body, headers);
  const redeem = (ticket) => post(O + "/api/admin/signin", { ticket }, { origin: O });
  const before = await state();
  const minted = before.signIn?.ownerKey === false ? null : await mint({ key: password, next: "/pair?code=ABCD-EFGH" });
  if (!minted || (minted.status === 401 && before.signIn?.password)) {
    const r = minted ?? (await mint({ key: password }));
    assert.equal(r.status, 401, "a password can't mint sign-in links");
    pass("password sign-in works and can't mint links");
  } else {
  assert.equal(minted.status, 200, "minting a sign-in link needs the owner key and gateway 1.0 or later");
  const link = await minted.json();
  assert.equal(link.expires_in, 60);
  assert.ok(link.url.startsWith(O + "/signin#"), "sign-in link is on the dashboard origin");
  for (const o of [O, M]) assert.ok(link.origins?.includes(new URL(o).origin), `origins lists ${o}`);
  assert.equal((await fetch(O + "/signin")).status, 200);
  const ticket = new URL(link.url).hash.slice(1);
  const tries = await Promise.all([redeem(ticket), redeem(ticket)]);
  assert.deepEqual(tries.map((r) => r.status).sort(), [200, 401], "a ticket works once");
  const won = tries.find((r) => r.status === 200);
  const session = await won.json();
  assert.equal(session.next, "/pair?code=ABCD-EFGH");
  const viaLink = { cookie: won.headers.get("set-cookie").split(";")[0] };
  assert.equal((await fetch(O + "/api/admin/account", { headers: viaLink })).status, 200);
  assert.equal((await mint({ key: password, next: "//example.com" })).status, 400);
  assert.equal((await mint({}, { authorization: "Bearer nkg_m_invalid" })).status, 401);
  pass("sign-in link works once");
  }

  if (before.callback) {
    assert.equal((await admin("POST", "detect", { url: "https://mcp.deepwiki.com/mcp" })).kind, "none");
    const found = await admin("POST", "detect", { url: "https://mcp.notion.com/mcp" });
    assert.deepEqual([found.kind, found.manual], ["oauth", false]);
    assert.equal((await fetch(before.callback)).status, 200);
    pass("upstream OAuth discovery");
  }
  for (const c of before.connectors) if (c.status === "needs_auth" && c.auth.kind === "vercel-connect") {
    const { url } = await admin("POST", `connectors/${c.id}/authorize`);
    await admin("POST", `connectors/${c.id}/refresh`);
    pass(`${c.name}: sign-in starts at ${new URL(url).host}`);
  }

  const dw = await admin("POST", "connectors", { catalog: "deepwiki", name: tag, auth: { kind: "none" } });
  cleanup.push(() => admin("DELETE", "connectors/" + dw.id));
  assert.equal(dw.status, "connected");
  const grant = (g) => ({ [dw.id]: { access: "read", ...g } });
  const p = await admin("POST", "profiles", { name: tag, grants: grant({ limits: { repoName: ["facebook/react"] } }) });
  cleanup.push(() => admin("DELETE", "profiles/" + p.id));

  if (CLI) {
  const conn = run(["gateway", "connect", M, "--name", tag, "--no-open"]);
  let pr;
  for (let i = 0; i < 20 && !pr; i++) { await sleep(1000); pr = (await state()).pairings.find((x) => x.machine === tag); }
  await admin("POST", `pairings/${pr.id}/approve`, { agents: { codex: p.id } });
  const c = await conn;
  assert.equal(c.code, 0, c.out);
  cleanup.push(() => run(["gateway", "disconnect"]));
  pass("paired");

  const call = (agent, repoName) => mcp(agent, "call_tool", { connector: dw.id, tool: "read_wiki_structure", arguments: { repoName } });
  const [x, y] = await Promise.all([call("codex", "facebook/react"), call("codex", "facebook/react")]);
  assert.ok(good(x) && good(y), text(x));
  pass("concurrent calls");
  assert.match(text(await call("codex", "vuejs/core")), /Blocked by the gateway/);
  pass("resource limit enforced");

  const add = await run(["gateway", "add", "claude", "--no-open", "--no-wait"]);
  assert.equal(add.code, 0, add.out);
  const req = (await state()).requests.find((r) => r.machine === tag);
  await admin("POST", `machines/${req.machineId}/agents/claude/approve`, { request: req.id, profile: p.id });
  await run(["gateway", "status"]);
  await settle();
  assert.ok(good(await mcp("claude", "list_connectors")));
  pass("agent added later");

  const cur = (await state()).profiles.find((q) => q.id === p.id);
  await admin("PATCH", "profiles/" + p.id, { rev: cur.rev, grants: grant({ tools: { read_wiki_structure: "approve" } }) });
  await settle();
  assert.match(text(await call("codex", "facebook/react")), /Approval required/);
  const ap = (await state()).approvals.find((q) => q.status === "pending" && q.machine === tag);
  await admin("POST", `approvals/${ap.id}/approve`);
  assert.ok(good(await call("codex", "facebook/react")));
  pass("approval");
  await admin("POST", `machines/${req.machineId}/agents/claude/revoke`);
  await settle();
  assert.ok(!good(await mcp("claude", "list_connectors")));
  pass("agent revoked");
  } else console.log("skip pairing checks (no nikothine CLI given)");

  // Standard OAuth, as a hosted client does it.
  const challenge = await fetch(M + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(init) });
  assert.equal(challenge.status, 401);
  const meta = await (await fetch(/resource_metadata="([^"]+)"/.exec(challenge.headers.get("www-authenticate"))[1])).json();
  const as = await (await fetch(meta.authorization_servers[0] + "/.well-known/oauth-authorization-server")).json();
  const cb = "https://example.com/callback";
  const reg = await (await fetch(as.registration_endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: tag, redirect_uris: [cb], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) })).json();
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: cb, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state: "s", resource: meta.resource }).toString();
  assert.equal((await fetch(`${as.authorization_endpoint}?${query}`)).status, 200);
  const { shown } = await admin("POST", "oauth/describe", { query });
  const { redirect } = await admin("POST", "oauth/approve", { query, shown, profile: p.id });
  const token = async (f) => (await fetch(as.token_endpoint, { method: "POST", body: new URLSearchParams({ client_id: reg.client_id, resource: meta.resource, ...f }) })).json();
  let tok = await token({ grant_type: "authorization_code", code: new URL(redirect).searchParams.get("code"), redirect_uri: cb, code_verifier: verifier });
  tok = await token({ grant_type: "refresh_token", refresh_token: tok.refresh_token });
  const rpc = (b) => fetch(meta.resource, { method: "POST", headers: { authorization: `Bearer ${tok.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(b) });
  assert.equal((await rpc(init)).status, 200);
  assert.ok(good(await (await rpc(callMsg("list_connectors", {}))).json()));
  await admin("PATCH", "profiles/" + p.id, { rev: (await state()).profiles.find((q) => q.id === p.id).rev, grants: grant({}) });
  if (CLI) await settle();
  const used = await (await rpc(callMsg("call_tool", { connector: dw.id, tool: "read_wiki_structure", arguments: { repoName: "facebook/react" } }))).json();
  assert.ok(good(used), text(used));
  pass("OAuth sign-in, refresh and call");
  const client = (await state()).clients.find((k) => k.name === tag);
  await admin("POST", `clients/${client.id}/revoke`);
  let after = (await rpc(init)).status;
  for (let i = 0; i < 6 && after !== 401; i++) { await sleep(1000); after = (await rpc(init)).status; }
  assert.equal(after, 401);
  pass("OAuth app revoked");
} finally {
  for (const f of cleanup.reverse()) await f().catch((e) => console.log("cleanup: " + e.message));
  await admin("POST", "logout");
  rmSync(home, { recursive: true, force: true });
}
