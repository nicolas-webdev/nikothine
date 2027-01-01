import { Marked } from "marked";
import { esc, textOf, slugify, decodeEntities } from "./html.mjs";
import { rewriteLink, resolveRepoPath, isRepoImage, githubUrl } from "./links.mjs";
import { site } from "./config.mjs";
import { deployButton } from "./ui.mjs";
import en from "./locales/en.mjs";

/** Collects the repo images a markdown file uses, so they can be prepared first. */
export function findImages(source, from) {
  const found = new Set();
  const add = (href) => {
    const p = resolveRepoPath(href, from);
    if (isRepoImage(p)) found.add(p);
  };
  const md = new Marked({ gfm: true });
  md.walkTokens(md.lexer(source), (t) => {
    if (t.type === "image" || t.type === "link") add(t.href);
    if (t.type === "html") for (const m of t.text.matchAll(/\s(?:src|srcset|href)=["']([^"']+)["']/g)) add(m[1]);
  });
  return [...found];
}

/**
 * Renders one markdown file.
 * `assets.image(repoPath, {alt, title})` returns HTML for an image or null.
 * `assets.url(repoPath)` returns its public URL or null.
 */
export function renderMarkdown(source, from, assets = {}, { headingText, ui = en.ui } = {}) {
  const opts = { image: assets.url, isDir: assets.isDir };
  const seen = new Map();
  const toc = [];
  const headings = [];
  let title = "";
  let titleId = "";
  let summary = "";
  let summaryHtml = "";

  const anchor = (text) => {
    const base = slugify(text) || "section";
    let id = base;
    let n = seen.get(base) ?? 0;
    while (seen.has(id)) id = `${base}-${++n}`;
    seen.set(base, n);
    if (id !== base) seen.set(id, 0);
    return id;
  };

  const md = new Marked({ gfm: true });
  md.use({
    renderer: {
      heading({ tokens, depth, text: raw }) {
        let inner = this.parser.parseInline(tokens);
        let text = textOf(inner);
        const id = anchor(text);
        const shown = depth === 2 && headingText?.(raw);
        if (shown) text = inner = esc(shown);
        headings.push({ id, depth });
        if (depth === 2 || depth === 3) toc.push({ id, text, depth });
        const level = Math.max(depth, 2);
        return `<h${level} id="${esc(id)}">${inner}<a class="anchor" href="#${esc(id)}" aria-label="${esc(ui.linkTo(text))}">#</a></h${level}>\n`;
      },
      link({ href, title: t, tokens }) {
        const out = rewriteLink(href, from, opts);
        // Docs use Vercel's badge for GitHub. Here it becomes a local button.
        if (out === site.deployGateway && tokens.length === 1 && tokens[0].type === "image") return deployButton(ui.deploy);
        const external = /^https?:/.test(out) ? ' rel="noopener"' : "";
        return `<a href="${esc(out)}"${t ? ` title="${esc(t)}"` : ""}${external}>${this.parser.parseInline(tokens)}</a>`;
      },
      image({ href, title: t, text }) {
        const repoPath = resolveRepoPath(href, from);
        if (repoPath === null) {
          // The site loads nothing from other origins.
          return `<a href="${esc(href)}" rel="noopener">${esc(text || href)}</a>`;
        }
        const html = isRepoImage(repoPath) ? assets.image?.(repoPath, { alt: text, title: t }) : null;
        return html ?? `<a href="${esc(githubUrl(repoPath))}" rel="noopener">${esc(text || repoPath)}</a>`;
      },
      paragraph({ tokens }) {
        const inner = this.parser.parseInline(tokens);
        if (tokens.length === 1 && tokens[0].type === "image" && !inner.startsWith("<a ")) {
          const cap = tokens[0].title;
          return `<figure>${inner}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ""}</figure>\n`;
        }
        return `<p>${inner}</p>\n`;
      },
      code({ text, lang }) {
        const language = (lang ?? "").split(/\s/)[0];
        return `<div class="code"><pre tabindex="0"${language ? ` data-lang="${esc(language)}"` : ""}><code>${esc(text)}</code></pre><button type="button" class="copy" data-copy hidden>${ui.copy}</button></div>\n`;
      },
      table(token) {
        const cell = (c, tag) =>
          `<${tag}${tag === "th" ? ' scope="col"' : ""}${c.align ? ` class="al-${c.align}"` : ""}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<thead><tr>${token.header.map((c) => cell(c, "th")).join("")}</tr></thead>`;
        const body = `<tbody>${token.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("")}</tbody>`;
        return `<div class="table" tabindex="0" role="region" aria-label="${ui.table}"><table>${head}${body}</table></div>\n`;
      },
      blockquote({ tokens, text }) {
        const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(text);
        if (!m) return `<blockquote>${this.parser.parse(tokens)}</blockquote>\n`;
        const kind = m[1].toUpperCase();
        const body = md.parser(md.lexer(text.slice(m[0].length)));
        return `<aside class="callout callout-${kind.toLowerCase()}"><p class="callout-title">${ui.callouts[kind]}</p>${body}</aside>\n`;
      },
      html({ text }) {
        return text
          .replace(/<!--[\s\S]*?-->/g, "")
          .replace(/(\s)(src|srcset|href)=(["'])([^"']+)\3/g, (_, sp, attr, q, val) => {
            const out = rewriteLink(decodeEntities(val), from, opts);
            return `${sp}${attr}=${q}${esc(out)}${q}`;
          });
      },
    },
  });

  const tokens = md.lexer(source.replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, ""));
  const first = tokens.findIndex((t) => t.type !== "space" && !(t.type === "html" && /^\s*<!--/.test(t.text)));
  if (first >= 0 && tokens[first].type === "heading" && tokens[first].depth === 1) {
    title = textOf(md.parseInline(tokens[first].text));
    titleId = anchor(title);
    tokens.splice(first, 1);
    const next = tokens.findIndex((t, i) => i >= first && t.type !== "space");
    if (next >= 0 && tokens[next].type === "paragraph" && !tokens[next].tokens.every((t) => t.type === "image")) {
      summaryHtml = md.parser([tokens[next]]).trim().replace(/^<p>|<\/p>$/g, "");
      summary = textOf(summaryHtml);
      tokens.splice(next, 1);
    }
  }
  const html = md.parser(tokens);
  return { title, titleId, summary, summaryHtml, html, toc, headings };
}

/** One search entry per section of a page. */
export function searchEntries(page) {
  const entries = [{ t: page.title, u: page.path, s: "", x: page.summary }];
  const parts = page.html.split(/(?=<h[23] id=")/);
  for (const part of parts) {
    const m = /^<h[23] id="([^"]+)"[^>]*>([\s\S]*?)<a class="anchor"[\s\S]*?<\/h[23]>([\s\S]*)$/.exec(part);
    if (m) entries.push({ t: page.title, u: `${page.path}#${decodeEntities(m[1])}`, s: textOf(m[2]), x: textOf(m[3]).slice(0, 1200) });
    else entries[0].x = `${entries[0].x} ${textOf(part)}`.trim().slice(0, 1200);
  }
  return entries;
}
