import { site, docGroups } from "./config.mjs";
import { esc } from "./html.mjs";
import { githubUrl } from "./links.mjs";
import { icon, mark } from "./ui.mjs";

function sidebar(pages, current) {
  return docGroups
    .map(
      (g) => `<div class="side-group"><p class="side-title">${g.title}</p><ul>${g.docs
        .map(([slug]) => `<li><a href="/docs/${slug}"${slug === current ? ' aria-current="page"' : ""}>${esc(pages.get(slug).label)}</a></li>`)
        .join("")}</ul></div>`,
    )
    .join("");
}

function tocList(toc) {
  return `<ul>${toc.map((t) => `<li class="toc-${t.depth}"><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`).join("")}</ul>`;
}

export function docPage(page, pages, { prev, next, contributor = false } = {}) {
  const nav = sidebar(pages, page.slug);
  // Long reference pages list only their main sections.
  const shown = page.toc.length > 24 ? page.toc.filter((t) => t.depth === 2) : page.toc;
  const toc = shown.length > 1 ? tocList(shown) : "";
  const pager = (p, dir) => (p ? `<a class="pager-${dir}" href="/docs/${p.slug}" rel="${dir}"><span>${dir === "prev" ? "Previous" : "Next"}</span>${esc(p.label)}</a>` : "<span></span>");
  return `<div class="docs">
  <aside class="side"><nav aria-label="Docs"><a class="side-home" href="/docs">All docs</a>${nav}</nav></aside>
  <details class="side-m"><summary>${icon("menu")}<span>Docs</span><strong>${esc(page.label)}</strong></summary><nav aria-label="Docs menu"><a class="side-home" href="/docs">All docs</a>${nav}</nav></details>
  <main id="main" class="doc">
    <article>
      <header class="doc-head">
        <p class="crumb"><a href="/docs">Docs</a><span aria-hidden="true">/</span>${esc(contributor ? "For contributors" : page.group)}</p>
        <h1${page.titleId && page.titleId !== "main" ? ` id="${esc(page.titleId)}"` : ""}>${esc(page.title)}</h1>
        ${page.summaryHtml ? `<p class="doc-lede">${page.summaryHtml}</p>` : ""}
      </header>
      ${toc ? `<details class="toc-m"><summary>On this page</summary>${toc}</details>` : ""}
      <div class="prose">${page.html}</div>
    </article>
    <footer class="doc-foot">
      <p><a href="${githubUrl(`docs/${page.slug}.md`)}">View this page on GitHub</a><a href="${site.newIssue}">Report a problem</a></p>
      ${prev || next ? `<nav class="pager" aria-label="Previous and next page">${pager(prev, "prev")}${pager(next, "next")}</nav>` : ""}
    </footer>
  </main>
  ${toc ? `<aside class="toc"><nav aria-label="On this page"><p class="side-title">On this page</p>${toc}</nav></aside>` : "<div></div>"}
</div>`;
}

export function docsIndex(pages) {
  const start = pages.get("getting-started");
  const groups = docGroups
    .map(
      (g, i) => `<section class="doc-group" aria-labelledby="g${i}"><h2 id="g${i}">${g.title}</h2><ul>${g.docs
        .map(([slug]) => {
          const p = pages.get(slug);
          return `<li><a href="/docs/${slug}"><strong>${esc(p.title)}${icon("arrow")}</strong><span>${esc(p.summary)}</span></a></li>`;
        })
        .join("")}</ul></section>`,
    )
    .join("");
  return `<main id="main" class="wrap page">
  <header class="page-head">
    <h1>Documentation</h1>
    <p>How to install ${site.name}, look after your agents' setup and fix what goes wrong.</p>
    <div class="actions"><a class="btn btn-primary" href="/docs/${start.slug}">Get started${icon("arrow")}</a><button type="button" class="btn btn-quiet" data-search-open hidden>${icon("search")}Search docs</button></div>
  </header>
  ${groups}
</main>`;
}

/** Drops maintainer notes and an empty Unreleased section, and tidies version headings. */
export function cleanChangelog(src) {
  let out = src.replace(/\r\n/g, "\n");
  out = out.replace(/^(# .*\n)([\s\S]*?)(?=^## )/m, (_, h, intro) =>
    /scripts\/release\.sh|Add new entries/i.test(intro) ? `${h}\nWhat changed in each version of ${site.name}.\n\n` : `${h}${intro}`,
  );
  out = out.replace(/^## \[?Unreleased\]?[^\n]*\n\s*(?=^## |(?![\s\S]))/im, "");
  return out;
}

/** Shows `[1.0.0] - 2027-01-01` as `1.0.0 (2027-01-01)` while keeping GitHub's anchor. */
export function versionHeading(raw) {
  const m = /^\[([^\]]+)\](?:\s+-\s+(\S+))?\s*$/.exec(raw);
  return m ? `${m[1]}${m[2] ? ` (${m[2]})` : ""}` : null;
}

export function changelogPage(page) {
  const versions = page.toc.filter((t) => t.depth === 2);
  return `<main id="main" class="wrap page changelog">
  <header class="page-head">
    <h1>Changelog</h1>
    <p>${page.summaryHtml || `What changed in each version of ${site.name}.`} Downloads are on <a href="${site.releases}">GitHub Releases</a>.</p>
  </header>
  <div class="changelog-in">
    <nav class="versions" aria-label="Versions">${versions.map((v) => `<a href="#${esc(v.id)}">${esc(v.text.replace(/\s*\(.*\)$/, ""))}</a>`).join("")}</nav>
    <div class="prose">${page.html}</div>
  </div>
</main>`;
}

export function notFound() {
  return `<main id="main" class="wrap lost">
  ${mark("lost-mark")}
  <p class="eyebrow"><span>404</span>Page not found</p>
  <h1>Nothing behind this door.</h1>
  <p>The page may have moved, or the address has a typo.</p>
  <div class="actions"><a class="btn btn-primary" href="/">Go to the home page</a><a class="btn btn-quiet" href="/docs">Browse the docs</a></div>
</main>`;
}
