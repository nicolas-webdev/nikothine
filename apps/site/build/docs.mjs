import { site, docGroups } from "./config.mjs";
import { esc } from "./html.mjs";
import { githubUrl } from "./links.mjs";
import { icon, mark } from "./ui.mjs";

function sidebar(t, pages, current) {
  return docGroups
    .map(
      (g) => `<div class="side-group"><p class="side-title">${t.docs.groups[g.id]}</p><ul>${g.docs
        .map(([slug]) => `<li><a href="${t.prefix}/docs/${slug}"${slug === current ? ' aria-current="page"' : ""}>${esc(pages.get(slug).label)}</a></li>`)
        .join("")}</ul></div>`,
    )
    .join("");
}

function tocList(toc) {
  return `<ul>${toc.map((t) => `<li class="toc-${t.depth}"><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`).join("")}</ul>`;
}

export function docPage(t, page, pages, { prev, next, contributor = false } = {}) {
  const w = t.docs;
  const all = `${t.prefix}/docs`;
  const nav = sidebar(t, pages, page.slug);
  // Long reference pages list only their main sections.
  const shown = page.toc.length > 24 ? page.toc.filter((t) => t.depth === 2) : page.toc;
  const toc = shown.length > 1 ? tocList(shown) : "";
  const pager = (p, dir) => (p ? `<a class="pager-${dir}" href="${t.prefix}/docs/${p.slug}" rel="${dir}"><span>${dir === "prev" ? w.previous : w.next}</span>${esc(p.label)}</a>` : "<span></span>");
  return `<div class="docs">
  <aside class="side"><nav aria-label="${w.nav}"><a class="side-home" href="${all}">${w.all}</a>${nav}</nav></aside>
  <details class="side-m"><summary>${icon("menu")}<span>${w.nav}</span><strong>${esc(page.label)}</strong></summary><nav aria-label="${w.menu}"><a class="side-home" href="${all}">${w.all}</a>${nav}</nav></details>
  <main id="main" class="doc">
    <article>
      <header class="doc-head">
        <p class="crumb"><a href="${all}">${w.nav}</a><span aria-hidden="true">/</span>${esc(contributor ? w.groups.contributors : page.group)}</p>
        <h1${page.titleId && page.titleId !== "main" ? ` id="${esc(page.titleId)}"` : ""}>${esc(page.title)}</h1>
        ${page.summaryHtml ? `<p class="doc-lede">${page.summaryHtml}</p>` : ""}
      </header>
      ${toc ? `<details class="toc-m"><summary>${w.onThisPage}</summary>${toc}</details>` : ""}
      <div class="prose">${page.html}</div>
    </article>
    <footer class="doc-foot">
      <p><a href="${githubUrl(`${t.docsDir}/${page.slug}.md`)}">${w.viewSource}</a><a href="${site.newIssue}">${w.report}</a></p>
      ${prev || next ? `<nav class="pager" aria-label="${w.pager}">${pager(prev, "prev")}${pager(next, "next")}</nav>` : ""}
    </footer>
  </main>
  ${toc ? `<aside class="toc"><nav aria-label="${w.onThisPage}"><p class="side-title">${w.onThisPage}</p>${toc}</nav></aside>` : "<div></div>"}
</div>`;
}

export function docsIndex(t, pages) {
  const w = t.docs;
  const start = pages.get("getting-started");
  const groups = docGroups
    .map(
      (g, i) => `<section class="doc-group" aria-labelledby="g${i}"><h2 id="g${i}">${w.groups[g.id]}</h2><ul>${g.docs
        .map(([slug]) => {
          const p = pages.get(slug);
          return `<li><a href="${t.prefix}/docs/${slug}"><strong>${esc(p.title)}${icon("arrow")}</strong><span>${esc(p.summary)}</span></a></li>`;
        })
        .join("")}</ul></section>`,
    )
    .join("");
  return `<main id="main" class="wrap page">
  <header class="page-head">
    <h1>${w.title}</h1>
    <p>${w.intro}</p>
    <div class="actions"><a class="btn btn-primary" href="${t.prefix}/docs/${start.slug}">${w.start}${icon("arrow")}</a><button type="button" class="btn btn-quiet" data-search-open hidden>${icon("search")}${w.search}</button></div>
  </header>
  ${groups}
</main>`;
}

/** Drops maintainer notes and an empty Unreleased section, and tidies version headings. */
export function cleanChangelog(src, description = `What changed in each version of ${site.name}.`) {
  let out = src.replace(/\r\n/g, "\n");
  out = out.replace(/^(# .*\n)([\s\S]*?)(?=^## )/m, (_, h, intro) => {
    if (/scripts\/release\.sh|Add new entries/i.test(intro)) return `${h}\n${description}\n\n`;
    // The site already has a switch that preserves the current version.
    return h + intro.split("\n").filter((line) =>
      !(line.includes(" · ") && /\]\(CHANGELOG(?:\.[\w-]+)?\.md\)/.test(line))
    ).join("\n");
  });
  // As in release.sh, an undated, non-numeric heading holds upcoming changes.
  out = out.replace(/^## (?:\[[^\d\]\n][^\]\n]*\]|Unreleased)[ \t]*\n\s*(?=^## |(?![\s\S]))/im, "");
  return out;
}

/** Shows `[1.0.0] - 2027-01-01` as `1.0.0 (2027-01-01)` while keeping GitHub's anchor. */
export function versionHeading(raw) {
  const m = /^\[([^\]]+)\](?:\s+-\s+(\S+))?\s*$/.exec(raw);
  return m ? `${m[1]}${m[2] ? ` (${m[2]})` : ""}` : null;
}

export function changelogPage(t, page) {
  const w = t.changelog;
  const versions = page.toc.filter((t) => t.depth === 2);
  return `<main id="main" class="wrap page changelog">
  <header class="page-head">
    <h1>${w.title}</h1>
    <p>${page.summaryHtml || w.description}${t.sentenceSpace}${w.downloads(site.releases)}</p>
  </header>
  <div class="changelog-in">
    <nav class="versions" aria-label="${w.versions}">${versions.map((v) => `<a href="#${esc(v.id)}">${esc(v.text.replace(/\s*[(（].*[)）]$/, ""))}</a>`).join("")}</nav>
    <div class="prose">${page.html}</div>
  </div>
</main>`;
}

/** GitHub Pages answers every miss with one file, so other languages can name themselves in it. */
export function notFound(t, others = []) {
  const w = t.lost;
  return `<main id="main" class="wrap lost">
  ${mark("lost-mark")}
  <p class="eyebrow"><span>404</span>${w.eyebrow}</p>
  <h1>${w.title}</h1>
  <p>${w.text}</p>
  <div class="actions"><a class="btn btn-primary" href="${t.prefix}/">${w.home}</a><a class="btn btn-quiet" href="${t.prefix}/docs">${w.docs}</a></div>${others
    .map((o) => `\n  <p class="lost-other" lang="${o.lang}">${o.lost.eyebrow}: <a href="${o.prefix}/">${o.lost.home}</a></p>`)
    .join("")}
</main>`;
}
