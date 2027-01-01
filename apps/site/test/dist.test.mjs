import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSite } from "../build/site.mjs";
import { checkLinks, resolveFile, walk, optionalMedia, refsIn, inside } from "../build/linkcheck.mjs";
import { serve } from "../build/serve.mjs";
import { spawnSync } from "node:child_process";
import { site, siteRoot, docSlugs, contributorSlugs, downloads, license, csp, withBase } from "../build/config.mjs";
import { en, ja, locales } from "../build/locales/index.mjs";
import { search } from "../src/search.js";
import { esc } from "../build/html.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nikothine-site-"));
const read = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const draft = process.env.SITE_DRAFT === "1";
let result;

before(async () => {
  result = await buildSite({ outDir: dir, strict: !draft, log: () => {} });
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("required pages and files exist", () => {
  for (const r of ["/", "/download", "/docs", "/changelog", "/404", ...docSlugs.map((s) => `/docs/${s}`)]) {
    assert.ok(resolveFile(dir, r), `missing ${r}`);
  }
  for (const f of ["index.html", "404.html", "docs.html", "docs/sync.html", ".nojekyll"]) assert.ok(fs.existsSync(path.join(dir, f)), `missing ${f}`);
  for (const f of ["sitemap.xml", "robots.txt", "site.webmanifest", "favicon.ico", "favicon.svg", "apple-touch-icon.png", "og.png", "search.json"]) {
    assert.ok(fs.statSync(path.join(dir, f)).size > 0, `missing ${f}`);
  }
});

test("no broken internal links", () => {
  assert.deepEqual(checkLinks(dir, { allowMissing: result.trailerReady ? [] : optionalMedia }), []);
});

test("the link checker notices broken links", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nikothine-links-"));
  fs.writeFileSync(path.join(tmp, "index.html"), '<a href="/nope">x</a><a href="#gone">y</a>');
  assert.equal(checkLinks(tmp, { base: "" }).length, 2);
  fs.writeFileSync(path.join(tmp, "index.html"), '<a href="/sub/">ok</a><a href="/">outside</a><img srcset="/sub/a.png 1x, /a.png 2x">');
  fs.writeFileSync(path.join(tmp, "a.png"), "");
  assert.deepEqual(checkLinks(tmp, { base: "/sub" }), ["/: link outside /sub/: /", "/: link outside /sub/: /a.png"]);
  fs.rmSync(tmp, { recursive: true });
});

test("every page has metadata and loads nothing from elsewhere", () => {
  for (const f of walk(dir).filter((f) => f.endsWith(".html"))) {
    const html = read(f);
    assert.equal(html.match(/<h1[\s>]/g)?.length, 1, `${f}: one h1`);
    assert.match(html, /<title>[^<]+<\/title>/, f);
    assert.match(html, /<meta name="description" content="[^"]+">/, f);
    assert.match(html, /property="og:image"/, f);
    assert.match(html, /name="twitter:card"/, f);
    if (!f.endsWith("404.html")) assert.ok(html.includes(`<link rel="canonical" href="${site.url}/`), f);
    assert.ok(html.includes(`<meta property="og:url" content="${site.url}/`), f);
    assert.ok(html.includes(`<meta property="og:image" content="${site.url}/og.png">`), f);
    const policy = html.indexOf(`<meta http-equiv="Content-Security-Policy" content="${csp}">`);
    assert.ok(policy > 0 && policy < html.indexOf("<script"), `${f}: CSP must come before any script`);
    for (const ref of refsIn(html)) if (/^\/(?!\/)/.test(ref)) assert.ok(inside(ref) !== null, `${f}: ${ref} is outside the base path`);
    assert.doesNotMatch(html, /<(img|script|source|video|iframe|link)\b[^>]*\s(src|srcset|poster)="(https?:)?\/\//, f);
    assert.doesNotMatch(html, /<link rel="(stylesheet|preload|preconnect)"[^>]*href="https?:/, f);
    assert.doesNotMatch(html, /<script(?![^>]*(src=|application\/ld\+json))/, f);
    assert.doesNotMatch(html, /<[a-z][^>]*\sstyle="/, `${f}: inline style breaks the CSP`);
    assert.doesNotMatch(html, /<img(?![^>]*\salt=)/, `${f}: image without alt`);
  }
});

test("landing page content", () => {
  const html = read("index.html");
  assert.ok(html.includes(site.headline.split(". ")[0]));
  assert.ok(html.includes(`data-copy="${site.install}"`));
  assert.match(html, /<video[^>]*preload="none"/);
  assert.match(html, /Open Anyway/);
  assert.ok(html.includes(license.short));
  assert.match(html, /free and open source/i);
  assert.ok(html.includes(`href="${site.repo}" aria-label="Star ${site.name} on GitHub"`));
  assert.ok(html.includes(`class="btn btn-deploy " href="${esc(site.deployGateway)}"`));
  for (const asset of ["nikothine-macos-x64.dmg", "nikothine-macos-x64.app.tar.gz", "nikothine-cli-macos-x64.tar.gz"]) {
    assert.ok(html.includes(site.download(asset)), asset);
  }
  const ld = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(html)[1]);
  assert.equal(ld["@type"], "SoftwareApplication");
  assert.equal(ld.softwareVersion, site.version);
  for (const page of [html, read("download.html")]) {
    for (const d of downloads) for (const f of d.files) assert.ok(page.includes(site.download(f.asset)), f.asset);
    assert.doesNotMatch(page, /\u2014/i);
  }
});

test("the static feature tour pairs every chapter with its image and navigation link", () => {
  const html = read("index.html");
  for (const id of ["see", "fix", "add", "profiles"]) {
    const start = html.indexOf(`<section class="chapter" id="${id}"`);
    assert.ok(start >= 0, id);
    const chapter = html.slice(start, html.indexOf("</section>", start));
    assert.ok(chapter.includes(`<h2 id="${id}-h">`), id);
    assert.match(chapter, /<img [^>]*alt="[^"]+"/, id);
    assert.ok(html.includes(`href="#${id}"`), id);
  }
});

test("the enlarged tour examples agree with the launch screenshots", () => {
  const html = read("index.html");
  const matrix = html.match(/<div class="matrix">([\s\S]+?)<\/div>/)[1];
  for (const skill of ["code-review", "test-first", "debugging"]) {
    assert.ok(matrix.includes(`<b>${skill}</b>${'<i class="on"></i>'.repeat(3)}`), skill);
  }
  assert.match(html, /Run the full test suite before every commit\./);
  assert.match(html, /Run the tests for the code you touched\./);
  assert.match(html, /<div class="fan"><b>.* api-review<\/b>/);
});

test("doc pages have navigation", () => {
  const html = read(`docs/${docSlugs[1]}.html`);
  assert.match(html, new RegExp(`href="${site.base}/docs/${docSlugs[0]}" rel="prev"`));
  assert.match(html, new RegExp(`href="${site.base}/docs/${docSlugs[2]}" rel="next"`));
  assert.doesNotMatch(html.split('<aside class="side">')[1].split("</aside>")[0], /architecture/);
});

test("sitemap and robots", () => {
  assert.ok(read("sitemap.xml").includes(`<loc>${site.url}/docs/getting-started</loc>`));
  assert.ok(!read("sitemap.xml").includes("404"));
  assert.ok(read("robots.txt").includes(`Sitemap: ${site.url}/sitemap.xml`));
});

test("the gateway guide has a local deploy button", { skip: draft }, () => {
  for (const file of ["docs/gateway.html", "ja/docs/gateway.html"]) {
    const html = read(file);
    assert.ok(html.includes(`class="btn btn-deploy " href="${esc(site.deployGateway)}"`), file);
    assert.doesNotMatch(html, /vercel\.com\/button/);
  }
});

test("search, manifest and the local server use the base path", async () => {
  const index = JSON.parse(read("search.json"));
  assert.ok(index.length > 0);
  for (const e of index) assert.ok(e.u.startsWith(withBase("/docs/")), e.u);
  assert.ok(read("docs.html").includes(`data-index="${withBase("/search.json")}"`));
  assert.equal(JSON.parse(read("site.webmanifest")).start_url, withBase("/"));

  const server = await serve(dir, 0);
  const at = (p) => fetch(`http://127.0.0.1:${server.address().port}${p}`, { redirect: "manual" });
  try {
    assert.equal((await at(withBase("/"))).status, 200);
    assert.match(await (await at(withBase("/docs/sync"))).text(), /<h1/);
    assert.equal((await at(withBase("/search.json"))).status, 200);
    const lost = await at(withBase("/docs/missing/page"));
    assert.equal(lost.status, 404);
    assert.match(await lost.text(), /Page not found/);
    if (site.base) {
      assert.equal((await at(site.base)).headers.get("location"), `${site.base}/`);
      assert.equal((await at("/search.json")).status, 404);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

const pages = () => walk(dir).filter((f) => f.endsWith(".html"));
const languageOf = (file) => (file.startsWith("ja/") ? ja : en);
const routeOf = (file) => `/${file.slice(languageOf(file) === ja ? 3 : 0).replace(/\.html$/, "").replace(/^index$/, "")}`;
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);

test("every page exists in both languages under the same route", () => {
  const own = (t) => pages().filter((f) => languageOf(f) === t).map(routeOf).sort();
  assert.deepEqual(own(ja), own(en));
  for (const r of ["/ja/", "/ja/download", "/ja/docs", "/ja/changelog", "/ja/404", ...docSlugs.map((s) => `/ja/docs/${s}`)]) {
    assert.ok(resolveFile(dir, r), `missing ${r}`);
  }
  for (const slug of contributorSlugs) assert.equal(!!resolveFile(dir, `/ja/docs/${slug}`), !!resolveFile(dir, `/docs/${slug}`), slug);
  assert.ok(fs.existsSync(path.join(dir, "ja/index.html")));
  assert.ok(!fs.existsSync(path.join(dir, "ja.html")));
});

test("pages name their language and their counterparts", () => {
  for (const f of pages()) {
    const t = languageOf(f);
    const other = t === ja ? en : ja;
    const route = routeOf(f);
    const html = read(f);
    const lost = route === "/404";
    assert.ok(html.includes(`<html lang="${t.lang}"`), f);
    assert.ok(html.includes(`<meta property="og:locale" content="${t.ogLocale}">`), f);
    const switches = hrefs(html).filter((a) => a.includes("data-lang-switch"));
    assert.equal(switches.length, 3, `${f}: header, menu and footer`);
    for (const a of switches) {
      assert.ok(a.includes(`href="${withBase(`${other.prefix}${lost ? "/" : route}`)}"`), `${f}: ${a}`);
      assert.ok(a.includes(`lang="${other.lang}"`), f);
    }
    if (lost) continue;
    assert.ok(html.includes(`<link rel="canonical" href="${site.url}${t.prefix}${route}">`), f);
    for (const l of locales) assert.ok(html.includes(`<link rel="alternate" hreflang="${l.lang}" href="${site.url}${l.prefix}${route}">`), f);
    assert.ok(html.includes(`<link rel="alternate" hreflang="x-default" href="${site.url}${route}">`), f);
    assert.ok(read("sitemap.xml").includes(`<loc>${site.url}${t.prefix}${route}</loc>`), f);
  }
});

test("Japanese navigation stays in Japanese", () => {
  const shared = /\/(static|img|media)\/|\.(png|ico|svg|webmanifest|xml)"/;
  for (const f of ["ja/index.html", "ja/download.html", "ja/docs.html", "ja/404.html"]) {
    for (const a of hrefs(read(f))) {
      const href = /href="([^"]*)"/.exec(a)?.[1] ?? "";
      if (!href.startsWith("/") || a.includes("data-lang-switch") || shared.test(`${href}"`)) continue;
      assert.ok(href.startsWith(withBase("/ja/")), `${f}: ${a}`);
    }
  }
});

test("headings point at each other across languages", () => {
  const pairs = (f, lang) => [...read(f).matchAll(/<h[2-6] id="([^"]+)"([^>]*)>/g)].map(([, id, attrs]) => {
    const other = attrs.match(new RegExp(`data-alt-${lang}="([^"]+)"`))?.[1];
    assert.ok(other, `${f}#${id} has no ${lang} translation`);
    return [id, other];
  });
  for (const file of [...[...docSlugs, ...contributorSlugs].map((slug) => `docs/${slug}.html`), "changelog.html"]) {
    for (const t of locales.slice(1)) {
      const translated = pairs(`${t.prefix}/${file}`, "en");
      assert.deepEqual(translated.map(([a, b]) => [b, a]), pairs(file, t.lang), file);
    }
  }
});

test("the Japanese landing and search work", () => {
  const html = read("ja/index.html");
  assert.ok(html.includes(ja.subhead));
  assert.ok(html.includes(`data-copy="${site.install}"`));
  assert.match(html, /このまま開く/);
  assert.match(html, /\/docs\/guide#/);
  assert.ok(read("ja/docs.html").includes(`data-index="${withBase("/ja/search.json")}"`));
  const index = JSON.parse(read("ja/search.json"));
  assert.equal(index.length >= docSlugs.length, true);
  for (const e of index) assert.ok(e.u.startsWith(withBase("/ja/docs/")), e.u);
  assert.equal(search(index, index[0].t)[0].t, index[0].t);
  assert.equal(JSON.parse(read("ja/site.webmanifest")).start_url, withBase("/ja/"));
});

for (const url of ["https://example.com", "https://example.com/a/b"]) {
  test(`links resolve when the site is served from ${url}`, () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "nikothine-base-"));
    // The address is read on import, so this build runs in its own process.
    const r = spawnSync(process.execPath, [path.join(siteRoot, "build/build.mjs"), `--out=${out}`, ...(draft ? ["--draft"] : [])], {
      env: { ...process.env, SITE_URL: url },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    if (!draft) assert.equal(r.stderr.includes("broken"), false, r.stderr);
    const base = new URL(url).pathname.replace(/\/$/, "");
    const html = fs.readFileSync(path.join(out, "ja/docs/sync.html"), "utf8");
    assert.ok(html.includes(`href="${base}/docs/sync" hreflang="en"`));
    assert.ok(html.includes(`data-index="${base}/ja/search.json"`));
    assert.ok(html.includes(`<link rel="canonical" href="${url}/ja/docs/sync">`));
    assert.ok(fs.readFileSync(path.join(out, "sitemap.xml"), "utf8").includes(`<loc>${url}/ja/</loc>`));
    fs.rmSync(out, { recursive: true, force: true });
  });
}

test("every language has synchronized subtitles, defaulting to the translated page language", () => {
  const timings = (lang) => read(`media/trailer.${lang}.vtt`).match(/^\d{2}.* --> .*$/gm);
  const original = timings("en");
  assert.ok(original.length > 0);
  for (const t of locales) {
    const page = read(t.prefix + "/index.html");
    assert.match(read(`media/trailer.${t.code}.vtt`), /^WEBVTT\n\n/);
    assert.deepEqual(timings(t.code), original);
    const selected = [...page.matchAll(/<track [^>]*srclang="([^"]+)"[^>]* default>/g)];
    assert.deepEqual(selected.map((m) => m[1]), t.code === "en" ? [] : [t.lang]);
  }
});
