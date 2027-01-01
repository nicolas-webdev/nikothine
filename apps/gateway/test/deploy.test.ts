import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { checkSecrets } from "../src/config";
import { MemoryStore } from "../src/store";
import { fakeConnect } from "./helpers";

vi.setConfig({ testTimeout: 30_000 });
const script = fileURLToPath(new URL("../scripts/deploy.mjs", import.meta.url));
const fake = fileURLToPath(new URL("./fake-vercel.mjs", import.meta.url));
const { main } = (await import(/* @vite-ignore */ script)) as { main: (argv: string[], deps: object) => Promise<number> };
const URL_ = "https://nikothine-gateway.vercel.app";
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function world(init: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), "nkg-deploy-"));
  dirs.push(dir);
  const state = join(dir, "state.json");
  const exe = (n: string, body: string) => {
    writeFileSync(join(dir, n), `#!/bin/sh\n${body}\n`);
    chmodSync(join(dir, n), 0o755);
  };
  exe("vercel", `exec "${process.execPath}" "${fake}" "$@"`);
  writeFileSync(state, JSON.stringify({ calls: [], teams: [{ id: "team_1", slug: "acme", name: "Acme", plan: "pro" }], projects: [], stores: [], ...init }));
  const get = () => JSON.parse(readFileSync(state, "utf8"));
  const set = (fn: (s: any) => void) => {
    const s = get();
    fn(s);
    writeFileSync(state, JSON.stringify(s));
  };
  const env = { PATH: dir, HOME: dir, FAKE_STATE: state };
  const store = new MemoryStore();
  const opened: string[] = [];
  const fetch = async (u: string, init?: RequestInit) => {
    const p = get().projects.find((x: any) => x.deployed);
    const app = createApp({ origin: new URL(u).origin, secret: p.env.GATEWAY_SECRET ?? "s".repeat(40), adminPassword: p.env.GATEWAY_ADMIN_PASSWORD, password: p.env.GATEWAY_PASSWORD, scrypt: { N: 16, r: 8, p: 1 }, store, transport: async () => new Response(""), connect: fakeConnect().provider });
    return app.handle(new Request(u, init));
  };
  const run = async (argv: string[], deps: object = {}) => {
    const lines: string[] = [];
    const code = await main(argv, { env, platform: "linux", interactive: false, cliDirs: [], fetch, wait: async () => {}, open: async (u: string) => (opened.push(u), true), log: (s: string) => lines.push(s), error: (s: string) => lines.push(s), ...deps });
    return { code, out: lines.join("\n") };
  };
  const cli = (code = 0) => exe("nikothine", `echo "$@" >> "${dir}/cli-args"; /bin/cat >> "${dir}/cli-in"; [ ${code} = 0 ] && echo done || echo "unknown subcommand" >&2; exit ${code}`);
  const writes = () => get().calls.map((c: any) => c.args.slice(0, 2).join(" ")).filter((c: string) => /create|update|add|connect|deploy/.test(c));
  return { dir, env, get, set, run, cli, opened, writes, vars: () => get().projects[0].env };
}

describe("deploy script", () => {
  it("sets everything up once and is idempotent", async () => {
    const w = world();
    const r = await w.run(["--yes", "--region", "fra1"], { env: { ...w.env, DISPLAY: ":0" } });
    expect(r.out).toContain(`Your gateway: ${URL_}`);
    expect(r.code).toBe(0);
    const s = w.get();
    expect(s.projects[0].rootDirectory).toBe("apps/gateway");
    expect(s.stores[0]).toMatchObject({ access: "private", region: "fra1", env: "production" });
    const v = w.vars();
    expect(() => checkSecrets(v.GATEWAY_SECRET, v.GATEWAY_ADMIN_PASSWORD)).not.toThrow();
    expect(v).toMatchObject({ GATEWAY_VERCEL_PROJECT: "nikothine-gateway", GATEWAY_VERCEL_TEAM: "acme" });
    expect(r.out).not.toContain(v.GATEWAY_SECRET);
    expect(r.out.split(v.GATEWAY_ADMIN_PASSWORD)).toHaveLength(2);
    expect(r.out).toContain(`nikothine gateway owner save ${URL_}`);
    // Outside macOS the ticket never goes to an opener's arguments.
    expect(r.out).toContain(`${URL_}/signin#`);
    expect(w.opened).toEqual([]);
    const argv = JSON.stringify(s.calls.map((c: any) => c.args));
    expect(argv).not.toContain(v.GATEWAY_SECRET);
    expect(argv).not.toContain(v.GATEWAY_ADMIN_PASSWORD);
    expect(argv).not.toContain("--force");

    const before = w.writes().length;
    const again = await w.run(["--yes"]);
    expect(again.code).toBe(0);
    expect(w.writes().slice(before)).toEqual(["deploy --prod"]);
    expect(w.vars()).toEqual(v);
    expect(again.out).toContain("Kept the existing GATEWAY_SECRET");
    expect(again.out).not.toContain("/signin#");

    expect((await w.run(["--yes", "--rotate-owner-key"])).code).toBe(0);
    expect(w.vars().GATEWAY_SECRET).toBe(v.GATEWAY_SECRET);
    expect(w.vars().GATEWAY_ADMIN_PASSWORD).not.toBe(v.GATEWAY_ADMIN_PASSWORD);
  });

  it("hands the key to nikothine on macOS and opens a sign-in link", async () => {
    const w = world({ slow: true });
    w.cli();
    const r = await w.run(["--yes"], { platform: "darwin" });
    expect(r.code).toBe(0);
    expect(readFileSync(join(w.dir, "cli-args"), "utf8").trim()).toBe(`gateway owner save ${URL_}`);
    expect(readFileSync(join(w.dir, "cli-in"), "utf8").trim()).toBe(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(r.out).not.toContain(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(w.opened).toHaveLength(1);
    expect(w.opened[0]!.startsWith(`${URL_}/signin#`)).toBe(true);
    expect(w.get().calls.some((c: any) => c.args[0] === "inspect")).toBe(true);
  });

  it("shows the key when the CLI can't save it", async () => {
    const w = world();
    w.cli(2);
    const r = await w.run(["--yes", "--print-link"], { platform: "darwin" });
    expect(r.out).toContain(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(r.out).toContain(`${URL_}/signin#`);
    expect(w.opened).toEqual([]);
  });

  it("never hands a ticket to xdg-open on Linux", async () => {
    const w = world();
    w.cli();
    const env = { ...w.env, DISPLAY: ":0", WAYLAND_DISPLAY: "w0" };
    expect((await w.run(["--yes", "--no-open"], { env })).out).not.toContain("/signin#");
    const r = await w.run([], { env, interactive: true, ask: async () => "" });
    expect(r.code).toBe(0);
    expect(existsSync(join(w.dir, "cli-args"))).toBe(false);
    await w.run(["--yes", "--print-link"], { env });
    expect(readFileSync(join(w.dir, "cli-args"), "utf8").trim()).toBe(`gateway login ${URL_} --no-open`);
  });

  it("writes the key to a private file on request", async () => {
    const w = world();
    const f = join(w.dir, "key");
    const r = await w.run(["--yes", "--no-open", "--owner-key-file", f], { platform: "darwin" });
    expect(readFileSync(f, "utf8").trim()).toBe(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(r.out).not.toContain(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(w.opened).toEqual([]);
  });

  it("changes nothing in a dry run", async () => {
    const w = world();
    const r = spawnSync(process.execPath, [script, "--dry-run"], { env: w.env, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("would run: vercel project create nikothine-gateway");
    expect(w.writes()).toEqual([]);
  });

  it("asks for team and project interactively", async () => {
    const w = world({ teams: [{ id: "t1", slug: "one", name: "One" }, { id: "t2", slug: "two", name: "Two" }] });
    expect((await w.run(["--yes"])).out).toContain("--team");
    const answers = ["2", "my-gw", "y", ""];
    const r = await w.run([], { interactive: true, ask: async () => answers.shift() ?? "" });
    expect(r.code).toBe(0);
    expect(w.vars()).toMatchObject({ GATEWAY_VERCEL_PROJECT: "my-gw", GATEWAY_VERCEL_TEAM: "two" });
  });

  it("never loses a new key or echoes a secret on failure", async () => {
    const w = world({ fail: "env add" });
    const r = await w.run(["--yes"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("boom [hidden]");
    w.set((s) => (s.fail = "deploy"));
    const r2 = await w.run(["--yes"]);
    expect(r2.code).toBe(1);
    expect(r2.out).toContain(w.vars().GATEWAY_ADMIN_PASSWORD);
    expect(r2.out).not.toContain(w.vars().GATEWAY_SECRET);
    expect(w.get().stores).toHaveLength(1);
  });

  it("refuses unsafe or impossible situations", async () => {
    const other = { id: "prj_9", name: "nikothine-gateway", rootDirectory: null, deployed: 1, env: {} };
    const cases: [object, string[], RegExp][] = [
      [{ loggedOut: true }, ["--yes"], /vercel login/],
      [{}, [], /--yes/],
      [{}, ["--bogus"], /--help/],
      [{}, ["--yes", "--project", "Bad Name"], /--project/],
      [{ projects: [other] }, ["--yes"], /doesn't look like a gateway/],
      [{ projects: [{ ...other, rootDirectory: "apps/web" }] }, ["--yes"], /doesn't look like a gateway/],
      [{ projects: [{ ...other, rootDirectory: "apps/gateway" }], oddEnv: true }, ["--yes"], /environment variables/],
      [{ projects: [{ ...other, rootDirectory: "apps/gateway", env: { BLOB_STORE_ID: "store_1" } }], stores: [{ id: "store_1", name: "old", count: 3, projects: [{ id: "prj_9" }] }] }, ["--yes"], /Restore the original GATEWAY_SECRET/],
    ];
    await Promise.all(cases.map(async ([init, argv, msg]) => {
      const w = world(init);
      const r = await w.run(argv);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(msg);
      expect(w.writes()).toEqual([]);
    }));
    const w = world();
    expect((await w.run(["--yes"], { env: { PATH: "/nonexistent" } })).out).toContain("npm i -g vercel");
  });

  it("updates a project made with the Deploy Button without adding secrets", async () => {
    const env = { GATEWAY_PASSWORD: "violet harbor lantern", BLOB_STORE_ID: "store_1" };
    const w = world({ projects: [{ id: "prj_9", name: "nikothine-gateway", rootDirectory: null, deployed: 1, env }], stores: [{ id: "store_1", name: "s", count: 3, projects: [{ id: "prj_9" }] }] });
    const r = await w.run(["--yes"]);
    expect(r.out).toContain("Kept the existing password");
    expect(r.code).toBe(0);
    expect(w.writes()).toEqual(["deploy --prod"]);
    expect(w.vars()).toEqual(env);
  });

  it("reports a gateway that never comes up", async () => {
    const w = world();
    const r = await w.run(["--yes"], { fetch: async () => new Response("no", { status: 401 }) });
    expect(r.code).toBe(1);
    expect(r.out).toContain("Deployment Protection");
    expect(r.out).toContain(w.vars().GATEWAY_ADMIN_PASSWORD);
  });
});
