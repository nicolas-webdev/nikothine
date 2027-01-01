import fs from "node:fs";
import path from "node:path";
import { site, trailer } from "./config.mjs";
import { decodeEntities } from "./html.mjs";

export function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const f = path.join(dir, e.name);
    return e.isDirectory() ? walk(f, base) : [path.relative(base, f).split(path.sep).join("/")];
  });
}

/** The part of a public path inside the site, or null when it lies outside `base`. */
export function inside(urlPath, base = site.base) {
  if (!base) return urlPath;
  if (urlPath === base) return "/";
  return urlPath.startsWith(`${base}/`) ? urlPath.slice(base.length) : null;
}

/** Maps a path inside the site to a file in dist the way GitHub Pages does. */
export function resolveFile(dir, urlPath) {
  let p;
  try {
    p = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  const rel = p.replace(/^\/+|\/+$/g, "");
  if (rel.split("/").includes("..")) return null;
  const candidates = rel === "" ? ["index.html"] : [rel, `${rel}.html`, `${rel}/index.html`];
  for (const c of candidates) {
    const f = path.join(dir, c);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

export function refsIn(html) {
  const refs = [];
  const body = html.replace(/<pre[\s\S]*?<\/pre>/g, (m) => m.replace(/<code>[\s\S]*?<\/code>/, ""));
  for (const tag of body.matchAll(/<[a-z][^>]*>/gi)) {
    for (const m of tag[0].matchAll(/\s(href|src|poster|srcset|data-light|data-index)="([^"]*)"/g)) {
      const val = decodeEntities(m[2]);
      if (m[1] === "srcset" || m[1] === "data-light") refs.push(...val.split(",").map((s) => s.trim().split(/\s+/)[0]));
      else refs.push(val);
    }
  }
  return refs;
}

const routeOf = (file) => `/${file.replace(/\.html$/, "").replace(/(^|\/)index$/, "$1")}`;

const under = (ref, root) => ref === root || (ref.startsWith(root) && /^[/?#]/.test(ref[root.length]));

/** `allowMissing` holds paths inside the site; `base` is the prefix it is served under. */
export function checkLinks(dir, { allowMissing = [], base = site.base } = {}) {
  const errors = [];
  const ids = new Map();
  const idsOf = (f) => {
    if (!ids.has(f)) ids.set(f, new Set([...fs.readFileSync(f, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => decodeEntities(m[1]))));
    return ids.get(f);
  };
  const check = (ref, from) => {
    if (/^(mailto:|tel:|data:)/.test(ref)) return;
    let target = ref;
    if (under(target, site.url)) target = `${base}${target.slice(site.url.length) || "/"}`;
    else if (/^([a-z]+:)?\/\//i.test(target)) return;
    const u = new URL(target, `http://x${base}${from}`);
    const inner = inside(u.pathname, base);
    if (inner === null) return errors.push(`${from}: link outside ${base}/: ${ref}`);
    if (allowMissing.includes(inner)) return;
    const f = resolveFile(dir, inner);
    if (!f) return errors.push(`${from}: broken link ${ref}`);
    if (u.hash.length > 1 && f.endsWith(".html")) {
      const id = decodeURIComponent(u.hash.slice(1)).replace(/^user-content-/, "");
      if (id !== "top" && !/^L\d+(-L\d+)?$/.test(id) && !idsOf(f).has(id)) errors.push(`${from}: missing anchor ${ref}`);
    }
  };

  for (const file of walk(dir)) {
    if (!file.endsWith(".html")) continue;
    const html = fs.readFileSync(path.join(dir, file), "utf8");
    const seen = new Set();
    for (const m of html.matchAll(/\sid="([^"]+)"/g)) {
      if (seen.has(m[1])) errors.push(`${routeOf(file)}: duplicate id ${m[1]}`);
      seen.add(m[1]);
    }
    for (const ref of refsIn(html)) check(ref, routeOf(file));
  }
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : "");
  for (const m of read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>|\shref="([^"]+)"/g)) check(m[1] ?? m[2], "/sitemap.xml");
  // Each language has its own search index and manifest.
  for (const file of walk(dir)) {
    const name = path.posix.basename(file);
    if (name === "search.json") for (const e of JSON.parse(read(file))) check(e.u, `/${file}`);
    if (name !== "site.webmanifest") continue;
    const manifest = JSON.parse(read(file));
    for (const ref of [manifest.start_url, manifest.scope, ...(manifest.icons ?? []).map((i) => i.src)]) if (ref) check(ref, `/${file}`);
  }
  return [...new Set(errors)];
}

export const optionalMedia = [trailer.videoUrl, trailer.posterUrl];
