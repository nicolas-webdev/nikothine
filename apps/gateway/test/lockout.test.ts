import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DEVICE_BUDGET, DEVICE_TTL, GUESS_BUDGET } from "../src/account";
import { createApp, type Handler } from "../src/app";
import { loadServerConfig } from "../src/config";
import { MOCK_URL, mockUpstream } from "../src/mock";
import { mockAuth } from "../src/mock-oauth";
import { nodeHandler, proxyList } from "../src/node";
import { network } from "../src/records";
import { startServer, unlockServer } from "../src/selfhost";
import { MemoryStore } from "../src/store";
import { ORIGIN, SECRET, fakeConnect, setup } from "./helpers";

const PW = "violet harbor lantern";
const cheap = { scrypt: { N: 64, r: 8, p: 1 } };
const J = { origin: ORIGIN, "content-type": "application/json" };
const root = fileURLToPath(new URL("..", import.meta.url));
const read = (f: string) => readFileSync(join(root, f), "utf8");
const dirs: string[] = [];
const tmp = () => (dirs.push(mkdtempSync(join(tmpdir(), "nkg-lock-"))), dirs.at(-1)!);
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function world(extra: object = {}) {
  const clock = { t: Date.parse("2027-01-01T00:00:00Z") };
  const opts = { origin: ORIGIN, secret: SECRET, password: PW, store: new MemoryStore(), transport: async () => new Response(""), connect: fakeConnect().provider, now: () => clock.t, ...cheap, ...extra };
  return { ...createApp(opts), opts, clock };
}

async function login(handle: Handler, password: string, ip = "1.1.1.1", cookie = "") {
  const r = await handle(new Request(`${ORIGIN}/api/admin/login`, { method: "POST", headers: { ...J, ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ password }) }), ip);
  const all = r.headers.getSetCookie();
  const raw = all.find((c) => c.includes("nkg_device=")) ?? "";
  return { status: r.status, body: await r.json(), raw, device: raw.split(";")[0]!, session: all[0]?.split(";")[0] ?? "" };
}

const exhaust = (w: ReturnType<typeof world>) => w.gateway.control.update((c) => void (c.owner!.guesses = { "86400000:*": { start: w.clock.t, count: GUESS_BUDGET.perDay } }));

describe("known browsers", () => {
  it("get in while strangers have exhausted the shared budget", async () => {
    const w = world();
    const first = await login(w.handle, PW);
    expect(first.raw).toMatch(/^__Host-nkg_device=.+HttpOnly; Secure; SameSite=Strict; Max-Age=15552000$/);
    expect(first.body.passkey).toBe(true);
    // The device cookie is not a session.
    expect((await w.handle(new Request(`${ORIGIN}/api/admin/session`, { headers: { cookie: first.device } }))).status).toBe(401);
    await w.handle(new Request(`${ORIGIN}/api/admin/logout`, { method: "POST", headers: { ...J, cookie: first.session, "x-csrf-token": first.body.csrf } }));
    await exhaust(w);
    const other = createApp(w.opts).handle;
    expect((await login(other, PW, "7.7.7.7")).status).toBe(429);
    const again = await login(other, PW, "1.1.1.1", first.device);
    expect(again.status).toBe(200);
    expect(again.device.split("~")[0]).toBe(first.device.split("~")[0]);
  });

  it("have a budget of their own", async () => {
    const w = world();
    const a = await login(w.handle, PW), b = await login(w.handle, PW);
    for (let i = 0; i < DEVICE_BUDGET.perIp; i++) expect((await login(createApp(w.opts).handle, "wrong guess here", `3.3.3.${i}`, a.device)).status).toBe(401);
    expect((await login(createApp(w.opts).handle, PW, "4.4.4.4", a.device)).status).toBe(429);
    expect((await login(w.handle, PW, "4.4.4.4", b.device)).status).toBe(200);
    expect((await login(w.handle, PW, "4.4.4.4")).status).toBe(200);
  });

  it("stop counting when forged, expired or issued under another password", async () => {
    const w = world();
    const { device } = await login(w.handle, PW);
    await exhaust(w);
    const forged = device.replace(/=(.)/, (_m, c) => `=${c === "A" ? "B" : "A"}`);
    expect((await login(w.handle, PW, "5.5.5.5", forged)).status).toBe(429);
    const next = world({ store: w.opts.store, password: "copper meadow signal" });
    await login(next.handle, "copper meadow signal");
    await exhaust(next);
    expect((await login(next.handle, "copper meadow signal", "5.5.5.5", device)).status).toBe(429);
    w.clock.t += DEVICE_TTL * 1000;
    await login(w.handle, "wrong guess here");
    await exhaust(w);
    expect((await login(w.handle, PW, "5.5.5.6", device)).status).toBe(429);
  });

  it("aren't asked for a passkey twice", async () => {
    const w = world();
    await w.gateway.control.update((c) => w.gateway.account.seed(c, [{ id: "pk", credentialId: "x", name: "k", rpId: "gw.example.com", alg: -7, jwk: { kty: "EC" }, counter: 0, synced: true, createdAt: "", usedAt: null }]));
    expect((await login(w.handle, PW)).body.passkey).toBeUndefined();
  });

  it("groups IPv6 guesses by /48", async () => {
    expect(network("2001:db8:1:100::1", 48)).toBe(network("2001:db8:1:ff00::1", 48));
    expect(network("2001:db8:1:12ff::1", 56)).toBe(network("2001:db8:1:1200::1", 56));
    expect(network("2001:db8:1::1", 48)).not.toBe(network("2001:db8:2::1", 48));
    const w = world();
    for (let i = 0; i < GUESS_BUDGET.perIp; i++) expect((await login(w.handle, "wrong guess here", `2001:db8:1:${i}00::1`)).status).toBe(401);
    expect((await login(w.handle, PW, "2001:db8:1:ff00::1")).status).toBe(429);
    expect((await login(w.handle, PW, "2001:db8:2::1")).status).toBe(200);
  });
});

describe("self-hosting", () => {
  const post = (port: number, password: string, ip = "9.9.9.9") =>
    fetch(`http://127.0.0.1:${port}/api/admin/login`, { method: "POST", headers: { ...J, "x-forwarded-for": ip }, body: JSON.stringify({ password }) });

  it("unlocks a running server", async () => {
    const env = { GATEWAY_ORIGIN: ORIGIN, GATEWAY_PASSWORD: PW, GATEWAY_DATA_DIR: tmp(), GATEWAY_TRUST_PROXY: "1" };
    await expect(unlockServer(env)).rejects.toThrow(/No gateway data/);
    const s = await startServer(env, { js: "", css: "" }, { port: 0, extra: cheap });
    try {
      expect(await unlockServer(env)).toBe(false);
      const ok = await post(s.port, PW);
      expect(ok.headers.getSetCookie()).toHaveLength(2);
      for (let i = 0; i < 9; i++) await post(s.port, "wrong guess here");
      expect((await post(s.port, PW)).status).toBe(429);
      expect(await unlockServer(env)).toBe(true);
      expect((await post(s.port, PW)).status).toBe(200);
      for (let i = 0; i < 6; i++) await post(s.port, "wrong guess here", "8.8.8.8");
      await unlockServer(env);
      expect((await post(s.port, PW, "8.8.8.8")).status).toBe(200);
    } finally {
      await s.stop();
    }
  });

  it("listens on loopback and trusts forwarded headers only from proxies", async () => {
    const c = loadServerConfig({ GATEWAY_ORIGIN: ORIGIN, GATEWAY_PASSWORD: PW });
    expect(c.host).toBe("127.0.0.1");
    const from = proxyList(c.proxyFrom);
    expect([from("127.0.0.1"), from("::1"), from("::ffff:127.0.0.1"), from("203.0.113.9"), from("unknown")]).toEqual([true, true, true, false, false]);
    expect(proxyList("10.1.0.0/16")("10.1.2.3")).toBe(true);
    for (const bad of ["nope", "10.0.0.0/40", "10.0.0.0/x"]) expect(() => proxyList(bad)).toThrow();
    await expect(startServer({ GATEWAY_ORIGIN: ORIGIN, GATEWAY_PASSWORD: PW, GATEWAY_TRUSTED_PROXIES: "nope" }, { js: "", css: "" })).rejects.toThrow(/GATEWAY_TRUSTED_PROXIES/);

    const seen = async (list: string) => {
      const srv = http.createServer(nodeHandler(async (_r, ip) => new Response(ip), { origin: ORIGIN, trustProxy: false, proxies: 1, proxyFrom: proxyList(list) }));
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
      const { port } = srv.address() as { port: number };
      const out = await (await fetch(`http://127.0.0.1:${port}/`, { headers: { "x-forwarded-for": "6.6.6.6" } })).text();
      srv.close();
      return out;
    };
    expect(await seen("127.0.0.1")).toBe("6.6.6.6");
    expect(await seen("10.0.0.1")).toBe("127.0.0.1");
    expect(read("README.md")).toContain("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for");
    expect(read("README.md")).toContain("HOST=127.0.0.1");
  });

  it("passes every credential variable through compose", () => {
    const compose = read("compose.yaml");
    const names = new Set([...read("src/config.ts").matchAll(/env\.(GATEWAY_(?:PASSWORD|ADMIN_PASSWORD|SECRET|ORIGIN|MCP_ORIGIN))\b/g)].map((m) => m[1]!));
    expect(names.size).toBe(5);
    for (const n of names) expect(compose, n).toMatch(new RegExp(`^\\s+${n}: \\S`, "m"));
    for (const n of ["GATEWAY_SECRET", "GATEWAY_ADMIN_PASSWORD"]) {
      expect(compose).toContain(`${n}: \${${n}:-}`);
      expect(read(".env.example")).toContain(n);
    }
    expect(loadServerConfig({ GATEWAY_ORIGIN: ORIGIN, GATEWAY_PASSWORD: PW, GATEWAY_SECRET: "", GATEWAY_ADMIN_PASSWORD: "", GATEWAY_MCP_ORIGIN: "" }).secret).toBeUndefined();
  });
});

describe("temporary refresh failures", () => {
  async function connected() {
    const up = mockUpstream();
    const as = mockAuth();
    const fail = { reply: null as null | (() => Response) };
    const guarded = as.guard(up.transport);
    const t = await setup({}, { transport: async (url, init) => (fail.reply && url.endsWith("/token") ? fail.reply() : guarded(url, init)) });
    const made = await t.admin("POST", "connectors", { name: "drive", url: MOCK_URL, auth: { kind: "oauth" }, signin: true, grants: { development: "read" } });
    await t.admin("POST", "callback", { query: as.approve(made.signinUrl).search.slice(1) });
    const tok = (await t.pair()).agents.claude;
    const status = async () => (await t.admin("GET", "state")).connectors[0].status;
    return { t, as, fail, status, call: () => t.invoke(tok, "list_files") };
  }

  it("keep the connector when a rejected token can't be renewed yet", async () => {
    const w = await connected();
    w.t.clock.t += 60_000;
    w.as.state.access.clear();
    w.as.state.failToken = { status: 503, error: "down" };
    expect((await w.call()).text).toContain("couldn't renew");
    expect(await w.status()).toBe("connected");
    w.as.state.failToken = null;
    expect((await w.call()).isError).toBe(false);
  });

  it("do the same when joining an early renewal", async () => {
    const w = await connected();
    const c = (await w.t.gateway.control.read()).connectors[0]!;
    const old = await w.t.gateway.grants.token(c);
    w.t.clock.t += 3570_000;
    w.as.state.failToken = { status: 503, error: "down" };
    const [early, late] = await Promise.allSettled([w.t.gateway.grants.token(c), w.t.gateway.grants.token(c, old)]);
    expect(early).toEqual({ status: "fulfilled", value: old });
    expect(late).toMatchObject({ status: "rejected", reason: { status: "error" } });
  });

  it("erase the grant only on a definitive error", async () => {
    const w = await connected();
    w.t.clock.t += 3700_000;
    for (const reply of [
      () => new Response("<html>blocked</html>", { status: 403, headers: { "content-type": "text/html" } }),
      () => new Response(null, { status: 302, headers: { location: "https://auth.example.com/x" } }),
      () => Response.json({ message: "nope" }, { status: 404 }),
      () => Response.json({ error: "invalid_request" }, { status: 400 }),
    ]) {
      w.fail.reply = reply;
      expect((await w.call()).text).toContain("couldn't renew");
      expect(await w.status()).toBe("connected");
    }
    w.fail.reply = () => Response.json({ error: "invalid_client" }, { status: 401 });
    expect((await w.call()).text).toContain("reconnect");
    expect(await w.status()).toBe("needs_auth");
  });
});
