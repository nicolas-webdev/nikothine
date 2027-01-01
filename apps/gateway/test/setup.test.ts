import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { admin } from "../src/admin";
import { closedResponse, createApp } from "../src/app";
import { configProblems, devDemo, loadConfig } from "../src/config";
import { DEMO_MARK, demoUpstream, seedDemo } from "../src/demo";
import { MemoryStore } from "../src/store";
import { ORIGIN, PASSWORD, SECRET, setup } from "./helpers";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (f: string) => readFileSync(join(root, f), "utf8");
const assets = { js: "", css: "body{}", icon: read("src/ui/icon.svg") };
const env = { GATEWAY_ADMIN_PASSWORD: PASSWORD, GATEWAY_SECRET: SECRET, BLOB_STORE_ID: "store_x", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "gw.example.com" };
const browse = (path: string, accept = "text/html,application/xhtml+xml") => new Request(ORIGIN + path, { headers: { accept } });

describe("setup page", () => {
  it("lists every problem and agrees with loadConfig", () => {
    expect(configProblems(env)).toEqual([]);
    expect(configProblems({ VERCEL_URL: "x.vercel.app" }).map((p) => p.name)).toEqual(["GATEWAY_PASSWORD", "Vercel Blob store"]);
    for (const change of [{ GATEWAY_SECRET: "short" }, { GATEWAY_SECRET: PASSWORD + "x", GATEWAY_ADMIN_PASSWORD: PASSWORD + "x" }, { GATEWAY_ORIGIN: "nope" }, { GATEWAY_MCP_ORIGIN: "https://m.example.com" }, { GATEWAY_ORIGIN: ORIGIN, GATEWAY_MCP_ORIGIN: "http://m.example.com" }, { GATEWAY_VERCEL_TEAM: "a b" }, { VERCEL_PROJECT_PRODUCTION_URL: undefined }]) {
      expect(() => loadConfig({ ...env, ...change })).toThrow();
      expect(configProblems({ ...env, ...change })).toHaveLength(1);
    }
  });

  it("explains to browsers without leaking values", async () => {
    const weak = { ...env, GATEWAY_ADMIN_PASSWORD: "hunter2-weak", GATEWAY_ORIGIN: "http://leak.example.com", GATEWAY_VERCEL_TEAM: "leak me" };
    const r = closedResponse(browse("/"), configProblems(weak), assets);
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(r.headers.get("content-security-policy")).toContain("default-src 'none'");
    const body = await r.text();
    expect(body).toContain("GATEWAY_ADMIN_PASSWORD is too weak");
    expect(body).toContain("GATEWAY_ORIGIN");
    for (const v of ["hunter2", SECRET, "leak", "store_x"]) expect(body).not.toContain(v);
    expect(await closedResponse(browse("/"), [], assets).text()).toContain("couldn't start");
  });

  it("keeps JSON for programs", async () => {
    for (const req of [browse("/api/machine"), browse("/mcp"), browse("/.well-known/oauth-authorization-server"), browse("/", "application/json"), new Request(`${ORIGIN}/api/owner/link`, { method: "POST" })]) {
      const r = closedResponse(req, configProblems({}), assets);
      expect([r.status, (await r.json()).error]).toEqual([503, "not_configured"]);
    }
    expect((await closedResponse(browse("/assets/app.css", "text/css"), [], assets)).status).toBe(200);
    expect((await closedResponse(browse("/assets/app.js", "*/*"), [], assets)).status).toBe(503);
  });

  it("serves the favicon", async () => {
    const t = await setup();
    const { handle } = createApp(t.opts, assets);
    expect(await (await handle(browse("/"))).text()).toContain('href="/favicon.svg"');
    const r = await handle(browse("/favicon.svg"));
    expect(r.headers.get("content-type")).toBe("image/svg+xml");
    expect(await r.text()).toContain("<svg");
    expect((await handle(browse("/account"))).status).toBe(200);
  });
});

describe("demo mode", () => {
  it("seeds a believable gateway", async () => {
    const { approve, ...up } = demoUpstream();
    const { gateway } = createApp({ origin: ORIGIN, secret: SECRET, adminPassword: PASSWORD, store: new MemoryStore(), ...up, noConnect: true, dev: { autoPair: false, authorize: approve } });
    const refill = await seedDemo(gateway);
    const s: any = await admin(gateway, "GET", ["state"], {});
    expect(s.connectors.find((c: any) => c.id === "notion").auth.kind).toBe("oauth");
    expect(JSON.stringify(s.connectors)).not.toMatch(/vercel/i);
    for (const body of [{ catalog: "stripe", auth: { kind: "oauth" } }, { catalog: "gmail", auth: { kind: "oauth", clientId: "mine", clientSecret: "typed" } }, { url: "https://tools.example.org/mcp" }]) {
      const made: any = await admin(gateway, "POST", ["connectors"], { ...body, signin: true });
      const done: any = await admin(gateway, "POST", ["callback"], { query: new URL(made.signinUrl).search.slice(1) });
      expect(done.status).toBe("connected");
    }
    expect(s.connectors.length).toBeGreaterThanOrEqual(6);
    expect(s.connectors.filter((c: any) => c.status !== "connected" || !c.tools)).toEqual([]);
    expect(s.profiles.every((p: any) => Object.keys(p.grants).length)).toBe(true);
    expect(s.machines).toHaveLength(2);
    expect(s.clients).toHaveLength(1);
    expect(s.approvals.filter((a: any) => a.status === "pending")).toHaveLength(1);
    expect((await gateway.activity.list()).length).toBeGreaterThan(10);
    await refill();
    expect(await gateway.approvals.list()).toHaveLength(1);
    await gateway.approvals.decide(s.approvals[0].id, false);
    await refill();
  });

  it("is refused outside local development", () => {
    expect(devDemo({})).toBe(false);
    expect(devDemo({ GATEWAY_DEV_DEMO: "1" })).toBe(true);
    for (const e of [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { VERCEL_ENV: "preview" }, { NODE_ENV: "production" }]) expect(() => devDemo({ ...e, GATEWAY_DEV_DEMO: "1" })).toThrow();
    expect(loadConfig({ ...env, GATEWAY_DEV_DEMO: "1" })).toEqual(loadConfig(env));
  });

  it("can't be reached from the production entry", () => {
    const seen = new Set<string>();
    const walk = (f: string) => {
      if (seen.has(f)) return;
      seen.add(f);
      const src = readFileSync(f, "utf8");
      expect(src).not.toContain(DEMO_MARK);
      for (const m of src.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
        const p = resolve(dirname(f), m[1]!);
        const hit = [p, `${p}.ts`, join(p, "index.ts")].find((x) => x.endsWith(".ts") && existsSync(x));
        if (hit) walk(hit);
      }
    };
    walk(join(root, "src/vercel.ts"));
    walk(join(root, "src/server.ts"));
    expect(seen.size).toBeGreaterThan(15);
    expect([...seen].some((f) => /\/(demo|dev|mock|mock-oauth)\.ts$/.test(f))).toBe(false);
    for (const f of ["src/vercel.ts", "src/boot.ts", "src/server.ts", "src/selfhost.ts"]) expect(read(f)).not.toMatch(/GATEWAY_DEV|dev:/);
  });
});

describe("versions", () => {
  it("treats 1.x and later clients as current", async () => {
    const MCP = "https://mcp.gw.example.com";
    const t = await setup({}, { mcpOrigin: MCP });
    for (const v of ["1.0.0", "1.1.0", "10.1.0", "2.0.1"]) {
      const r = await t.handle(new Request(`${MCP}/api/pair/start`, { method: "POST", headers: { "user-agent": `nikothine/${v}` }, body: JSON.stringify({ machine: "m", platform: "macos" }) }));
      expect((await r.json()).dashboard_origin).toBe(ORIGIN);
    }
  });

  it("hardcodes no 0.x version", () => {
    const files = (d: string): string[] => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
    for (const f of [...files("src"), ...files("scripts"), "README.md"]) expect(read(f), f).not.toMatch(/(?:nikothine(?:-gateway)?[/@ ]v?|version["': =]+v?)0\.\d+\.\d+/i);
  });

  it("follows the copy rules", () => {
    for (const f of ["README.md", "src/closed.ts", "src/ui/main.ts", "src/ui/account.ts", "src/ui/commands.ts", "src/i18n/en.ts", "src/i18n/ja.ts", "src/catalog.ts", "scripts/deploy.mjs"]) {
      expect(read(f), f).not.toContain("—");
      expect(read(f), f).not.toMatch(/\bCursor\b|seamless|effortless|supercharge/i);
    }
  });
});
