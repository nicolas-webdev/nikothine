// Builds the brand kit in assets/brand. Usage: node scripts/media/brand.cjs
const fs = require("node:fs");
const { playwright, out, optimize } = require("./lib.cjs");
const word = require("./wordmark.json"); // "nikothine", Inter SemiBold (OFL), outlined at 100 units

const G1 = "#2fc184", G2 = "#0c7a4a", INK = "#17191a", GROUND = "#fafaf9";
const n = (v) => +v.toFixed(2);

/** The doorway: an n with a square left shoulder, an arched right one and a dot inside. */
function door({ x = 0, y = 0, w = 256, h = 248, stem = 70, r = 10, dot = 39, lift = 0 } = {}) {
  const R = w / 2, cx = x + R, cy = y + R, ri = R - stem, b = y + h, X = x + w;
  const d = [
    `M${n(x)} ${n(b - r)}V${n(y + r)}`,
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}` : "",
    `H${n(cx)}A${n(R)} ${n(R)} 0 0 1 ${n(X)} ${n(cy)}V${n(b - r)}`,
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(X - r)} ${n(b)}` : "",
    `H${n(cx + ri + r)}`,
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(cx + ri)} ${n(b - r)}` : "",
    `V${n(cy)}A${n(ri)} ${n(ri)} 0 0 0 ${n(cx - ri)} ${n(cy)}V${n(b - r)}`,
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(cx - ri - r)} ${n(b)}` : "",
    `H${n(x + r)}`,
    r ? `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(b - r)}` : "",
    "Z",
  ].join("");
  const dy = b - dot - lift;
  const c = `M${n(cx - dot)} ${n(dy)}a${n(dot)} ${n(dot)} 0 1 0 ${n(dot * 2)} 0a${n(dot)} ${n(dot)} 0 1 0 ${n(-dot * 2)} 0Z`;
  return d + c;
}

const scaled = (x, y, s, extra = {}) => door({ x, y, w: 256 * s, h: 248 * s, stem: 70 * s, r: 10 * s, dot: 39 * s, ...extra });

const grad = (y1, y2, id = "nk-green") =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="${n(y1)}" x2="0" y2="${n(y2)}"><stop stop-color="${G1}"/><stop offset="1" stop-color="${G2}"/></linearGradient>`;

const svg = (vb, body, size = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${size} role="img" aria-label="nikothine"><title>nikothine</title>${body}</svg>\n`;

/** A continuous-corner square, closer to a macOS icon than a plain rounded rect. */
function squircle(x, y, s, inset = 0) {
  x += inset; y += inset; s -= inset * 2;
  const k = s * 0.36, c = s * 0.075;
  const X = x + s, Y = y + s;
  return `M${n(x + k)} ${n(y)}H${n(X - k)}C${n(X - c)} ${n(y)} ${n(X)} ${n(y + c)} ${n(X)} ${n(y + k)}V${n(Y - k)}C${n(X)} ${n(Y - c)} ${n(X - c)} ${n(Y)} ${n(X - k)} ${n(Y)}H${n(x + k)}C${n(x + c)} ${n(Y)} ${n(x)} ${n(Y - c)} ${n(x)} ${n(Y - k)}V${n(y + k)}C${n(x)} ${n(y + c)} ${n(x + c)} ${n(y)} ${n(x + k)} ${n(y)}Z`;
}

function tile(x, y, s, { shadow = true, fill = 0.56 } = {}) {
  const k = (s * fill) / 256;
  const mx = x + (s - 256 * k) / 2, my = y + (s - 248 * k) / 2 + s * 0.004;
  return `<defs>${grad(y, y + s)}` +
    `<linearGradient id="nk-edge" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".45"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity=".14"/></linearGradient>` +
    (shadow ? `<filter id="nk-lift" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="${n(s * 0.012)}" stdDeviation="${n(s * 0.014)}" flood-color="#043d24" flood-opacity=".28"/></filter>` : "") +
    `</defs><path d="${squircle(x, y, s)}" fill="url(#nk-green)"/>` +
    `<path d="${scaled(mx, my, k)}" fill="#fff"${shadow ? ' filter="url(#nk-lift)"' : ""}/>` +
    `<path d="${squircle(x, y, s, s * 0.004)}" fill="none" stroke="url(#nk-edge)" stroke-width="${n(s * 0.008)}"/>`;
}

function logo(ink) {
  // Mark height 96; wordmark x-height 60% of that, optically centred.
  const H = 96, k = H / 248, mw = 256 * k, gap = 30;
  const t = (H * 0.6) / word.xh;
  const base = H / 2 + (word.xh * t) / 2 + 6;
  const W = Math.ceil(mw + gap + word.w * t);
  return svg(`0 0 ${W} ${H}`, `<defs>${grad(0, H)}</defs><path d="${scaled(0, 0, k)}" fill="url(#nk-green)"/>` +
    `<path transform="translate(${n(mw + gap)} ${n(base)}) scale(${t.toFixed(4)})" d="${word.d}" fill="${ink}"/>`, ` width="${W}" height="${H}"`);
}

const iconK = 560 / 256;
const files = {
  "mark.svg": svg("0 -4 256 256", `<defs>${grad(0, 248)}</defs><path d="${door()}" fill="url(#nk-green)"/>`),
  "mark-mono.svg": svg("0 -4 256 256", `<path d="${door()}" fill="currentColor"/>`),
  "icon.svg": svg("0 0 1024 1024", `<defs>${grad(0, 1024)}<filter id="nk-lift" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#043d24" flood-opacity=".28"/></filter></defs>` +
    `<rect width="1024" height="1024" fill="url(#nk-green)"/><path d="${scaled(232, 512 - 124 * iconK + 4, iconK)}" fill="#fff" filter="url(#nk-lift)"/>`),
  "app-icon.svg": svg("0 0 1024 1024", tile(100, 100, 824)),
  "tile.svg": svg("0 0 512 512", tile(0, 0, 512)),
  "favicon.svg": svg("0 0 32 32", `<defs>${grad(0, 32)}</defs><rect width="32" height="32" rx="7" fill="url(#nk-green)"/>` +
    `<path d="${door({ x: 6, y: 6, w: 20, h: 20, stem: 5, r: 0.75, dot: 3 })}" fill="#fff"/>`),
  "logo.svg": logo(INK),
  "logo-dark.svg": logo(GROUND),
};

for (const [name, body] of Object.entries(files)) fs.writeFileSync(out("assets/brand", name), body);

(async () => {
  const browser = await playwright().chromium.launch();
  const page = await browser.newPage();
  async function png(name, file, w, h = w) {
    const body = files[name].replace(/ width="\d+" height="\d+"/, "");
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<style>html,body{margin:0;background:transparent;color:${INK}}svg{display:block;width:${w}px;height:${h}px}</style>${body}`);
    const target = out("assets/brand/png", file);
    await page.screenshot({ path: target, omitBackground: true });
    optimize(target);
  }
  for (const s of [16, 32, 48, 64, 128, 192, 256, 512, 1024]) {
    await png(s <= 48 ? "favicon.svg" : "tile.svg", `icon-${s}.png`, s);
    await png("app-icon.svg", `app-icon-${s}.png`, s);
  }
  for (const s of [64, 128, 256, 512]) await png("mark.svg", `mark-${s}.png`, s);
  for (const s of [256, 512, 1024]) await png("icon.svg", `avatar-${s}.png`, s);
  await png("icon.svg", "apple-touch-icon.png", 180);
  const W = +files["logo.svg"].match(/width="(\d+)"/)[1];
  for (const name of ["logo", "logo-dark"]) await png(`${name}.svg`, `${name}.png`, W * 3, 288);
  await browser.close();
})();
