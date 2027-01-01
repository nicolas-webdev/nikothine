import { describe, expect, it } from "vitest";
import { closedResponse } from "../src/app";
import { CATALOG } from "../src/catalog";
import { loadConfig } from "../src/config";
import { Keys } from "../src/crypto";
import { BlockedError, checkUrl, isPublicAddress, safeTransport } from "../src/net";
import { ORIGIN, PASSWORD, SECRET, setup } from "./helpers";

describe("config", () => {
  const env = { GATEWAY_ADMIN_PASSWORD: PASSWORD, GATEWAY_SECRET: SECRET, BLOB_STORE_ID: "store_x", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "gw.example.com" };
  it("fails closed", async () => {
    expect(loadConfig(env).origin).toBe(ORIGIN);
    for (const k of Object.keys(env).filter((k) => k !== "VERCEL_ENV" && k !== "GATEWAY_SECRET")) expect(() => loadConfig({ ...env, [k]: undefined })).toThrow();
    expect(() => loadConfig({ ...env, GATEWAY_ADMIN_PASSWORD: "short" })).toThrow();
    expect(() => loadConfig({ ...env, GATEWAY_ADMIN_PASSWORD: "a".repeat(40) })).toThrow();
    expect(() => loadConfig({ ...env, GATEWAY_ADMIN_PASSWORD: SECRET })).toThrow();
    expect(() => loadConfig({ ...env, GATEWAY_ORIGIN: "http://gw.example.com" })).toThrow();
    expect(closedResponse().status).toBe(503);
  });
  it("binds ciphertext to its context", () => {
    const k = new Keys(SECRET, PASSWORD);
    const c = k.encrypt("hello", "a");
    expect(k.decrypt(c, "a")).toBe("hello");
    expect(() => k.decrypt(c, "b")).toThrow();
  });
});

describe("owner session", () => {
  it("sets a hardened cookie and headers", async () => {
    const t = await setup();
    for (const f of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) expect(t.setCookie).toContain(f);
    const r = await t.raw("GET", "/approvals");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("content-security-policy")).not.toContain("unsafe-inline");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect((await t.raw("GET", "/.well-known/nothing")).status).toBe(404);
  });

  it("rejects CSRF", async () => {
    const t = await setup();
    const post = (h: Record<string, string | undefined>, path = "/api/admin/profiles") =>
      t.raw("POST", path, { name: "X", password: PASSWORD }, Object.fromEntries(Object.entries({ ...t.adminHeaders, ...h }).filter(([, v]) => v !== undefined)) as Record<string, string>);
    expect((await post({ origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ origin: undefined })).status).toBe(403);
    expect((await post({ "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ "x-csrf-token": "nope" })).status).toBe(403);
    expect((await post({ "x-csrf-token": undefined })).status).toBe(403);
    expect((await post({ "content-type": "text/plain" })).status).toBe(415);
    expect((await post({ origin: "https://evil.example" }, "/api/admin/login")).status).toBe(403);
    expect((await post({})).status).toBe(200);
  });

  it("rejects forged, expired and logged-out sessions", async () => {
    const t = await setup();
    const get = (cookie: string) => t.raw("GET", "/api/admin/session", undefined, { cookie });
    expect((await get(t.adminHeaders.cookie.replace(/=\d/, "=9"))).status).toBe(401);
    expect((await get(t.adminHeaders.cookie)).status).toBe(200);
    t.clock.t += 8 * 86400_000;
    expect((await get(t.adminHeaders.cookie)).status).toBe(401);
    t.clock.t -= 8 * 86400_000;
    await t.admin("POST", "logout");
    expect((await get(t.adminHeaders.cookie)).status).toBe(401);
  });

  it("rate-limits login per instance", async () => {
    const t = await setup();
    const h = { origin: ORIGIN, "content-type": "application/json" };
    for (let i = 0; i < 8; i++) expect((await t.raw("POST", "/api/admin/login", { password: "wrong" }, h, "9.9.9.9")).status).toBe(401);
    const r = await t.handle(new Request(`${ORIGIN}/api/admin/login`, { method: "POST", headers: h, body: JSON.stringify({ password: PASSWORD }) }), "9.9.9.9");
    expect(r.status).toBe(429);
  });
});

describe("ssrf", () => {
  it.each([
    "http://example.com/mcp", "file:///etc/passwd", "https://localhost/mcp", "https://foo.localhost", "https://127.0.0.1", "https://2130706433",
    "https://0x7f.1", "https://10.0.0.1", "https://172.16.0.1", "https://192.168.1.1", "https://169.254.169.254/latest", "https://100.64.0.1",
    "https://0.0.0.0", "https://[::1]", "https://[fd00::1]", "https://[fe80::1]", "https://[::ffff:127.0.0.1]", "https://[64:ff9b::a00:1]",
    "https://intranet", "https://printer.local", "https://metadata.google.internal", "https://user:pw@example.com", "https://localhost.",
  ])("blocks %s", (u) => expect(() => checkUrl(u)).toThrow());

  it("allows public addresses and the catalog", () => {
    for (const a of ["1.1.1.1", "8.8.8.8", "2606:4700::1111"]) expect(isPublicAddress(a)).toBe(true);
    for (const e of CATALOG) expect(() => checkUrl(e.url)).not.toThrow();
    expect(new Set(CATALOG.map((e) => e.id)).size).toBe(CATALOG.length);
  });

  it("checks resolved addresses", async () => {
    for (const addrs of [["127.0.0.1"], ["1.1.1.1", "10.0.0.1"], ["::1"], []])
      await expect(safeTransport(async () => addrs)("https://rebind.example.com/mcp", {})).rejects.toBeInstanceOf(BlockedError);
  });

  it("rejects private custom URLs in the API", async () => {
    const t = await setup();
    await expect(t.admin("POST", "connectors", { name: "x", url: "https://169.254.169.254/", auth: { kind: "none" } })).rejects.toMatchObject({ status: 400 });
  });
});
