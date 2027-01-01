// Serves the real app over the demo home and opens it in Playwright.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { ROOT, playwright } = require("./lib.cjs");

const APP = path.resolve(process.env.NIKOTHINE_MEDIA_APP || ROOT);
const CLI = path.resolve(process.env.NIKOTHINE_MEDIA_CLI || path.join(ROOT, "target/release/nikothine"));
const STATE = path.resolve(process.env.NIKOTHINE_MEDIA_STATE || path.join(os.tmpdir(), "nikothine-media"));
const PORT = Number(process.env.NIKOTHINE_MEDIA_PORT || 5440);
const GW_PORT = Number(process.env.NIKOTHINE_MEDIA_GW_PORT || 4540);
const SHOWN_HOME = "/Users/maya";
const GATEWAY = "https://gateway.example.com";

const children = [];
const stop = () => children.forEach((c) => c.kill());
process.on("exit", stop);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(1));

async function serve(args, opts, url) {
  const child = spawn(process.execPath, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 150; i++) {
    if (child.exitCode !== null) throw new Error(log);
    try { if ((await fetch(url)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not start\n${log}`);
}

const GB = 2 ** 30;
const STATUS = {
  resources: { cpu: 18, hostname: "maya-macbook-pro", memory: { total: 36 * GB, used: 17.4 * GB }, disk: { total: 994e9, used: 412e9 } },
};

const CONNECTORS = [["github", "GitHub", 26], ["linear", "Linear", 18], ["notion", "Notion", 15], ["sentry", "Sentry", 13]];
const GATEWAY_STATUS = {
  state: "connected", url: GATEWAY, machine: "MacBook Pro", machine_id: "m1", dashboard_url: `${GATEWAY}/`, approvals_url: `${GATEWAY}/approvals`,
  pending_approvals: 2, can_add: true, pending_agents: [], claimable_agents: [],
  agents: [
    { agent: "claude_code", profile: "Development", enabled: true, tools: 72, setup: "added" },
    { agent: "codex", profile: "Development", enabled: true, tools: 72, setup: "added" },
    { agent: "grok", profile: "Research", enabled: true, tools: 49, setup: "added" },
    { agent: "open_code", profile: "Research", enabled: true, tools: 49, setup: "added" },
  ],
  connectors: CONNECTORS.map(([id, name, tools]) => ({ id, name, status: "connected", tools })),
};

async function start({ reseed = true, gateway = true, language = "en" } = {}) {
  if (reseed) execFileSync(process.execPath, [path.join(__dirname, "seed.cjs"), STATE, language], { stdio: ["ignore", "ignore", "inherit"] });
  const home = fs.realpathSync(path.join(STATE, "maya"));
  const vite = [path.join(APP, "apps/desktop/node_modules/vite/bin/vite.js"), path.join(APP, "node_modules/vite/bin/vite.js")].find((f) => fs.existsSync(f));
  const base = `http://localhost:${PORT}`;
  await serve([vite, "--port", String(PORT), "--strictPort", "--bypass-lock"], {
    cwd: path.join(APP, "apps/desktop"),
    env: { HOME: home, NIKOTHINE_DEV_HOME: home, NIKOTHINE_DEV_CLI: CLI, PATH: `${home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: os.tmpdir() },
  }, base);
  if (gateway) await serve([path.join(__dirname, "gateway-serve.mjs")], { env: { ...process.env, NIKOTHINE_MEDIA_GW_PORT: String(GW_PORT) } }, `http://127.0.0.1:${GW_PORT}/`);
  const browser = await playwright().chromium.launch();

  /** A page of the app. Paths of the demo home read as /Users/maya. */
  async function open(theme, { scale = 2, width = 1280, height = 800, storage = {} } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, locale: language === "en" ? "en-US" : language, reducedMotion: "reduce" });
    await ctx.addInitScript((s) => { if (!sessionStorage.seeded) { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); sessionStorage.seeded = "1"; } },
      { "onboarding-dismissed": "yes", theme, "managed-destinations": JSON.stringify([{ host: "mac-studio", port: null }, { host: "build-server", port: null }]), ...storage });
    const there = (t) => t.split(home).join(SHOWN_HOME);
    const back = (t) => t.split(SHOWN_HOME).join(home).split(encodeURIComponent(SHOWN_HOME)).join(encodeURIComponent(home));
    await ctx.route("**/cli/**", async (route) => {
      const req = route.request();
      const name = new URL(req.url()).pathname.slice(5);
      const json = (v) => route.fulfill({ status: 200, headers: { "x-home": SHOWN_HOME }, body: JSON.stringify(v) });
      if (name === "status") return json(STATUS);
      if (name === "rpc/gateway_status") return json(GATEWAY_STATUS);
      if (name === "rpc/gateway") {
        const op = JSON.parse(req.postData() || "{}").op;
        if (op === "status") return json(GATEWAY_STATUS);
        if (op === "pairing") return json(null);
        if (op === "installed") return json(GATEWAY_STATUS.agents.map((a) => a.agent));
      }
      try {
        const res = await route.fetch({ url: back(req.url()), postData: req.postData() ? back(req.postData()) : undefined });
        await route.fulfill({ status: res.status(), headers: { "x-home": SHOWN_HOME }, body: there(await res.text()) });
      } catch {}
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => console.error("page error:", e.message));
    return page;
  }

  async function dashboard(theme, { scale = 2, width = 1280, height = 800 } = {}) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, colorScheme: theme, locale: language === "en" ? "en-US" : language, reducedMotion: "reduce" });
    return ctx.newPage();
  }

  return { browser, base, gw: `http://127.0.0.1:${GW_PORT}`, home, open, dashboard, close: async () => { await browser.close(); stop(); } };
}

async function settle(page, ms = 700) {
  await page.waitForFunction(() => !!document.querySelector("main")?.innerText.trim() && !document.querySelector("main .skeleton-line"), null, { timeout: 30000 });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(ms);
  await page.waitForFunction(() => !document.querySelector("main .skeleton-line"), null, { timeout: 30000 });
}

/** Fills the corner the layout keeps free for the macOS window buttons. */
function chrome() {
  if (document.getElementById("media-lights")) return;
  const style = document.createElement("style");
  style.textContent = "*{scrollbar-width:none!important;scrollbar-gutter:auto!important}*::-webkit-scrollbar{display:none}";
  document.head.append(style);
  const bar = document.querySelector('nav[data-sidebar] [data-tauri-drag-region]');
  if (!bar) return;
  const r = bar.getBoundingClientRect();
  const lights = document.createElement("div");
  lights.id = "media-lights";
  lights.style.cssText = `position:fixed;left:20px;top:${r.top + r.height / 2 - 6}px;display:flex;gap:8px;z-index:5;pointer-events:none`;
  for (const c of ["#ff5f57", "#febc2e", "#28c840"]) {
    const d = document.createElement("i");
    d.style.cssText = `width:12px;height:12px;border-radius:50%;background:${c};box-shadow:inset 0 0 0 .5px #0003`;
    lights.append(d);
  }
  document.body.append(lights);
}

async function go(s, page, route) {
  if (!page.url().startsWith(s.base)) await page.goto(`${s.base}/#/${route}`);
  else await page.evaluate((r) => { location.hash = `#/${r}`; }, route);
  await settle(page, route.startsWith("skills") ? 1800 : 900);
  await page.evaluate(() => { document.querySelector("main").scrollTop = 0; });
  await page.evaluate(chrome);
}

module.exports = { start, settle, go, STATE };
