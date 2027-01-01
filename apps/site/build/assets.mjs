import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { repoRoot, siteRoot, trailer } from "./config.mjs";
import { esc } from "./html.mjs";

const WIDTHS = [640, 1280, 1920, 2560];
const cacheDir = path.join(siteRoot, "node_modules/.cache/images");

export const hash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 10);

export function write(outDir, rel, data) {
  const file = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

async function cached(key, make) {
  const file = path.join(cacheDir, key);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const data = await make();
  write(cacheDir, key, data);
  return data;
}

export function darkOf(repoPath) {
  const ext = path.posix.extname(repoPath);
  const base = repoPath.slice(0, -ext.length);
  return base.endsWith("-dark") ? null : `${base}-dark${ext}`;
}

function placeholderSvg(name, dark) {
  const c = dark
    ? { bg: "#161718", side: "#0f1010", card: "#202222", line: "#34383a", ink: "#8d9396" }
    : { bg: "#fafaf9", side: "#efefed", card: "#ffffff", line: "#e2e2df", ink: "#8a8f92" };
  const rows = [0, 1, 2, 3, 4].map((i) => `<rect x="340" y="${250 + i * 110}" width="1000" height="86" rx="12" fill="${c.card}" stroke="${c.line}"/><rect x="372" y="${284 + i * 110}" width="${260 - i * 22}" height="16" rx="8" fill="${c.line}"/>`).join("");
  const nav = [0, 1, 2, 3, 4].map((i) => `<rect x="36" y="${130 + i * 52}" width="180" height="18" rx="9" fill="${c.line}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 900"><rect width="1440" height="900" fill="${c.bg}"/><rect width="270" height="900" fill="${c.side}"/>${nav}<rect x="340" y="110" width="420" height="34" rx="10" fill="${c.line}"/><rect x="340" y="170" width="620" height="16" rx="8" fill="${c.line}"/>${rows}<text x="840" y="860" text-anchor="middle" font-family="monospace" font-size="22" fill="${c.ink}">placeholder: ${esc(name)}</text></svg>`;
}

export class Assets {
  constructor(outDir, { root = repoRoot, placeholders = false } = {}) {
    this.outDir = outDir;
    this.root = root;
    this.placeholders = placeholders;
    this.images = new Map();
    this.missing = [];
  }

  abs(repoPath) {
    return path.join(this.root, repoPath);
  }

  has(repoPath) {
    if (this.placeholders && /^assets\/(screenshots|brand|social|media)\//.test(repoPath)) return false;
    return fs.existsSync(this.abs(repoPath));
  }

  isDir = (repoPath) => {
    try {
      return fs.statSync(this.abs(repoPath)).isDirectory();
    } catch {
      return false;
    }
  };

  /** Prepares web sizes of one image. */
  async prepare(repoPath) {
    if (this.images.has(repoPath)) return this.images.get(repoPath);
    const ext = path.posix.extname(repoPath).toLowerCase();
    const stem = repoPath.replace(/^assets\//, "").slice(0, -ext.length);
    let info;
    if (!this.has(repoPath)) {
      this.missing.push(repoPath);
      const dark = stem.endsWith("-dark");
      const url = `/img/${stem}.svg`;
      write(this.outDir, url, placeholderSvg(path.posix.basename(stem), dark));
      info = { url, srcset: "", width: 1440, height: 900, placeholder: true };
    } else {
      const buf = fs.readFileSync(this.abs(repoPath));
      const h = hash(buf);
      if (ext === ".svg" || ext === ".gif") {
        const url = `/img/${stem}.${h}${ext}`;
        write(this.outDir, url, buf);
        let meta = {};
        try {
          meta = await sharp(buf).metadata();
        } catch {}
        info = { url, srcset: "", width: meta.width ?? 0, height: meta.height ?? 0 };
      } else {
        const { width, height } = await sharp(buf).metadata();
        const max = Math.min(width, WIDTHS.at(-1));
        const widths = [...new Set([...WIDTHS.filter((w) => w < max * 0.9), max])];
        const out = await Promise.all(
          widths.map(async (w) => {
            const data = await cached(`${h}-${w}-v1.webp`, () =>
              sharp(buf).resize({ width: w, withoutEnlargement: true }).webp({ quality: 84, effort: 4, smartSubsample: true }).toBuffer(),
            );
            const url = `/img/${stem}-${w}.${h}.webp`;
            write(this.outDir, url, data);
            return { w, url };
          }),
        );
        const main = out.find((o) => o.w >= 1280) ?? out.at(-1);
        info = { url: main.url, full: out.at(-1).url, srcset: out.map((o) => `${o.url} ${o.w}w`).join(", "), width, height };
      }
    }
    this.images.set(repoPath, info);
    return info;
  }

  async prepareWithDark(repoPath) {
    await this.prepare(repoPath);
    const dark = darkOf(repoPath);
    if (dark && repoPath.startsWith("assets/screenshots/") && (this.has(dark) || !this.has(repoPath))) await this.prepare(dark);
  }

  /**
   * The screenshot a page in `code` shows for `repoPath`. A translated one in
   * `assets/screenshots/<code>/` wins, but only as a complete light and dark
   * pair, so that no page mixes languages between themes. English is the fallback.
   */
  localized(repoPath, code) {
    if (code === "en") return repoPath;
    const m = new RegExp(`^assets/screenshots/(?:${code}/)?([^/]+?)(-dark)?(\\.(?:png|jpe?g|webp))$`, "i").exec(repoPath);
    if (!m) return repoPath;
    const [, name, dark = "", ext] = m;
    const shared = "assets/screenshots/";
    const own = `${shared}${code}/`;
    if (this.has(`${own}${name}${ext}`) && (this.has(`${own}${name}-dark${ext}`) || !this.has(`${shared}${name}-dark${ext}`))) {
      return this.has(`${own}${name}${dark}${ext}`) ? `${own}${name}${dark}${ext}` : `${own}${name}${ext}`;
    }
    const fallback = `${shared}${name}${dark}${ext}`;
    return this.has(fallback) ? fallback : repoPath;
  }

  /** The same assets, with the pictures of one language. */
  for(code) {
    const pick = (p) => this.localized(p, code);
    return {
      logo: this.logo,
      isDir: this.isDir,
      url: (p) => this.url(pick(p)),
      image: (p, opts) => this.image(pick(p), opts),
      shot: (name, opts) => this.image(pick(`assets/screenshots/${name}.png`), opts),
    };
  }

  url = (repoPath) => {
    const i = this.images.get(repoPath);
    return i ? (i.full ?? i.url) : null;
  };

  /**
   * An <img>, or a light and a dark one when both exist. The hidden one of a
   * lazy pair is never downloaded.
   */
  image = (repoPath, { alt = "", sizes = "(max-width: 800px) 100vw, 760px", eager = false, cls = "" } = {}) => {
    const light = this.images.get(repoPath);
    if (!light) return null;
    const dark = this.images.get(darkOf(repoPath) ?? "");
    const dims = light.width ? ` width="${light.width}" height="${light.height}"` : "";
    const set = (i) => (i.srcset ? ` srcset="${i.srcset}" sizes="${sizes}"` : "");
    const c = (extra) => ([cls, extra].filter(Boolean).join(" ") ? ` class="${[cls, extra].filter(Boolean).join(" ")}"` : "");
    if (eager) {
      const img = `<img${c("")} src="${light.url}"${set(light)}${dims} alt="${esc(alt)}" fetchpriority="high">`;
      if (!dark) return img;
      return `<picture data-themed data-light="${light.srcset || light.url}"><source media="(prefers-color-scheme: dark)" srcset="${dark.srcset || dark.url}"${dark.srcset ? ` sizes="${sizes}"` : ""}>${img}</picture>`;
    }
    const img = (i, extra) => `<img${c(extra)} src="${i.url}"${set(i)}${dims} alt="${esc(alt)}" loading="lazy" decoding="async">`;
    return dark ? img(light, "only-light") + img(dark, "only-dark") : img(light, "");
  };

  shot(name, opts) {
    return this.image(`assets/screenshots/${name}.png`, opts);
  }

  brandSource(...names) {
    for (const n of names) if (this.has(`assets/brand/${n}`)) return fs.readFileSync(this.abs(`assets/brand/${n}`));
    return null;
  }

  async brand() {
    const fallback = fs.readFileSync(this.abs("assets/icon.svg"));
    const tile = this.brandSource("tile.svg", "icon.svg") ?? fallback;
    const favicon = this.brandSource("favicon.svg") ?? tile;
    write(this.outDir, "favicon.svg", favicon);
    write(this.outDir, "icon.svg", tile);
    const png = (src, size) => sharp(src, { density: 300 }).resize(size, size, { fit: "contain", background: "#0000" }).png({ compressionLevel: 9 }).toBuffer();
    const exported = async (name, src, size) => this.brandSource(`png/${name}`) ?? png(src, size);

    const apple = this.brandSource("png/apple-touch-icon.png") ?? (await sharp(await png(this.brandSource("icon.svg") ?? tile, 180)).flatten({ background: "#178a58" }).png().toBuffer());
    write(this.outDir, "apple-touch-icon.png", apple);
    write(this.outDir, "icon-192.png", await exported("icon-192.png", tile, 192));
    write(this.outDir, "icon-512.png", await exported("icon-512.png", tile, 512));
    write(this.outDir, "icon-maskable-512.png", await exported("avatar-512.png", this.brandSource("icon.svg") ?? tile, 512));

    const ico = await exported("icon-32.png", favicon, 32);
    const head = Buffer.alloc(22);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(1, 4);
    head[6] = 32;
    head[7] = 32;
    head.writeUInt16LE(1, 10);
    head.writeUInt16LE(32, 12);
    head.writeUInt32LE(ico.length, 14);
    head.writeUInt32LE(22, 18);
    write(this.outDir, "favicon.ico", Buffer.concat([head, ico]));

    const logo = this.brandSource("logo.svg");
    const logoDark = this.brandSource("logo-dark.svg");
    this.logo = null;
    if (logo && logoDark) {
      const [, , w, h] = (/viewBox="([^"]+)"/.exec(logo.toString())?.[1] ?? "0 0 570 96").split(/\s+/).map(Number);
      write(this.outDir, "logo.svg", logo);
      write(this.outDir, "logo-dark.svg", logoDark);
      this.logo = { width: Math.round(w), height: Math.round(h) };
    }

    if (this.has("assets/social/og.png")) {
      const buf = fs.readFileSync(this.abs("assets/social/og.png"));
      write(this.outDir, "og.png", await sharp(buf).resize(1200, 630, { fit: "cover" }).png({ compressionLevel: 9 }).toBuffer());
    } else {
      this.missing.push("assets/social/og.png");
      const bg = await sharp({ create: { width: 1200, height: 630, channels: 4, background: "#fafaf9" } })
        .composite([{ input: await png(tile, 280), left: 460, top: 175 }])
        .png()
        .toBuffer();
      write(this.outDir, "og.png", bg);
    }
  }

  async trailer(locales) {
    for (const { code } of locales) {
      const source = `scripts/media/trailer/captions${code === "en" ? "" : "." + code}.srt`;
      if (!this.has(source)) {
        this.missing.push(source);
        continue;
      }
      const cues = fs.readFileSync(this.abs(source), "utf8").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
      write(this.outDir, `media/trailer.${code}.vtt`, "WEBVTT\n\n" + cues);
    }
    const ready = this.has(trailer.video) && this.has(trailer.poster);
    if (this.has(trailer.video)) {
      fs.mkdirSync(path.join(this.outDir, "media"), { recursive: true });
      fs.copyFileSync(this.abs(trailer.video), path.join(this.outDir, trailer.videoUrl));
    }
    if (this.has(trailer.poster)) {
      write(this.outDir, trailer.posterUrl, await sharp(this.abs(trailer.poster)).resize({ width: 1920, withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer());
    }
    return ready;
  }
}
