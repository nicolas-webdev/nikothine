import type { Upstream } from "./types";

const scheme = "nikothine://install?";

/** Share only a location and immutable revision. Never accept an arbitrary command or target. */
export function readInstallLink(text: string): Upstream | null {
  if (!text.startsWith(scheme) || text.length > 2048 || text.includes("#")) return null;
  const query = new URLSearchParams(text.slice(scheme.length));
  const repo = query.get("repo");
  const path = query.get("path");
  const commit = query.get("commit");
  if (query.size !== 3 || !repo || path === null || !commit) return null;
  if (!/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/.test(repo) || /\/\.{1,2}$/.test(repo)) return null;
  if (path && path.split("/").some(s => !/^[a-zA-Z0-9_ .@+-]+$/.test(s) || !s.trim() || s === "." || s === "..")) return null;
  if (!/^[a-f0-9]{40}$/.test(commit)) return null;
  return { repo, path, commit };
}

export function installLink({ repo, path, commit }: Upstream) {
  const text = scheme + new URLSearchParams({ repo, path, commit });
  return readInstallLink(text) ? text : null;
}
