import fs from "node:fs";
import path from "node:path";
import { build as viteBuild } from "vite";
import { site, withBase, siteRoot, repoRoot, docGroups, docSlugs, contributorSlugs, screenshots, trailer } from "./config.mjs";
import { Assets, write, hash } from "./assets.mjs";
import { renderMarkdown, findImages, searchEntries } from "./markdown.mjs";
import { layout, softwareJsonLd } from "./layout.mjs";
import { landing } from "./landing.mjs";
import { downloadBlock } from "./download.mjs";
import { docPage, docsIndex, changelogPage, cleanChangelog, versionHeading, notFound } from "./docs.mjs";
import { truncate } from "./html.mjs";
import { localize } from "./links.mjs";
import { locales, anchorMap, linkHeadings } from "./locales/index.mjs";

async function bundle(outDir) {
  const result = await viteBuild({
    configFile: false,
    base: withBase("/"),
    root: siteRoot,
    logLevel: "warn",
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      assetsDir: "static",
      modulePreload: false,
      target: "es2022",
      cssTarget: ["chrome123", "safari17.5", "firefox128"],
      rollupOptions: {
        input: { site: path.join(siteRoot, "src/site.js"), style: path.join(siteRoot, "src/site.css") },
        output: { entryFileNames: "static/[name]-[hash].js", assetFileNames: "static/[name]-[hash][extname]" },
      },
    },
  });
  const files = (Array.isArray(result) ? result[0] : result).output.map((o) => `/${o.fileName}`);
  const theme = fs.readFileSync(path.join(siteRoot, "src/theme.js"));
  const themeUrl = `/static/theme-${hash(theme)}.js`;
  write(outDir, themeUrl, theme);
  return { js: files.find((f) => f.endsWith(".js")), css: files.find((f) => f.endsWith(".css")), theme: themeUrl };
}

// GitHub Pages serves `docs/sync.html` at `/docs/sync`.
const fileFor = (route) => (route === "/" ? "/index.html" : `${route}.html`);

/**
 * Builds the whole site into `outDir`.
 * With `strict`, missing docs or screenshots stop the build.
 */
export async function buildSite({ outDir = path.join(siteRoot, "dist"), root = repoRoot, strict = true, placeholders = false, log = console.log } = {}) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const read = (rel) => {
    const f = path.join(root, rel);
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  };

  const assets = new Assets(outDir, { root, placeholders });
  const allSlugs = [...docSlugs, ...contributorSlugs];
  const missingDocs = [];
  const texts = locales.map((t) => {
    const sources = new Map();
    for (const slug of allSlugs) {
      const src = read(`${t.docsDir}/${slug}.md`);
      if (src !== null) sources.set(slug, localize(src));
    }
    const changelog = read(t.changelogFile);
    if (changelog === null) missingDocs.push(t.changelogFile);
    return { t, sources, changelog: changelog && localize(changelog) };
  });
  // Every language has the same pages, so that the switch never leads nowhere.
  const extraSlugs = contributorSlugs.filter((s) => texts.some((x) => x.sources.has(s)));
  for (const { t, sources } of texts) {
    for (const slug of [...docSlugs, ...extraSlugs]) if (!sources.has(slug)) missingDocs.push(`${t.docsDir}/${slug}.md`);
  }
  if (strict && missingDocs.length) throw new Error(`Missing input files:\n  ${missingDocs.join("\n  ")}\nRun with --draft to build anyway.`);

  const wanted = new Set();
  for (const { t, sources, changelog } of texts) {
    const used = screenshots.map((s) => `assets/screenshots/${s}.png`);
    for (const [slug, src] of sources) used.push(...findImages(src, `${t.docsDir}/${slug}.md`));
    if (changelog) used.push(...findImages(changelog, t.changelogFile));
    for (const img of used) wanted.add(assets.localized(img, t.code));
  }

  const [files] = await Promise.all([bundle(outDir), assets.brand(), ...[...wanted].map((w) => assets.prepareWithDark(w))]);
  const trailerReady = await assets.trailer(locales);
  if (!trailerReady) assets.missing.push(...[trailer.video, trailer.poster].filter((f) => !assets.has(f)));
  if (strict && assets.missing.length) throw new Error(`Missing assets:\n  ${assets.missing.join("\n  ")}\nRun with --draft to build anyway.`);
  if (!trailerReady) log(`warning: ${trailer.video} or ${trailer.poster} is missing; the page still points at ${trailer.videoUrl}`);
  const missing = [...missingDocs, ...assets.missing];
  if (missing.length) log(`draft: ${missing.length} input files missing, using placeholders`);

  // Render every language before writing any page, so that links and the
  // language switch can point at the matching heading in another language.
  const books = texts.map(({ t, sources, changelog }) => {
    const pictures = assets.for(t.code);
    const render = (slug, label, group) => {
      const file = `${t.docsDir}/${slug}.md`;
      const src = sources.get(slug) ?? `# ${label ?? slug}\n\n${t.docs.placeholder(file)}`;
      const r = renderMarkdown(src, file, pictures, { ui: t.ui });
      return { ...r, slug, path: `/docs/${slug}`, title: r.title || label, label: label ?? r.title, group };
    };
    const pages = new Map();
    for (const g of docGroups) for (const [slug, label] of g.docs) pages.set(slug, render(slug, t.docs.labels[slug] ?? label, t.docs.groups[g.id]));
    const extra = extraSlugs.map((s) => render(s, null, t.docs.groups.contributors));
    const history = renderMarkdown(cleanChangelog(changelog ?? t.changelog.empty, t.changelog.description), t.changelogFile, pictures, { headingText: versionHeading, ui: t.ui });
    return { t, history, pictures, pages, extra, all: [...pages.values(), ...extra] };
  });
  const anchors = new Map(books.slice(1).map(({ t }) => [t.code, new Map()]));
  for (const [i, source] of books[0].all.entries()) {
    // Each book was rendered in docGroups order, followed by the contributor guides.
    linkHeadings(books.map((b) => [b.t.lang, b.all[i]]));
    for (const { t, all } of books.slice(1)) {
      anchors.get(t.code).set(source.slug, anchorMap(source.headings, all[i].headings));
    }
  }
  linkHeadings(books.map((b) => [b.t.lang, b.history]));

  const routes = [];
  for (const book of books) routes.push(...writeLanguage(book, { outDir, files, assets: book.pictures, anchors: anchors.get(book.t.code) }));

  // Tells GitHub Pages to serve the files as they are.
  write(outDir, ".nojekyll", "");
  const alternates = (route) =>
    [...locales.map((l) => [l.lang, l]), ["x-default", locales[0]]]
      .map(([lang, l]) => `<xhtml:link rel="alternate" hreflang="${lang}" href="${site.url}${l.prefix}${route}"/>`)
      .join("");
  write(
    outDir,
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${routes.map(({ t, route }) => `  <url><loc>${site.url}${t.prefix}${route}</loc>${alternates(route)}</url>`).join("\n")}\n</urlset>\n`,
  );
  write(outDir, "robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);
  return { routes: routes.map(({ t, route }) => `${t.prefix}${route}`), missing, trailerReady, outDir };
}

/** Writes the pages, search index and manifest of one language. */
function writeLanguage({ t, history, pages, extra }, { outDir, files, assets, anchors }) {
  // Links with an anchor are written for the English docs; other languages get their own heading.
  const href = (route) => {
    const [at, hash] = route.split("#");
    const target = `${t.prefix}${at}`;
    if (!hash) return target;
    const slug = /^\/docs\/([^/]+)$/.exec(at)?.[1];
    const id = slug && anchors ? anchors.get(slug)?.get(hash) : hash;
    return id ? `${target}#${id}` : target;
  };
  const ctx = { t, href, locales, assets, bundle: files };
  const routes = [];
  const emit = (route, opts) => {
    write(outDir, `${t.prefix}${fileFor(route)}`.replace(/^\//, ""), layout(ctx, { path: route, ...opts }));
    if (!opts.noindex) routes.push({ t, route });
  };
  const at = `${site.url}${t.prefix}`;

  emit("/", { description: t.subhead, body: landing(ctx), cls: "is-home", jsonLd: [softwareJsonLd(t)] });
  const d = t.downloadPage;
  emit("/download", {
    title: t.meta.download,
    description: t.meta.downloadDescription,
    jsonLd: [softwareJsonLd(t)],
    body: `<main id="main" class="wrap page page-dl"><header class="page-head"><h1>${d.title}</h1><p>${d.version} <span class="download-links"><a href="${href("/changelog")}">${d.changed}</a> · <a href="${href("/docs/getting-started")}">${d.gettingStarted}</a></span></p></header>${downloadBlock(ctx, { full: true })}</main>`,
  });
  emit("/docs", { title: t.meta.docs, description: t.meta.docsDescription, body: docsIndex(t, pages), search: true });

  const ordered = [...pages.values()];
  ordered.forEach((p, i) =>
    emit(p.path, {
      title: p.title,
      description: truncate(p.summary || t.subhead),
      type: "article",
      cls: "is-docs",
      search: true,
      body: docPage(t, p, pages, { prev: ordered[i - 1], next: ordered[i + 1] }),
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: t.meta.docs, item: `${at}/docs` },
            { "@type": "ListItem", position: 2, name: p.title, item: `${at}${p.path}` },
          ],
        },
      ],
    }),
  );
  for (const p of extra) {
    emit(p.path, { title: p.title, description: truncate(p.summary || t.subhead), type: "article", cls: "is-docs", search: true, body: docPage(t, p, pages, { contributor: true }) });
  }

  emit("/changelog", { title: t.meta.changelog, description: t.meta.changelogDescription, body: changelogPage(t, history) });
  // GitHub Pages only serves the 404 page at the root, so that one also names the other languages.
  const others = t.prefix ? [] : locales.filter((l) => l !== t);
  emit("/404", { title: t.meta.notFound, description: t.meta.notFoundDescription, body: notFound(t, others), noindex: true, cls: "is-lost" });

  const prefixed = `${t.prefix}/`.replace(/^\//, "");
  write(outDir, `${prefixed}search.json`, JSON.stringify(ordered.flatMap(searchEntries).map((e) => ({ ...e, u: withBase(`${t.prefix}${e.u}`) }))));
  write(
    outDir,
    `${prefixed}site.webmanifest`,
    JSON.stringify(
      {
        name: site.name,
        short_name: site.name,
        description: t.tagline,
        lang: t.lang,
        start_url: withBase(`${t.prefix}/`),
        scope: withBase(`${t.prefix}/`),
        display: "browser",
        background_color: site.colors.light,
        theme_color: site.colors.action,
        icons: [
          { src: withBase("/icon-192.png"), sizes: "192x192", type: "image/png" },
          { src: withBase("/icon-512.png"), sizes: "512x512", type: "image/png" },
          { src: withBase("/icon-maskable-512.png"), sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      null,
      2,
    ),
  );
  return routes;
}
