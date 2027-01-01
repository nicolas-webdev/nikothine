// Composes social cards and other images from the screenshots.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { ROOT, playwright, out, optimize } = require("./lib.cjs");

const url = (...p) => pathToFileURL(path.join(ROOT, ...p)).href;
const shot = (n) => url("assets/screenshots", `${n}.png`);
const brand = (n) => url("assets/brand", n);

const CSS = `
*{box-sizing:border-box;margin:0}
html,body{width:100%;height:100%;overflow:hidden}
body{font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Inter","Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;position:relative;background:#f4f4f1;color:#17191a;--soft:#5a5f62;--accent:#126a45;--edge:#0000001f;--shadow:0 30px 70px -20px #1c2a2340,0 8px 20px -8px #1c2a2326}
body.light{background:radial-gradient(90% 80% at 85% 110%,#d5ecdf 0%,#d5ecdf00 60%),linear-gradient(#fafaf9,#f1f1ee)}
body.dark{background:radial-gradient(90% 80% at 85% 110%,#12392a 0%,#12392a00 60%),linear-gradient(#17191a,#101111);color:#f4f5f4;--soft:#a9aeb0;--accent:#6fd3a6;--edge:#ffffff2b;--shadow:0 30px 80px -20px #000c,0 8px 20px -8px #0008}
body.green{background:linear-gradient(160deg,#177a50,#0a5534);color:#fff;--soft:#eaf6ef;--accent:#eaf6ef;--edge:#ffffff40;--shadow:0 30px 80px -20px #02281acc,0 8px 20px -8px #02281a80}
.abs{position:absolute}
h1{font-weight:700;letter-spacing:-.028em;line-height:1.06;text-wrap:balance}
p{color:var(--soft);line-height:1.4;letter-spacing:-.008em;text-wrap:balance}
.eyebrow{color:var(--accent);font-weight:600;letter-spacing:.01em}
.win{position:absolute;overflow:hidden;border-radius:14px;box-shadow:0 0 0 1px var(--edge),var(--shadow);background:#fff}
.win img{display:block;position:absolute;max-width:none}
.head{position:absolute;left:0;right:0;text-align:center;padding:0 80px}
`;

/** A window showing part of a 1280x800 screenshot. crop = [x, y, w, h] in CSS pixels of the shot. */
function win(src, x, y, w, crop = [0, 0, 1280, 800], extra = "", full = 1280) {
  const [cx, cy, cw, ch] = crop;
  const k = w / cw;
  return `<div class="win" style="left:${Math.round(x)}px;top:${Math.round(y)}px;width:${Math.round(w)}px;height:${Math.round(ch * k)}px;${extra}"><img src="${src}" style="left:${-cx * k}px;top:${-cy * k}px;width:${full * k}px"></div>`;
}

const page = (theme, body, css = "") => `<!doctype html><meta charset="utf-8"><style>${CSS}${css}</style><body class="${theme}">${body}</body>`;

/** Checks that text fits, stays inside the safe area and is not covered. */
function audit(safe) {
  const problems = [];
  const wins = [...document.querySelectorAll(".win")].map((w) => w.getBoundingClientRect());
  for (const img of document.images) if (!img.naturalWidth) problems.push(`missing ${img.src}`);
  for (const el of document.querySelectorAll("h1,p,.eyebrow,.check")) {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = el.tagName === "IMG" ? el.getBoundingClientRect() : range.getBoundingClientRect();
    const t = el.textContent.slice(0, 30);
    if (r.left < safe || r.top < safe || r.right > innerWidth - safe || r.bottom > innerHeight - safe) problems.push(`outside safe area: ${t} ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
    for (const w of wins) if (r.left < w.right && r.right > w.left && r.top < w.bottom + 12 && r.bottom > w.top - 12) problems.push(`too close to a window: ${t}`);
    const lines = Math.round(r.height / parseFloat(getComputedStyle(el).lineHeight || 0));
    if (el.dataset.lines && lines > +el.dataset.lines) problems.push(`${lines} lines: ${t}`);
  }
  return problems;
}

async function composer() {
  const browser = await playwright().chromium.launch();
  const tmp = path.join(require("node:os").tmpdir(), `nk-compose-${process.pid}.html`);
  async function render(html, file, w, h, { scale = 1, safe = 32, limit = 900_000 } = {}) {
    fs.writeFileSync(tmp, html);
    const p = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
    await p.goto(pathToFileURL(tmp).href);
    await p.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
    const problems = await p.evaluate(audit, safe);
    if (problems.length) console.warn(`  ! ${path.basename(file)}: ${problems.join("; ")}`);
    const target = path.isAbsolute(file) ? file : out(file);
    await p.screenshot({ path: target, ...(target.endsWith(".jpg") ? { type: "jpeg", quality: 88 } : {}) });
    if (target.endsWith(".png")) optimize(target, limit);
    await p.close();
    console.log(`${file} ${Math.round(fs.statSync(target).size / 1024)} KB`);
  }
  return { render, close: async () => { fs.rmSync(tmp, { force: true }); await browser.close(); } };
}

/** The logo, centred, with an optional short label beside it. */
function lockup(theme, h, gap, badge) {
  const img = `<img class="check" src="${brand(theme === "light" ? "logo.svg" : "logo-dark.svg")}" style="display:block;height:${h}px${badge ? "" : `;margin:0 auto ${gap}px`}">`;
  if (!badge) return img;
  return `<div style="display:flex;align-items:center;justify-content:center;gap:${h * 0.6}px;margin-bottom:${gap}px">${img}` +
    `<div class="eyebrow check" data-lines="1" style="white-space:nowrap;font-size:${h * 0.56}px;line-height:1.2;padding:${h * 0.2}px ${h * 0.5}px;border-radius:999px;box-shadow:inset 0 0 0 ${Math.max(1, h / 24)}px color-mix(in srgb,var(--accent) 40%,transparent)">${badge}</div></div>`;
}

/** Logo, headline and one line above a large window that runs off the bottom edge. */
function hero(w, h, { theme = "light", image = "home", title = "Every coding agent. One setup.", sub = "See, fix and sync skills, MCP servers and instructions across your coding agents.", crop = [0, 0, 1280, 800], width, badge } = {}) {
  const k = h / 630, ww = Math.round(width ? w * width : Math.min(w - 160 * k, 1000 * k)), top = Math.round(240 * k);
  return page(theme, `
  <div class="head" style="top:${42 * k}px;padding:0 ${60 * k}px">
    ${lockup(theme, 32 * k, 20 * k, badge)}
    <h1 data-lines="1" style="font-size:${54 * k}px;white-space:nowrap">${title}</h1>
    <p data-lines="1" style="font-size:${22 * k}px;margin-top:${10 * k}px;white-space:nowrap">${sub}</p>
  </div>
  ${win(shot(image), Math.round((w - ww) / 2), top, ww, crop)}`);
}

module.exports = { composer, page, win, hero, lockup, shot, brand, url };
