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
const fileFor = (route) => (route === "/" ? "index.html" : `${route.slice(1)}.html`);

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
  const sources = new Map();
  const missingDocs = [];
  for (const slug of [...docSlugs, ...contributorSlugs]) {
    const src = read(`docs/${slug}.md`);
    if (src !== null) sources.set(slug, localize(src));
    else if (docSlugs.includes(slug)) missingDocs.push(`docs/${slug}.md`);
  }
  const changelogSrc = read("CHANGELOG.md") && localize(read("CHANGELOG.md"));
  if (changelogSrc === null) missingDocs.push("CHANGELOG.md");
  if (strict && missingDocs.length) throw new Error(`Missing input files:\n  ${missingDocs.join("\n  ")}\nRun with --draft to build anyway.`);

  const wanted = new Set(screenshots.map((s) => `assets/screenshots/${s}.png`));
  for (const [slug, src] of sources) for (const img of findImages(src, `docs/${slug}.md`)) wanted.add(img);
  if (changelogSrc) for (const img of findImages(changelogSrc, "CHANGELOG.md")) wanted.add(img);

  const [files] = await Promise.all([bundle(outDir), assets.brand(), ...[...wanted].map((w) => assets.prepareWithDark(w))]);
  const trailerReady = await assets.trailer();
  if (!trailerReady) assets.missing.push(...[trailer.video, trailer.poster].filter((f) => !assets.has(f)));
  if (strict && assets.missing.length) throw new Error(`Missing assets:\n  ${assets.missing.join("\n  ")}\nRun with --draft to build anyway.`);
  if (!trailerReady) log(`warning: ${trailer.video} or ${trailer.poster} is missing; the page still points at ${trailer.videoUrl}`);
  const missing = [...missingDocs, ...assets.missing];
  if (missing.length) log(`draft: ${missing.length} input files missing, using placeholders`);

  const ctx = { assets, bundle: files };
  const routes = [];
  const emit = (route, opts) => {
    write(outDir, fileFor(route), layout(ctx, { path: route, ...opts }));
    if (!opts.noindex) routes.push(route);
  };

  const render = (slug, label, group) => {
    const src = sources.get(slug) ?? `# ${label}\n\nThis page is being written.\n\n## Coming soon\n\nPlaceholder for \`docs/${slug}.md\`.\n`;
    const r = renderMarkdown(src, `docs/${slug}.md`, assets);
    return { ...r, slug, path: `/docs/${slug}`, title: r.title || label, label: label ?? r.title, group };
  };
  const pages = new Map();
  for (const g of docGroups) for (const [slug, label] of g.docs) pages.set(slug, render(slug, label, g.title));
  const extra = contributorSlugs.filter((s) => sources.has(s)).map((s) => render(s, null, "For contributors"));

  emit("/", { description: site.subhead, body: landing(ctx), cls: "is-home", jsonLd: [softwareJsonLd()] });
  emit("/download", {
    title: "Download",
    description: `Download ${site.name} ${site.version} for macOS on Apple silicon or Intel, or the command-line tool for macOS and Linux.`,
    jsonLd: [softwareJsonLd()],
    body: `<main id="main" class="wrap page page-dl"><header class="page-head"><h1>Download ${site.name}</h1><p>Version ${site.version}. <a href="/changelog">What changed</a> · <a href="/docs/getting-started">Getting started</a></p></header>${downloadBlock({ full: true })}</main>`,
  });
  emit("/docs", { title: "Docs", description: `Documentation for ${site.name}: install it, manage skills and MCP servers, sync machines and fix problems.`, body: docsIndex(pages), search: true });

  const ordered = [...pages.values()];
  ordered.forEach((p, i) =>
    emit(p.path, {
      title: p.title,
      description: truncate(p.summary || site.subhead),
      type: "article",
      cls: "is-docs",
      search: true,
      body: docPage(p, pages, { prev: ordered[i - 1], next: ordered[i + 1] }),
      jsonLd: [
        {
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Docs", item: `${site.url}/docs` },
            { "@type": "ListItem", position: 2, name: p.title, item: `${site.url}${p.path}` },
          ],
        },
      ],
    }),
  );
  for (const p of extra) {
    emit(p.path, { title: p.title, description: truncate(p.summary || site.subhead), type: "article", cls: "is-docs", search: true, body: docPage(p, pages, { contributor: true }) });
  }

  const changelog = renderMarkdown(cleanChangelog(changelogSrc ?? "# Changelog\n\nNothing here yet.\n"), "CHANGELOG.md", assets, { headingText: versionHeading });
  emit("/changelog", { title: "Changelog", description: `What changed in each version of ${site.name}.`, body: changelogPage(changelog) });
  emit("/404", { title: "Page not found", description: "This page does not exist.", body: notFound(), noindex: true });

  // Tells GitHub Pages to serve the files as they are.
  write(outDir, ".nojekyll", "");
  write(outDir, "search.json", JSON.stringify(ordered.flatMap(searchEntries).map((e) => ({ ...e, u: withBase(e.u) }))));
  write(
    outDir,
    "sitemap.xml",
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${routes.map((r) => `  <url><loc>${site.url}${r}</loc></url>`).join("\n")}\n</urlset>\n`,
  );
  write(outDir, "robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${site.url}/sitemap.xml\n`);
  write(
    outDir,
    "site.webmanifest",
    JSON.stringify(
      {
        name: site.name,
        short_name: site.name,
        description: site.tagline,
        start_url: withBase("/"),
        scope: withBase("/"),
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
  return { routes, missing, trailerReady, outDir };
}
