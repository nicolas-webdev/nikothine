import { describe, expect, it, vi } from "vitest";
import { GUESS_BUDGET } from "../src/account";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { SCRYPT, checkPassword, hashPassword } from "../src/crypto";
import type { GatewayOptions } from "../src/gateway";
import { safeNext, takeTicket } from "../src/paths";
import { decodeCbor, relyingParty } from "../src/webauthn";
import { authenticator, cbor, type Tweak } from "./authenticator";
import { ORIGIN, PASSWORD, SECRET, setup } from "./helpers";

const MINE = "violet harbor lantern";
const cheap = { scrypt: { N: 1024, r: 8, p: 1 } };
const J = { origin: ORIGIN, "content-type": "application/json" };

async function world(extra: Partial<GatewayOptions> = {}) {
  const t = await setup({}, { ...cheap, ...extra });
  const post = async (path: string, body: unknown = {}, ip = "1.1.1.1", handle = t.handle) => {
    const r = await handle(new Request(`${ORIGIN}/api/admin/${path}`, { method: "POST", headers: J, body: JSON.stringify(body) }), ip);
    return { status: r.status, body: await r.json(), cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  const mint = async (next?: unknown) => {
    const r = await t.call("POST", "/api/owner/link", { key: PASSWORD, ...(next === undefined ? {} : { next }) });
    expect(r.status).toBe(200);
    return new URL(r.body.url).hash.slice(1);
  };
  const alive = async (cookie: string) => (await t.raw("GET", "/api/admin/session", undefined, { cookie })).status === 200;
  const as = (s: { cookie: string; body: any }) => async (method: string, path: string, body: unknown = {}) => {
    const r = await t.raw(method, `/api/admin/${path}`, method === "GET" ? undefined : body, { ...J, cookie: s.cookie, "x-csrf-token": s.body.csrf });
    return { status: r.status, body: await r.json(), cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "" };
  };
  const register = async (a = authenticator(ORIGIN), tweak: Tweak = {}) => {
    const o = await t.admin("POST", "account/passkeys/options");
    return t.admin("POST", "account/passkeys", { name: "Mac", credential: a.create(o, tweak) });
  };
  const use = async (a: ReturnType<typeof authenticator>, tweak: Tweak = {}) => post("passkey/login", { credential: a.get((await post("passkey/options")).body, tweak) });
  return { ...t, post, mint, alive, as, register, use };
}

describe("sign-in links", () => {
  it("mints a one-time link and exchanges it for a session", async () => {
    const t = await world();
    const r = await t.call("POST", "/api/owner/link", { key: PASSWORD, next: "/pair?code=ABCD-EFGH" });
    expect(r.body.expires_in).toBe(60);
    expect(r.body.url).toMatch(new RegExp(`^${ORIGIN}/signin#[A-Za-z0-9_-]+$`));
    const ticket = r.body.url.split("#")[1];
    expect(t.dump()).not.toContain(ticket);
    expect((await t.raw("GET", "/signin")).status).toBe(200);
    const s = await t.post("signin", { ticket });
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ next: "/pair?code=ABCD-EFGH", setup: true });
    expect(await t.alive(s.cookie)).toBe(true);
    expect((await t.post("signin", { ticket })).status).toBe(401);
  });

  it("lets only one of several concurrent exchanges win", async () => {
    const t = await world();
    const ticket = await t.mint();
    const other = createApp(t.opts).handle;
    const all = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => t.post("signin", { ticket }, "1.1.1.1", i % 2 ? other : t.handle)));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.status === 401)).toHaveLength(5);
  });

  it("expires after 60 seconds and refuses forgeries without reading storage", async () => {
    const t = await world();
    const a = await t.mint(), b = await t.mint();
    t.clock.t += 59_000;
    expect((await t.post("signin", { ticket: a })).body.next).toBe("/");
    t.clock.t += 1_000;
    const get = vi.spyOn(t.store, "get");
    for (const ticket of [b, "x", "A".repeat(95), `${b.slice(0, 50)}zz${b.slice(52)}`, 5]) expect((await t.post("signin", { ticket })).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });

  it("voids links on sign-out and requires the same origin", async () => {
    const t = await world();
    const ticket = await t.mint();
    expect((await t.raw("POST", "/api/admin/signin", { ticket }, { ...J, origin: "https://evil.example" })).status).toBe(403);
    await t.admin("POST", "logout");
    expect((await t.post("signin", { ticket })).status).toBe(401);
  });

  it("accepts only the owner key", async () => {
    const t = await world();
    const m = await t.pair();
    await t.admin("PUT", "account/password", { password: MINE });
    for (const key of ["nope", MINE, m.machine_token, m.agents.claude, undefined]) {
      const r = await t.call("POST", "/api/owner/link", { key });
      expect([r.status, r.body.error]).toEqual([401, "unauthorized"]);
    }
    for (const tok of [m.machine_token, m.agents.claude]) {
      expect((await t.call("POST", "/api/owner/link", {}, tok)).status).toBe(401);
      expect((await t.call("POST", "/api/owner/link", { key: PASSWORD }, tok)).status).toBe(401);
    }
    expect((await t.raw("POST", "/api/owner/link", {}, t.adminHeaders)).status).toBe(401);
    expect((await t.raw("POST", "/api/owner/link", { key: PASSWORD }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await t.call("GET", "/api/owner/link")).status).toBe(405);
  });

  it("shares the login rate limit", async () => {
    const t = await world();
    const link = (key: string) => t.raw("POST", "/api/owner/link", { key }, {}, "7.7.7.7");
    for (let i = 0; i < 4; i++) expect((await link("nope")).status).toBe(401);
    for (let i = 0; i < 4; i++) expect((await t.post("login", { password: "nope" }, "7.7.7.7")).status).toBe(401);
    expect((await link(PASSWORD)).status).toBe(429);
    expect((await t.post("login", { password: PASSWORD }, "7.7.7.7")).status).toBe(429);
  });

  it("restricts next to dashboard pages", async () => {
    const t = await world();
    for (const p of ["/", "/approvals", "/account", "/connectors", "/profiles", "/machines", "/activity", "/pair", "/pair?code=ABCD-EFGH"]) expect(safeNext(p)).toBe(p);
    expect(safeNext("/approvals/")).toBe("/approvals");
    expect(safeNext("/pair?code=abcd-efgh")).toBe("/pair?code=ABCD-EFGH");
    for (const p of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/signin", "/oauth/authorize?x=1", "/api/admin/state", "/approvals?x=1", "/pair?code=ABCD-EFGH&x=1", "/pair?code=<script>", "/../approvals", "/approvals\n", "", 3, {}]) {
      expect(safeNext(p)).toBeNull();
      expect((await t.call("POST", "/api/owner/link", { key: PASSWORD, next: p })).status).toBe(400);
    }
  });

  it("works across split origins", async () => {
    const MCP = "https://mcp.gw.example.com";
    const t = await world({ mcpOrigin: MCP });
    const at = (o: string, path: string, body?: unknown) => t.handle(new Request(o + path, body ? { method: "POST", headers: { origin: o, "content-type": "application/json" }, body: JSON.stringify(body) } : {}));
    const { url } = await (await at(MCP, "/api/owner/link", { key: PASSWORD, next: "/approvals" })).json();
    expect(url.startsWith(`${ORIGIN}/signin#`)).toBe(true);
    expect((await at(MCP, "/signin")).headers.get("location")).toBe(`${ORIGIN}/signin`);
    const ticket = url.split("#")[1];
    expect((await at(MCP, "/api/admin/signin", { ticket })).status).toBe(401);
    expect((await at(ORIGIN, "/api/admin/signin", { ticket })).status).toBe(200);
  });

  it("lists the origins it serves", async () => {
    const MCP = "https://mcp.gw.example.com";
    const env = { GATEWAY_ADMIN_PASSWORD: PASSWORD, GATEWAY_SECRET: SECRET, BLOB_STORE_ID: "s", VERCEL_ENV: "production", GATEWAY_ORIGIN: ORIGIN, GATEWAY_MCP_ORIGIN: MCP, VERCEL_PROJECT_PRODUCTION_URL: "gw.example.com", VERCEL_URL: "gw-abc.vercel.app", VERCEL_BRANCH_URL: "gw-git-main.vercel.app" };
    const t = await world(loadConfig(env));
    const ask = async (o: string, key = PASSWORD) => (await t.handle(new Request(`${o}/api/owner/link`, { method: "POST", body: JSON.stringify({ key }) }))).json();
    const all = [ORIGIN, MCP, "https://gw-abc.vercel.app", "https://gw-git-main.vercel.app"];
    expect((await ask(ORIGIN)).origins).toEqual(all);
    expect((await ask("https://other.example.com")).origins).toEqual([ORIGIN, MCP, "https://other.example.com", ...all.slice(2)]);
    expect((await ask(ORIGIN, "nope")).origins).toBeUndefined();
    expect(loadConfig({ ...env, VERCEL_URL: "evil.example/x", VERCEL_BRANCH_URL: "" }).aliases).toEqual([ORIGIN]);
    const plain = await world();
    expect((await plain.call("POST", "/api/owner/link", { key: PASSWORD })).body.origins).toEqual([ORIGIN]);
  });

  it("strips the ticket from history", () => {
    const replaceState = vi.fn();
    expect(takeTicket({ pathname: "/signin", hash: "#abc" }, { replaceState })).toBe("abc");
    expect(replaceState).toHaveBeenCalledWith(null, "", "/signin");
    expect(takeTicket({ pathname: "/signin", hash: "" }, { replaceState })).toBeNull();
    expect(takeTicket({ pathname: "/approvals", hash: "#abc" }, { replaceState })).toBeNull();
    expect(replaceState).toHaveBeenCalledTimes(1);
  });
});

describe("personal password", () => {
  it("sets, changes and removes it", async () => {
    const t = await world();
    for (const password of ["short", "aaaaaaaaaaaaaaaa", "password1234", "123456789012", PASSWORD, SECRET]) await expect(t.admin("PUT", "account/password", { password })).rejects.toThrow();
    await t.admin("PUT", "account/password", { password: MINE });
    expect(t.dump()).not.toContain(MINE);
    expect(t.dump()).toContain("scrypt$");
    expect(JSON.stringify(await t.admin("GET", "account"))).not.toContain("scrypt");
    expect((await t.admin("GET", "state")).account).toEqual({ passkeys: 0, password: true });
    expect((await t.post("signin", { ticket: await t.mint() })).body.setup).toBe(false);

    const s = await t.post("login", { password: MINE });
    expect(s.status).toBe(200);
    expect((await t.post("login", { password: PASSWORD })).status).toBe(200);
    const changed = await t.as(s)("PUT", "account/password", { password: "another long phrase" });
    expect(changed.status).toBe(200);
    expect(await t.alive(t.adminHeaders.cookie)).toBe(false);
    expect(await t.alive(changed.cookie)).toBe(true);
    expect((await t.post("login", { password: MINE })).status).toBe(401);
    expect((await t.post("login", { password: "another long phrase" })).status).toBe(200);
    const gone = await t.as(changed)("DELETE", "account/password");
    expect(gone.body.password).toBeNull();
    expect((await t.post("login", { password: "another long phrase" })).status).toBe(401);
  });

  it("hashes with a strong scrypt setting", async () => {
    expect(SCRYPT.N * SCRYPT.r * SCRYPT.p).toBeGreaterThanOrEqual(2 ** 17 * 8);
    const h = await hashPassword("pw", cheap.scrypt);
    expect(await checkPassword("pw", h)).toBe(true);
    expect(await checkPassword("px", h)).toBe(false);
    expect(await checkPassword("pw", "scrypt$99999999$8$1$a$b")).toBe(false);
  });

  it("limits guesses per IP across instances, and keeps recovery open", async () => {
    const t = await world();
    await t.admin("PUT", "account/password", { password: MINE });
    for (let i = 0; i < GUESS_BUDGET.perIp; i++) expect((await t.post("login", { password: `wrong guess number ${i}` }, "5.5.5.5", createApp(t.opts).handle)).status).toBe(401);
    const fresh = createApp(t.opts).handle;
    expect((await t.post("login", { password: MINE }, "5.5.5.5", fresh)).status).toBe(429);
    expect((await t.post("login", { password: PASSWORD }, "5.5.5.5", fresh)).status).toBe(200);
    expect((await t.post("login", { password: MINE }, "6.6.6.6", fresh)).status).toBe(200);
    t.clock.t += GUESS_BUDGET.span;
    expect((await t.post("login", { password: MINE }, "5.5.5.5", fresh)).status).toBe(200);
  });

  it("limits guesses globally, also in parallel, and per day", async () => {
    const t = await world();
    await t.admin("PUT", "account/password", { password: MINE });
    const other = createApp(t.opts).handle;
    const burst = await Promise.all(Array.from({ length: 8 }, (_, i) => t.post("login", { password: `wrong guess number ${i}` }, "8.8.8.8", i % 2 ? other : t.handle)));
    expect(burst.filter((r) => r.status === 401)).toHaveLength(GUESS_BUDGET.perIp);
    for (let i = GUESS_BUDGET.perIp; i < GUESS_BUDGET.total; i++) expect((await t.post("login", { password: "wrong guess again" }, `9.9.0.${i}`)).status).toBe(401);
    expect((await t.post("login", { password: MINE }, "9.9.9.9", createApp(t.opts).handle)).status).toBe(429);
    await t.gateway.control.update((c) => void (c.owner!.guesses = { "86400000:*": { start: t.clock.t, count: GUESS_BUDGET.perDay } }));
    expect((await t.post("login", { password: MINE }, "9.9.9.8", createApp(t.opts).handle)).status).toBe(429);
  });

  it("doesn't count successful sign-ins", async () => {
    const t = await world();
    await t.admin("PUT", "account/password", { password: MINE });
    for (let i = 0; i < GUESS_BUDGET.perIp + 3; i++) expect((await t.post("login", { password: MINE })).status).toBe(200);
  });

  it("keeps guesses away from storage while none is set", async () => {
    const t = await world();
    const get = vi.spyOn(t.store, "get");
    expect((await t.post("login", { password: "a long wrong guess" })).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
  });

  it("needs a recent sign-in to change methods", async () => {
    const t = await world();
    t.clock.t += 16 * 60_000;
    expect((await t.admin("GET", "account")).password).toBeNull();
    const r = await t.raw("PUT", "/api/admin/account/password", { password: MINE }, t.adminHeaders);
    expect([r.status, (await r.json()).error]).toEqual([403, "reauth"]);
    const s = await t.post("login", { password: PASSWORD });
    expect((await t.as(s)("PUT", "account/password", { password: MINE })).status).toBe(200);
  });

  it("retires methods when the owner key is rotated", async () => {
    const t = await world();
    await t.admin("PUT", "account/password", { password: MINE });
    const rotated = createApp({ ...t.opts, adminPassword: "rotated-owner-key-0123456789" }).handle;
    expect((await t.post("login", { password: MINE }, "1.1.1.1", rotated)).status).toBe(401);
  });
});

describe("passkeys", () => {
  it.each(["ES256", "RS256"] as const)("registers, signs in and removes with %s", async (alg) => {
    const t = await world();
    const a = authenticator(ORIGIN, alg);
    const v = await t.register(a);
    expect(v.passkeys[0]).toMatchObject({ name: "Mac", domain: "gw.example.com", here: true, usedAt: null });
    expect(JSON.stringify(v)).not.toContain("jwk");
    const o = await t.admin("POST", "account/passkeys/options");
    expect(o.excludeCredentials).toHaveLength(1);
    expect(o.authenticatorSelection.userVerification).toBe("required");
    const s = await t.use(a);
    expect(s.status).toBe(200);
    expect(await t.alive(s.cookie)).toBe(true);
    expect((await t.admin("GET", "account")).passkeys[0].usedAt).toBeTruthy();
    const r = await t.as(s)("DELETE", `account/passkeys/${v.passkeys[0].id}`);
    expect(r.body.passkeys).toEqual([]);
    expect((await t.use(a)).status).toBe(401);
  });

  it("checks registration", async () => {
    const t = await world();
    const a = authenticator(ORIGIN);
    const bad: Tweak[] = [
      { challenge: "AAAA" }, { origin: "https://evil.example" }, { rpId: "evil.example" }, { type: "webauthn.get" }, { crossOrigin: true },
      { flags: 0x44 }, { flags: 0x41 }, { flags: 0x05 },
      { cose: new Map<number, any>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.alloc(32)]]) },
      { cose: new Map<number, any>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.alloc(32, 1)], [-3, Buffer.alloc(32, 1)]]) },
    ];
    for (const tweak of bad) await expect(t.register(a, tweak)).rejects.toThrow();
    await expect(t.register(authenticator(ORIGIN, "RS256", 1024))).rejects.toThrow();
    // A sign-in challenge, or one issued to another session, can't register.
    await expect(t.register(a, { challenge: (await t.post("passkey/options")).body.challenge })).rejects.toThrow();
    const other = t.as(await t.post("login", { password: PASSWORD }));
    await expect(t.register(a, { challenge: (await other("POST", "account/passkeys/options")).body.challenge })).rejects.toThrow();
    const o = await t.admin("POST", "account/passkeys/options");
    await t.admin("POST", "account/passkeys", { credential: a.create(o) });
    await expect(t.admin("POST", "account/passkeys", { credential: authenticator(ORIGIN).create(o) })).rejects.toThrow(/took too long/);
    await expect(t.register(a)).rejects.toThrow(/already/);
  });

  it("checks assertions", async () => {
    const t = await world();
    const a = authenticator(ORIGIN);
    await t.register(a);
    const bad: Tweak[] = [{ challenge: "AAAA" }, { origin: "https://evil.example" }, { rpId: "evil.example" }, { type: "webauthn.create" }, { crossOrigin: true }, { flags: 0x04 }, { flags: 0x01 }, { tamper: true }, { userHandle: "AAAA" }];
    for (const tweak of bad) expect((await t.use(a, tweak)).status).not.toBe(200);
    expect((await t.use(authenticator(ORIGIN))).status).toBe(401);
    expect((await t.post("passkey/login", { credential: {} })).status).toBe(401);

    const credential = a.get((await t.post("passkey/options")).body);
    const both = await Promise.all([t.post("passkey/login", { credential }), t.post("passkey/login", { credential })]);
    expect(both.map((r) => r.status).sort()[0]).toBe(200);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);

    const late = a.get((await t.post("passkey/options")).body);
    t.clock.t += 6 * 60_000;
    expect((await t.post("passkey/login", { credential: late })).status).toBe(400);
  });

  it("enforces the sign counter", async () => {
    const t = await world();
    const a = authenticator(ORIGIN);
    await t.register(a);
    expect((await t.use(a, { counter: 5 })).status).toBe(200);
    expect((await t.use(a, { counter: 5 })).status).toBe(401);
    expect((await t.use(a, { counter: 3 })).status).toBe(401);
    expect((await t.use(a, { counter: 0 })).status).toBe(401);
    expect((await t.use(a, { counter: 6 })).status).toBe(200);
    const synced = authenticator(ORIGIN);
    synced.step = 0;
    await t.register(synced);
    const credential = synced.get((await t.post("passkey/options")).body);
    expect((await t.post("passkey/login", { credential })).status).toBe(200);
    expect((await t.post("passkey/login", { credential })).status).toBe(400);
    expect((await t.use(synced)).status).toBe(200);
  });

  it("issues challenges without touching storage", async () => {
    const t = await world();
    const get = vi.spyOn(t.store, "get");
    expect((await t.post("passkey/options")).body.rpId).toBe("gw.example.com");
    expect(get).not.toHaveBeenCalled();
  });

  it("parses CBOR defensively and picks relying parties", () => {
    expect(decodeCbor(cbor(new Map<number, any>([[1, -257], [2, "x"]]))).value).toEqual(new Map<number, any>([[1, -257], [2, "x"]]));
    for (const b of [[], [0x5f], [0x5a, 0xff, 0xff, 0xff, 0xff], [0x9b, 0, 0, 0, 1, 0, 0, 0, 0], [0xa2, 1, 1, 1, 1], Array(20).fill(0x81).concat(0), [0xc0, 0]])
      expect(() => decodeCbor(Buffer.from(b))).toThrow();
    expect(relyingParty("http://127.0.0.1:4410")).toBeNull();
    expect(relyingParty("http://localhost:4410")?.rpId).toBe("localhost");
    expect(relyingParty("https://gw.example.com")?.rpId).toBe("gw.example.com");
  });
});
