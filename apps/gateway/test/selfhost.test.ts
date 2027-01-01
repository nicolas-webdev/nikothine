import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { CATALOG } from "../src/catalog";
import { loadServerConfig } from "../src/config";
import { forwardedFor } from "../src/node";
import { startServer } from "../src/selfhost";
import { SqliteStore } from "../src/sqlite";
import { Doc } from "../src/store";
import { clientHelp, howItConnects, ordered } from "../src/ui/commands";
import { ORIGIN } from "./helpers";

const PW = "violet harbor lantern";
const dirs: string[] = [];
const tmp = () => (dirs.push(mkdtempSync(join(tmpdir(), "nkg-host-"))), dirs.at(-1)!);
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const extra = { scrypt: { N: 64, r: 8, p: 1 } };

function req(port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string; json: any }>((ok, no) => {
    const r = http.request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json", ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let json: any = null;
        try { json = JSON.parse(text); } catch {}
        ok({ status: res.statusCode!, headers: res.headers, text, json });
      });
    });
    r.on("error", no);
    r.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

describe("sqlite store", () => {
  it("swaps atomically across connections and persists", async () => {
    const file = join(tmp(), "d", "g.sqlite");
    const a = new SqliteStore(file), b = new SqliteStore(file);
    expect(statSync(file).mode & 0o077).toBe(0);
    expect(await a.cas("k", "1", null)).toBe(true);
    expect(await b.cas("k", "2", null)).toBe(false);
    const { etag } = (await b.get("k"))!;
    expect(await a.cas("k", "3", etag)).toBe(true);
    expect(await b.cas("k", "4", etag)).toBe(false);
    const docs = [a, b].map((s) => new Doc(s, "n", () => ({ n: 0 }), 1000));
    await Promise.all(Array.from({ length: 10 }, (_, i) => docs[i % 2]!.update((x) => void x.n++)));
    a.close();
    b.close();
    const c = new SqliteStore(file);
    expect((await new Doc(c, "n", () => ({ n: 0 }), 1000).read()).n).toBe(10);
    await c.delete("k");
    expect(await c.get("k")).toBeNull();
    c.close();
  });
});

describe("self-hosted server", () => {
  it("validates its configuration", () => {
    expect(() => loadServerConfig({ GATEWAY_PASSWORD: PW })).toThrow(/GATEWAY_ORIGIN is not set/);
    expect(() => loadServerConfig({ GATEWAY_ORIGIN: ORIGIN })).toThrow(/GATEWAY_PASSWORD/);
    expect(() => loadServerConfig({ GATEWAY_ORIGIN: "http://gw.example.com", GATEWAY_PASSWORD: PW })).toThrow(/https/);
    expect(() => loadServerConfig({ GATEWAY_ORIGIN: ORIGIN, GATEWAY_PASSWORD: PW, GATEWAY_TRUST_PROXY: "maybe" })).toThrow(/TRUST_PROXY/);
    expect(loadServerConfig({ GATEWAY_ORIGIN: "http://localhost:9000", GATEWAY_PASSWORD: PW, PORT: "9000", GATEWAY_TRUST_PROXY: "true" })).toMatchObject({ origin: "http://localhost:9000", port: 9000, proxies: 1 });
  });

  it("trusts only the configured number of proxies", () => {
    expect(forwardedFor("6.6.6.6, 1.2.3.4", 1)).toBe("1.2.3.4");
    expect(forwardedFor("6.6.6.6, 1.2.3.4, 10.0.0.1", 2)).toBe("1.2.3.4");
    expect(forwardedFor("1.2.3.4", 0)).toBeNull();
    expect(forwardedFor("junk", 1)).toBeNull();
  });

  it("serves, hides Vercel Connect and survives a restart", async () => {
    const env = { GATEWAY_ORIGIN: ORIGIN, GATEWAY_MCP_ORIGIN: "https://mcp.gw.example.com", GATEWAY_PASSWORD: PW, GATEWAY_DATA_DIR: tmp(), HOST: "127.0.0.1", GATEWAY_TRUST_PROXY: "1" };
    const start = () => startServer(env, { js: "", css: "" }, { port: 0, extra, transport: async () => new Response("", { status: 500 }) });
    let s = await start();
    expect((await req(s.port, "GET", "/healthz")).text).toBe("ok");
    expect((await req(s.port, "GET", "/.well-known/oauth-protected-resource", undefined, { host: "evil.example" })).json.resource).toBe(`${ORIGIN}/mcp`);
    expect((await req(s.port, "GET", "/.well-known/oauth-protected-resource", undefined, { host: "mcp.gw.example.com" })).json.resource).toBe("https://mcp.gw.example.com/mcp");
    const login = await req(s.port, "POST", "/api/admin/login", { password: PW }, { origin: ORIGIN });
    expect(login.status).toBe(200);
    const h = { origin: ORIGIN, cookie: login.headers["set-cookie"]![0]!.split(";")[0]!, "x-csrf-token": login.json.csrf };
    expect((await req(s.port, "POST", "/api/admin/profiles", { name: "Durable" }, h)).status).toBe(200);
    for (let i = 0; i < 5; i++) await req(s.port, "POST", "/api/admin/login", { password: "wrong guess here" }, { origin: ORIGIN, "x-forwarded-for": "9.9.9.9" });
    expect((await req(s.port, "POST", "/api/admin/login", { password: PW }, { origin: ORIGIN, "x-forwarded-for": "1.1.1.1, 9.9.9.9" })).status).toBe(429);
    expect((await req(s.port, "POST", "/api/admin/login", { password: PW }, { origin: ORIGIN, "x-forwarded-for": "8.8.8.8" })).status).toBe(200);
    await s.stop();

    s = await start();
    const state = (await req(s.port, "GET", "/api/admin/state", undefined, h)).json;
    expect(state.profiles.some((p: any) => p.name === "Durable")).toBe(true);
    expect(state.connect).toBe(false);
    expect(state.catalog.flatMap((e: any) => e.auth)).not.toContain("vercel-connect");
    expect((await req(s.port, "POST", "/api/admin/connectors", { catalog: "notion", auth: { kind: "vercel-connect", connector: "a/b" } }, h)).status).toBe(400);
    await s.stop();
  });
});

describe("dashboard helpers", () => {
  it("explains each client", () => {
    const help = clientHelp(ORIGIN);
    expect(help.map((x) => x.name)).toEqual(["Claude", "ChatGPT", "Grok Build", "VS Code", "nikothine"]);
    expect(help[4]!.code).toBe(`nikothine gateway connect ${ORIGIN}`);
    for (const x of help) if (x.code && x.id !== "nikothine") expect(x.code).toContain(`${ORIGIN}/mcp`);
    expect(ordered(CATALOG)).toHaveLength(CATALOG.length);
    expect(howItConnects(ordered(CATALOG)[0]!)).toBe("Sign in");
  });
});

describe("standalone folder", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const read = (f: string) => readFileSync(join(root, f), "utf8");
  const files = (d: string): string[] => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));

  it("carries everything a build needs", () => {
    for (const f of ["LICENSE", ".gitignore", "pnpm-lock.yaml", "Dockerfile", "compose.yaml"]) expect(existsSync(join(root, f)), f).toBe(true);
    expect(read("LICENSE")).toContain("MIT License");
    expect(read(".gitignore")).toMatch(/node_modules/);
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.engines.node).toBeTruthy();
    expect(JSON.parse(read("vercel.json")).buildCommand).toMatch(/^npm run /);
    for (const s of Object.values<string>(pkg.scripts)) expect(s).not.toMatch(/\b(pnpm|yarn|bun)\b/);
    const lock = read("pnpm-lock.yaml");
    for (const [name, v] of Object.entries<string>({ ...pkg.dependencies, ...pkg.devDependencies })) {
      expect(v, name).toMatch(/^\d+\.\d+\.\d+$/);
      expect(lock.replace(/'/g, ""), name).toContain(`${name}:\n        specifier: ${v}\n`);
    }
  });

  it("imports and reads nothing outside itself", () => {
    for (const f of [...files("src"), ...files("test"), "scripts/build.mjs"]) {
      const src = read(f);
      for (const m of src.matchAll(/(?:from\s+|import\(?\s*|new URL\(\s*)["'](\.\.?\/[^"'`$]*)["']/g)) {
        const rel = relative(root, resolve(dirname(join(root, f)), m[1]!));
        expect(rel.startsWith(".."), `${f}: ${m[1]}`).toBe(false);
      }
    }
  });
});
