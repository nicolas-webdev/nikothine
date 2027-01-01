import path from "node:path";
import { site, upstream, deployUrl, docSlugs, contributorSlugs } from "./config.mjs";

const upstreamRepo = `https://github.com/${upstream.repo}`;
const upstreamDeploy = deployUrl(upstream.repo);
const under = (href, root) => href === root || (href.startsWith(root) && /^[/?#]/.test(href[root.length]));

const IMAGE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
const rendered = new Set([...docSlugs, ...contributorSlugs]);

/** Splits `a/b.md?x=1#c` into path, query and hash. */
function split(href) {
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href);
  return { file: m[1], query: m[2] ?? "", hash: m[3] ?? "" };
}

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const encodePath = (p) => p.split("/").map(encodeURIComponent).join("/");

/**
 * Resolves a link written in the repo file `from` to a repo-relative path.
 * Returns null for links that leave the repository.
 */
export function resolveRepoPath(href, from) {
  if (!href || href.startsWith("#") || href.startsWith("?") || href.startsWith("//")) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  const { file } = split(href);
  const clean = decode(file);
  // GitHub reads a leading slash as the repository root.
  const joined = clean.startsWith("/")
    ? path.posix.normalize(clean.slice(1) || ".")
    : path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  if (joined === ".." || joined.startsWith("../")) return null;
  return joined === "." ? "" : joined.replace(/\/$/, "");
}

export function githubUrl(repoPath, { dir = false } = {}) {
  if (!repoPath) return site.repo;
  return `${site.repo}/${dir ? "tree" : "blob"}/${site.branch}/${encodePath(repoPath)}`;
}

export function isRepoImage(repoPath) {
  return !!repoPath && repoPath.startsWith("assets/") && IMAGE.test(repoPath);
}

/**
 * Points the addresses written in a doc, in code and text too, at the
 * repository and site being built. Does nothing for the upstream project.
 */
export function localize(source, to = site) {
  if (to.repo === upstreamRepo && to.url === upstream.url) return source;
  const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const end = "(?![A-Za-z0-9_-]|\\.(?!git\\b)[A-Za-z0-9_-])";
  const bare = (s) => s.replace(/^https?:\/\//, "");
  const swap = (text, from, next) => text.replace(new RegExp(literal(from) + end, "g"), () => next);
  let out = source.replaceAll(upstreamDeploy, to.deployGateway);
  out = swap(out, upstream.url, to.url);
  out = swap(out, bare(upstream.url), bare(to.url));
  return swap(out, bare(upstreamRepo), bare(to.repo));
}

/**
 * Rewrites a link found in the repo file `from` for the website.
 * `image(repoPath)` returns the public URL of an asset; `isDir(repoPath)` says
 * whether a path is a folder.
 */
export function rewriteLink(href, from, { image, isDir } = {}) {
  for (const root of [site.url, upstream.url]) {
    if (under(href, root)) {
      const rest = href.slice(root.length);
      return rest.startsWith("/") ? rest : `/${rest}`;
    }
  }
  if (href === upstreamDeploy) return site.deployGateway;
  if (under(href, upstreamRepo)) return `${site.repo}${href.slice(upstreamRepo.length)}`;
  const repoPath = resolveRepoPath(href, from);
  if (repoPath === null) return href;
  const { file, query, hash } = split(href);
  const tail = query + hash;

  const doc = /^docs\/([^/]+)\.md$/i.exec(repoPath);
  if (doc && rendered.has(doc[1])) return `/docs/${doc[1]}${tail}`;
  if (repoPath === "docs" || /^docs\/readme\.md$/i.test(repoPath)) return `/docs${tail}`;
  if (repoPath === "CHANGELOG.md") return `/changelog${tail}`;
  if (repoPath === "scripts/install.sh") return githubUrl(repoPath);
  if (image && isRepoImage(repoPath)) {
    const out = image(repoPath);
    if (out) return out;
  }
  const dir = isDir ? isDir(repoPath) || file.endsWith("/") : file.endsWith("/") || !path.posix.extname(repoPath) && repoPath !== "LICENSE";
  return githubUrl(repoPath, { dir }) + tail;
}
