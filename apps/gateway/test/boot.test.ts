import { describe, expect, it, vi } from "vitest";
import { GUESS_BUDGET } from "../src/account";
import { closedResponse, createApp } from "../src/app";
import { SECRET_KEY, bootOptions, resolveSecret, vercelHandler } from "../src/boot";
import { configProblems, deriveTarget, loadConfig } from "../src/config";
import { MemoryStore } from "../src/store";
import { ORIGIN, PASSWORD, SECRET, fakeConnect } from "./helpers";

const PW = "violet harbor lantern";
const cheap = { scrypt: { N: 64, r: 8, p: 1 } };
const env = { GATEWAY_PASSWORD: PW, BLOB_STORE_ID: "store_x", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "gw.example.com" };
const J = { origin: ORIGIN, "content-type": "application/json" };

function host(e: Record<string, string | undefined>, store = new MemoryStore()) {
  const open = vi.fn(() => store);
  const handle = vercelHandler({ env: e, store: open, transport: async () => new Response(""), connect: fakeConnect().provider, extra: cheap });
  return { handle, open, store };
}

async function login(handle: (r: Request, ip?: string) => Promise<Response>, password: string, ip = "1.1.1.1") {
  const r = await handle(new Request(`${ORIGIN}/api/admin/login`, { method: "POST", headers: J, body: JSON.stringify({ password }) }), ip);
  const body = await r.json();
  const headers = { ...J, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": body.csrf ?? "" };
  const api = async (method: string, path: string, b?: unknown) => {
    const x = await handle(new Request(`${ORIGIN}/api/admin/${path}`, { method, headers, body: method === "GET" ? undefined : JSON.stringify(b ?? {}) }), ip);
    return { status: x.status, body: await x.json() };
  };
  return { status: r.status, body, api };
}

describe("generated secret", () => {
  it("is created once and shared by concurrent cold starts", async () => {
    const store = new MemoryStore();
    const all = await Promise.all(Array.from({ length: 8 }, () => resolveSecret(store)));
    expect(new Set(all).size).toBe(1);
    expect(all[0]!.length).toBeGreaterThanOrEqual(43);
    expect(await resolveSecret(store)).toBe(all[0]);
    expect(JSON.parse((await store.get(SECRET_KEY))!.body).secret).toBe(all[0]);
  });

  it("lets two cold instances accept each other's sessions", async () => {
    const a = host(env);
    const b = host(env, a.store);
    const [s] = await Promise.all([login(a.handle, PW), b.handle(new Request(ORIGIN))]);
    expect(s.status).toBe(200);
    const t = await login(b.handle, PW);
    expect((await t.api("POST", "logout")).status).toBe(200);
    expect((await s.api("GET", "session")).status).toBe(401);
  });

  it("is never created over state encrypted with a missing env secret", async () => {
    const store = new MemoryStore();
    await store.cas("control.json", JSON.stringify({ rev: "1", data: {} }), null);
    await expect(resolveSecret(store)).rejects.toThrow(/GATEWAY_SECRET is missing/);
    expect(await store.get(SECRET_KEY)).toBeNull();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { handle } = host(env, store);
    const page = await handle(new Request(ORIGIN, { headers: { accept: "text/html" } }));
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("Restore the original GATEWAY_SECRET");
    expect(await resolveSecret(store, SECRET)).toBe(SECRET);
  });

  it("refuses a damaged secret and a conflicting later one", async () => {
    const store = new MemoryStore();
    const s = await resolveSecret(store);
    expect(await resolveSecret(store, s)).toBe(s);
    await expect(resolveSecret(store, SECRET)).rejects.toThrow(/already keeps its own/);
    const bad = new MemoryStore();
    await bad.cas(SECRET_KEY, "{}", null);
    await expect(resolveSecret(bad)).rejects.toThrow(/can't be read/);
  });

  it("retries after storage was unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = new MemoryStore();
    vi.spyOn(store, "get").mockRejectedValueOnce(new Error("down"));
    const { handle } = host(env, store);
    expect((await handle(new Request(ORIGIN))).status).toBe(503);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 6000);
    expect((await handle(new Request(ORIGIN))).status).toBe(200);
    vi.restoreAllMocks();
  });
});

describe("preview deployments", () => {
  it.each(["preview", "development", "staging"])("refuse to serve in %s without touching storage", async (VERCEL_ENV) => {
    const { handle, open } = host({ ...env, VERCEL_ENV, VERCEL_URL: "x.vercel.app" });
    const page = await handle(new Request(`${ORIGIN}/`, { headers: { accept: "text/html" } }));
    expect(page.status).toBe(503);
    const text = await page.text();
    expect(text).toContain("preview deployment");
    expect(text).toContain(`${ORIGIN}/`);
    expect((await login(handle, PW)).status).toBe(503);
    expect(open).not.toHaveBeenCalled();
    expect(() => loadConfig({ ...env, VERCEL_ENV })).toThrow();
  });
});

describe("GATEWAY_PASSWORD", () => {
  it("is all a deployment needs", () => {
    expect(loadConfig(env)).toMatchObject({ password: PW, origin: ORIGIN });
    expect(loadConfig(env).secret).toBeUndefined();
    expect(configProblems(env)).toEqual([]);
    expect(() => loadConfig({ ...env, GATEWAY_PASSWORD: "" })).toThrow(/GATEWAY_PASSWORD/);
    expect(loadConfig({ ...env, GATEWAY_ADMIN_PASSWORD: PASSWORD })).toMatchObject({ password: PW, adminPassword: PASSWORD });
    expect(() => loadConfig({ ...env, GATEWAY_ADMIN_PASSWORD: PASSWORD, GATEWAY_PASSWORD: PASSWORD })).toThrow(/differ/);
  });

  it("explains a short password on the setup page", async () => {
    const e = { ...env, GATEWAY_PASSWORD: "tiny-pw" };
    const r = await host(e).handle(new Request(ORIGIN, { headers: { accept: "text/html" } }));
    const text = await r.text();
    expect(text).toContain("GATEWAY_PASSWORD is too short");
    expect(text).toContain("at least 12 characters");
    expect(text).not.toContain("tiny-pw");
    expect(await closedResponse(new Request(ORIGIN, { headers: { accept: "text/html" } }), configProblems({ ...env, GATEWAY_PASSWORD: "password12345" })).text()).toContain("too easy to guess");
  });

  async function world(extra: object = {}, store = new MemoryStore()) {
    const clock = { t: Date.parse("2027-01-01T00:00:00Z") };
    const config = { origin: ORIGIN, password: PW, ...extra };
    const opts = { ...config, ...(await bootOptions(config, store, cheap.scrypt)), store, transport: async () => new Response(""), connect: fakeConnect().provider, now: () => clock.t, ...cheap };
    return { ...createApp(opts), opts, store, clock };
  }

  it("signs in but can't mint links", async () => {
    const w = await world();
    expect(await (await w.handle(new Request(ORIGIN))).text()).toContain('content="password"');
    const s = await login(w.handle, PW);
    expect(s.status).toBe(200);
    expect((await s.api("GET", "account")).body.configured).toEqual({ password: true, ownerKey: false });
    for (const key of [PW, "", undefined]) {
      const r = await w.handle(new Request(`${ORIGIN}/api/owner/link`, { method: "POST", body: JSON.stringify({ key }) }));
      expect(r.status).toBe(401);
    }
    expect((await login(w.handle, "")).status).toBe(401);
    expect([...w.store.docs.values()].map((d) => d.body).join()).not.toContain(PW);
    const both = await world({ adminPassword: PASSWORD });
    expect((await both.handle(new Request(`${ORIGIN}/api/owner/link`, { method: "POST", body: JSON.stringify({ key: PW }) }))).status).toBe(401);
    expect((await both.handle(new Request(`${ORIGIN}/api/owner/link`, { method: "POST", body: JSON.stringify({ key: PASSWORD }) }))).status).toBe(200);
    expect((await login(both.handle, PASSWORD)).status).toBe(200);
    expect((await login(both.handle, PW)).status).toBe(200);
  });

  it("is under the durable guess limits", async () => {
    const w = await world();
    for (let i = 0; i < GUESS_BUDGET.perIp; i++) expect((await login(createApp(w.opts).handle, `wrong guess number ${i}`, "5.5.5.5")).status).toBe(401);
    const r = await login(createApp(w.opts).handle, PW, "5.5.5.5");
    expect(r.status).toBe(429);
    expect(r.body.message).not.toContain("nikothine gateway login");
    for (let i = 0; i < GUESS_BUDGET.perIp + 2; i++) expect((await login(w.handle, PW, "6.6.6.6")).status).toBe(200);
    w.clock.t += GUESS_BUDGET.span;
    expect((await login(w.handle, PW, "5.5.5.5")).status).toBe(200);
  });

  it("recovers access when changed", async () => {
    const w = await world();
    const s = await login(w.handle, PW);
    await s.api("PUT", "account/password", { password: "another long phrase" });
    await s.api("POST", "profiles", { name: "Kept" });
    await w.gateway.control.update((c) => void (c.owner!.guesses = { "86400000:*": { start: w.clock.t, count: GUESS_BUDGET.perDay } }));
    expect((await login(w.handle, PW)).status).toBe(429);

    const next = await world({ password: "copper meadow signal" }, w.store);
    expect((await login(next.handle, PW)).status).toBe(401);
    expect((await login(next.handle, "another long phrase")).status).toBe(401);
    const n = await login(next.handle, "copper meadow signal");
    expect(n.status).toBe(200);
    expect((await n.api("GET", "account")).body.password).toBeNull();
    expect((await n.api("GET", "state")).body.profiles.some((p: any) => p.name === "Kept")).toBe(true);
  });
});

describe("Vercel target", () => {
  const jwt = (c: object) => `x.${Buffer.from(JSON.stringify(c)).toString("base64url")}.y`;
  const none = { project: null, team: null };
  it("comes from OIDC claims or system variables", async () => {
    expect(deriveTarget(none, {}, jwt({ owner: "acme", project: "gw" }))).toEqual({ project: "gw", team: "acme" });
    expect(deriveTarget(none, { VERCEL_PROJECT_ID: "prj_1" })).toEqual({ project: "prj_1", team: null });
    expect(deriveTarget({ project: "mine", team: null }, {}, jwt({ owner: "a; rm", owner_id: "team_1", project: "gw" }))).toEqual({ project: "mine", team: "team_1" });
    expect(deriveTarget(none, {}, "garbage.%%%.x")).toEqual(none);
    const { handle } = host(env);
    await handle(new Request(ORIGIN, { headers: { "x-vercel-oidc-token": jwt({ owner: "acme", project: "gw" }) } }));
    expect((await (await login(handle, PW)).api("GET", "state")).body.vercel).toEqual({ project: "gw", team: "acme" });
  });
});
