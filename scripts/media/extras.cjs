// Captures extra states and element positions for the trailer.
// Usage: node scripts/media/extras.cjs   -> scripts/media/trailer/shots/
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { out } = require("./lib.cjs");
const { start, go } = require("./harness.cjs");

const DIR = path.dirname(out("scripts/media/trailer/shots/boxes.js"));
const boxes = {};

async function save(page, name, marks = {}, clip) {
  await page.mouse.move(1, 799);
  await page.evaluate(() => document.activeElement?.blur?.());
  await page.waitForTimeout(200);
  const found = {};
  for (const [k, loc] of Object.entries(marks)) {
    const b = await loc.first().boundingBox({ timeout: 5000 }).catch(() => null);
    if (!b) { console.warn(`  ! ${name}: no ${k}`); continue; }
    found[k] = [b.x - (clip?.x || 0), b.y - (clip?.y || 0), b.width, b.height].map(Math.round);
  }
  if (clip) found.size = [clip.width, clip.height];
  boxes[name] = found;
  const tmp = path.join(os.tmpdir(), `nk-${name}.png`);
  await page.screenshot({ path: tmp, clip });
  execFileSync("magick", [tmp, "-quality", "90", "-define", "webp:method=5", path.join(DIR, `${name}.webp`)]);
  fs.rmSync(tmp);
  console.log(name, JSON.stringify(found));
}

async function dialog(page, name, marks) {
  const d = page.locator("dialog[open]");
  await d.waitFor();
  await page.waitForTimeout(1200);
  const b = await d.boundingBox();
  const clip = { x: Math.ceil(b.x), y: Math.ceil(b.y), width: Math.floor(b.width) - 1, height: Math.floor(b.height) - 1 };
  await save(page, name, marks(d), clip);
}

(async () => {
  const s = await start();
  const page = await s.open("light");
  const m = page.locator("main");

  await go(s, page, "");
  const cards = m.locator('section[aria-label="Agents"] li');
  await save(page, "home", { problems: m.locator('section[aria-label="Problems"]'), agents: m.locator('section[aria-label="Agents"]'), title: m.locator("h1"),
    ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`a${i}`, cards.nth(i)])) });

  await go(s, page, "skills?view=table&sort=uses");
  await save(page, "skills", { table: m.locator("table").locator(".."), row: m.locator("tbody tr").nth(2) });

  await go(s, page, "profiles");
  await save(page, "profiles", { list: m.locator('ul[aria-label="Profiles"]'), row: m.locator('ul[aria-label="Profiles"] > li').nth(2) });
  await go(s, page, "profiles/frontend");
  await m.locator("button", { hasText: /Turn on/ }).first().click();
  await dialog(page, "profile-turn", (d) => ({ ok: d.getByRole("button", { name: /^Turn on/ }) }));
  await page.keyboard.press("Escape");

  await go(s, page, "sync/github");
  await save(page, "sync", { flow: m.locator('section[aria-label="This Mac and GitHub"]'), up: m.locator('section[aria-label^="Upload"]'), down: m.locator('section[aria-label^="Download"]'), ok: m.getByRole("button", { name: /Upload 1/ }) });

  await go(s, page, "gateway");
  await save(page, "gateway", { top: m.locator("ul.card"), list: m.locator('ul[aria-label="Connectors"]') });

  await go(s, page, "repair/outdated-copy-fx");
  const apply = page.getByRole("button", { name: /Apply repair/ });
  const sec = m.locator("section", { hasText: "What the repair does" }).last();
  await save(page, "repair", { title: m.locator("h1"), section: sec, diff: sec.locator("> *").last(), ok: apply, foot: page.locator("main footer, footer").filter({ has: apply }) });
  await apply.click();
  await page.waitForTimeout(2500);
  const undo = page.getByRole("button", { name: /^Undo/ });
  await save(page, "repaired", { title: m.locator("h1"), list: m.locator("ul.card, .card, .panel"), ok: undo, foot: page.locator("footer").filter({ has: undo }) });

  await undo.first().click();
  await page.waitForTimeout(2000);
  await page.reload();

  const marks = (d) => ({ all: d.getByRole("button", { name: /Select all|Clear/ }), agents: d.getByRole("group", { name: "Agents" }), ok: d.getByRole("button", { name: /^Install/ }) });
  await go(s, page, "discover/skills?repo=maya-builds-demo/team-skills");
  await m.locator("li button").first().click();
  await page.getByText("Keep in the Library").waitFor({ timeout: 30000 });
  await page.setViewportSize({ width: 1280, height: 1100 });
  await dialog(page, "install-one", marks);
  await page.getByRole("button", { name: "Select all" }).click();
  await dialog(page, "install-all", marks);
  await page.keyboard.press("Escape");

  const d = await s.dashboard("light");
  await d.goto(`${s.gw}/approvals`);
  await d.locator("article").first().waitFor();
  await save(d, "approvals", { first: d.locator("article"), second: d.locator("article").nth(1), ok: d.getByRole("button", { name: "Approve once" }) });
  await d.getByRole("button", { name: "Approve once" }).first().click();
  await d.waitForTimeout(800);
  await save(d, "approved", { first: d.locator("article"), recent: d.locator(".card") });

  fs.writeFileSync(path.join(DIR, "boxes.js"), `window.BOXES = ${JSON.stringify(boxes, null, 1)};\n`);
  await s.close();
})().catch((e) => { console.error(e); process.exit(1); });
