// Captures the product screenshots in light and dark at 2x.
// Usage: node scripts/media/capture.cjs [--lang=ja] [name...]   (see scripts/media/README.md)
const fs = require("node:fs");
const path = require("node:path");
const { out, optimize } = require("./lib.cjs");
const { start, go } = require("./harness.cjs");

const SHOTS = {
  home: "",
  skills: "skills?view=table&sort=uses",
  skill: "skills/api-design",
  mcp: "mcp",
  profiles: "profiles",
  sync: "sync/github",
  repair: "repair/outdated-copy-fx",
  // Browse the repository from the demo data.
  discover: "discover/skills?repo=maya-builds-demo/team-skills",
  gateway: "gateway",
};
const BAD = /verify-|fixture|\/tmp\/|\/private\/|\/var\/folders|127\.0\.0\.1|localhost|only in the app|only from the app|Could not (read|compare|load|reach)|Something went wrong|Not working|vercel/i;

function inspect(bad) {
  const re = new RegExp(bad, "i");
  const problems = [];
  const text = document.body.innerText;
  const hit = text.match(re);
  if (hit) problems.push(`shows "${text.slice(Math.max(0, hit.index - 40), hit.index + 60).replace(/\s+/g, " ")}"`);
  const main = document.querySelector("main") || document.body;
  if (main.innerText.trim().length < 120) problems.push("looks empty");
  if (main.scrollWidth > main.clientWidth + 1) problems.push("scrolls sideways");
  for (const img of document.images) if (img.complete && !img.naturalWidth) problems.push(`broken image ${img.src.slice(0, 60)}`);
  for (const el of document.querySelectorAll('[role="alert"]')) if (el.offsetParent && el.innerText.trim()) problems.push(`alert: ${el.innerText.trim()}`);
  // Text cut off by its own box.
  for (const el of document.querySelectorAll("h1, h2, h3, button, a, th, label")) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.top > innerHeight || r.bottom < 0) continue;
    const cs = getComputedStyle(el);
    if (cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 2 && el.innerText.trim()) problems.push(`clipped: ${el.innerText.trim().slice(0, 40)}`);
    if (r.right > innerWidth + 1) problems.push(`off screen: ${el.innerText.trim().slice(0, 40)}`);
  }
  return problems;
}

async function shoot(page, file, language) {
  const actual = await page.locator("html").getAttribute("lang");
  if (actual !== language) throw new Error(`Expected ${language}, got ${actual} for ${path.basename(file)}`);
  await page.mouse.move(1279, 799);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(150);
  const problems = await page.evaluate(inspect, BAD.source);
  if (problems.length) console.warn(`  ! ${path.basename(file)}: ${problems.join("; ")}`);
  await page.screenshot({ path: file });
  optimize(file);
  console.log(`${path.relative(process.cwd(), file)} ${Math.round(fs.statSync(file).size / 1024)} KB`);
}

(async () => {
  const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const want = (n) => !only.length || only.includes(n);
  const language = process.argv.find((a) => a.startsWith("--lang="))?.slice(7) ?? "en";
  if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(language)) throw new Error("Invalid language");
  const folder = language === "en" ? "assets/screenshots" : `assets/screenshots/${language}`;
  const s = await start({ language });
  for (const theme of ["light", "dark"]) {
    const suffix = theme === "dark" ? "-dark" : "";
    const page = await s.open(theme);
    for (const [name, route] of Object.entries(SHOTS)) if (want(name)) { await go(s, page, route); await shoot(page, out(folder, `${name}${suffix}.png`), language); }
    const d = await s.dashboard(theme);
    const dash = async (route, file) => { await d.goto(`${s.gw}/${route}`); await d.waitForLoadState("networkidle"); await d.waitForTimeout(500); await shoot(d, file, language); };
    if (want("dashboard")) await dash("connectors", out(folder, `dashboard${suffix}.png`));
    await page.context().close();
    await d.context().close();
  }
  await s.close();
})().catch((e) => { console.error(e); process.exit(1); });
