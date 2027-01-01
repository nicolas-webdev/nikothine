#!/usr/bin/env node
// Checks the documentation: every docs page exists in English and Japanese and
// has the expected shape, and relative links, images and anchors resolve.
// No dependencies.
//
//   node scripts/check-docs.mjs [root]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contributorSlugs, docSlugs, languages } from "../apps/site/build/config.mjs";

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));

// Keep the repository guides and the published site in lockstep.
const LANGUAGES = Object.keys(languages).filter((code) => code !== "en");
// The addresses written in the docs, plus those of a fork's build.
const SITES = [...new Set(["https://nicolas-webdev.github.io/nikothine", process.env.SITE_URL?.trim().replace(/\/+$/, "")].filter(Boolean))];
const REPOS = [...new Set(["nicolas-webdev/nikothine", process.env.SITE_REPO?.trim()].filter(Boolean))].map((r) => `https://github.com/${r}`);
const SKIP = new Set([".cursor", ".git", "node_modules", "target"]);

const SLUGS = new Set([...docSlugs, ...contributorSlugs]);
const errors = [];
const fail = (file, line, message) => errors.push(`${file}${line ? `:${line}` : ""}: ${message}`);
const abs = (rel) => path.join(root, rel);
const entries = (rel) => (existsSync(abs(rel)) ? readdirSync(abs(rel), { withFileTypes: true }) : []);
const isMd = (name) => /\.md$/i.test(name);

function walk(rel, out = []) {
  for (const e of entries(rel)) {
    if (SKIP.has(e.name)) continue;
    const child = path.posix.join(rel, e.name);
    if (e.isDirectory()) walk(child, out);
    else if (isMd(e.name)) out.push(child);
  }
  return out;
}

const top = (rel) => entries(rel).filter((e) => e.isFile() && isMd(e.name)).map((e) => path.posix.join(rel, e.name));
const files = [
  ...top(""),
  ...walk("docs"),
  ...entries("apps").filter((e) => e.isDirectory()).flatMap((e) => top(`apps/${e.name}`).filter((f) => /\/README(?:\.[^.]+)?\.md$/.test(f))),
  ...top(".github"),
];

// macOS ignores case and Linux does not, so compare names exactly.
const listing = new Map();
function existsExact(rel) {
  let dir = root;
  for (const part of rel.split("/").filter(Boolean)) {
    if (!listing.has(dir)) {
      let names = [];
      try { names = readdirSync(dir); } catch { /* not a folder */ }
      listing.set(dir, new Set(names));
    }
    if (!listing.get(dir).has(part)) return false;
    dir = path.join(dir, part);
  }
  return true;
}

function decode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

const blank = (s) => s.replace(/[^\n]/g, " ");

/** The text with fenced code and HTML comments blanked, keeping offsets. */
function prose(text) {
  const lines = text.replace(/<!--[\s\S]*?-->/g, blank).split("\n");
  let fence = null;
  return lines.map((line) => {
    const body = line.replace(/^(\s*>)+\s?/, "");
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(body);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
      return blank(line);
    }
    if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      fence = m[1];
      return blank(line);
    }
    return line;
  }).join("\n");
}

const noCode = (text) => text.replace(/(?<!`)(`+)(?!`)((?:(?!\n\s*\n)[\s\S])*?[^`])\1(?!`)/g, blank);

/** GitHub's heading anchors. */
function slugify(heading) {
  const text = heading
    .replace(/(`+)(.+?)\1|<[^>]+>/g, (all, ticks, code) => (ticks ? `\u0000${code}\u0000` : ""))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .split("\u0000")
    .map((part, i) => (i % 2 ? part : part.replace(/(^|\W)_{1,2}([^_]+)_{1,2}(?=\W|$)/g, "$1$2")))
    .join("")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-");
}

const cache = new Map();
function parse(file) {
  if (cache.has(file)) return cache.get(file);
  const raw = readFileSync(abs(file), "utf8").replace(/\r\n/g, "\n");
  const text = prose(raw.replace(/^---\n[\s\S]*?\n---\n/, blank));
  const plain = noCode(text);
  const lineAt = (i) => text.slice(0, i).split("\n").length;
  const anchors = new Set();
  const seen = new Map();
  const headings = [];
  const add = (title, depth, line) => {
    const base = slugify(title);
    let id = base;
    let n = seen.get(base) ?? 0;
    while (anchors.has(id)) id = `${base}-${++n}`;
    seen.set(base, n);
    anchors.add(id);
    headings.push({ title, depth, line });
  };
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const atx = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/.exec(line);
    if (atx) return add(atx[2] ?? "", atx[1].length, i + 1);
    const under = /^ {0,3}(=+|-+)\s*$/.exec(line);
    const prev = lines[i - 1] ?? "";
    if (under && prev.trim() && !/^\s*([-*+>|]|\d+[.)]|#)/.test(prev) && !(lines[i - 2] ?? "").trim()) {
      add(prev.trim(), under[1][0] === "=" ? 1 : 2, i);
    }
  });
  for (const m of plain.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi)) add(m[2].trim(), Number(m[1]), lineAt(m.index));
  for (const m of plain.matchAll(/<[a-z][^>]*?\s(?:id|name)=["']([^"']+)["']/gi)) anchors.add(m[1]);

  const links = [];
  const link = (href, i) => links.push({ href: href.trim(), line: lineAt(i) });
  // Inline links and images, including an image inside a link.
  for (const m of plain.matchAll(/\]\(\s*(<[^>\n]*>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)) {
    link(m[1].replace(/^<|>$/g, ""), m.index);
  }
  const refs = new Set();
  for (const m of plain.matchAll(/^ {0,3}\[([^\]^][^\]]*)\]:\s*(<[^>\n]*>|\S+)/gm)) {
    refs.add(m[1].toLowerCase().replace(/\s+/g, " "));
    link(m[2].replace(/^<|>$/g, ""), m.index);
  }
  for (const m of plain.matchAll(/\[([^\]\n]+)\]\[([^\]\n]*)\]/g)) {
    const name = (m[2] || m[1]).toLowerCase().replace(/\s+/g, " ");
    if (!refs.has(name)) fail(file, lineAt(m.index), `undefined reference [${name}]`);
  }
  for (const m of plain.matchAll(/<[a-z][^>]*>/gi)) {
    for (const a of m[0].matchAll(/\s(href|src|srcset|poster)=(?:"([^"]*)"|'([^']*)')/gi)) {
      const value = a[2] ?? a[3];
      if (a[1].toLowerCase() === "srcset") for (const c of value.split(",")) link(c.trim().split(/\s+/)[0], m.index);
      else link(value, m.index);
    }
  }
  const doc = { raw, anchors, headings, links };
  cache.set(file, doc);
  return doc;
}

function checkAnchor(file, line, target, hash, href) {
  if (!hash || !isMd(target)) return;
  const id = decode(hash);
  if (/^L\d+(-L\d+)?$/.test(id) || id === "top") return;
  const { anchors } = parse(target);
  if (!anchors.has(id) && !anchors.has(id.replace(/^user-content-/, ""))) {
    fail(file, line, `missing anchor in ${href}`);
  }
}

function checkTarget(file, line, target, hash, href) {
  target = path.posix.normalize(target).replace(/\/$/, "");
  if (target === ".") return;
  if (target === ".." || target.startsWith("../")) return fail(file, line, `link leaves the repository: ${href}`);
  if (target.split("/").includes(".cursor")) return;
  if (!existsExact(target)) return fail(file, line, `broken link: ${href}`);
  if (statSync(abs(target)).isFile()) checkAnchor(file, line, target, hash, href);
}

function checkLink(file, { href, line }) {
  if (!href || href === "#") return;
  const [, address, , hash = ""] = /^([^?#]*)(\?[^#]*)?(?:#(.*))?$/s.exec(href);
  const site = SITES.find((s) => address === s || address.startsWith(`${s}/`));
  if (site) {
    const m = /^(?:\/([^/]+))?\/docs\/([^/]+?)\/?$/.exec(address.slice(site.length));
    if (!m || (m[1] && !LANGUAGES.includes(m[1]))) return;
    if (!SLUGS.has(m[2])) return fail(file, line, `unknown docs page: ${href}`);
    return checkTarget(file, line, `docs/${m[1] ? `${m[1]}/` : ""}${m[2]}.md`, hash, href);
  }
  const repo = REPOS.find((r) => address.startsWith(`${r}/`));
  const gh = repo && /^\/(?:blob|tree)\/main\/(.+)$/.exec(address.slice(repo.length));
  if (gh) return checkTarget(file, line, decode(gh[1]), hash, href);
  if (/^[a-z][a-z0-9+.-]*:/i.test(address) || address.startsWith("//")) return;
  if (!address) return checkAnchor(file, line, file, hash, href);
  const rel = decode(address);
  const target = rel.startsWith("/") ? rel.slice(1) : path.posix.join(path.posix.dirname(file), rel);
  checkTarget(file, line, target || ".", hash, href);
}

function checkPage(file) {
  if (!existsExact(file)) {
    fail(file, 0, "documented page is missing");
    return null;
  }
  const { raw, headings } = parse(file);
  const m = /^# \S[^\n]*\n\s*\n(\S[^\n]*)/.exec(raw);
  if (!m || /^(#|!\[|[-*+>|]|```|\d+\.|<)/.test(m[1])) fail(file, 1, "must start with one `# Title` and a summary paragraph");
  for (const h of headings.filter((h) => h.depth === 1).slice(1)) fail(file, h.line, "more than one `# Title`");
  return headings;
}

const levels = (headings) => headings.map((h) => h.depth).join();
for (const slug of SLUGS) {
  const english = checkPage(`docs/${slug}.md`);
  for (const code of LANGUAGES) {
    const file = `docs/${code}/${slug}.md`;
    const own = checkPage(file);
    // The website pairs headings by position for links and the language switch.
    if (english && own && levels(own) !== levels(english)) fail(file, 0, `headings do not line up with docs/${slug}.md`);
  }
}
for (const file of ["README.md", "CHANGELOG.md", ...LANGUAGES.flatMap((code) => [`README.${code}.md`, `CHANGELOG.${code}.md`])]) {
  if (!existsExact(file)) fail(file, 0, "missing");
}

let count = 0;
for (const file of files) {
  for (const l of parse(file).links) {
    count++;
    checkLink(file, l);
  }
}

if (errors.length) {
  console.error([...new Set(errors)].join("\n"));
  console.error(`\n${new Set(errors).size} problem(s) in the docs.`);
  process.exit(1);
}
console.log(`Docs OK: ${files.length} files, ${count} links.`);
