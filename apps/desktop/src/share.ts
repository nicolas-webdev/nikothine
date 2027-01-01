import { skillCommand, skillPage } from "./discover";
import type { SkillCopy } from "./types";

/** How someone else gets the same skill: from its repository, or from a file you export. */
export type Sharing = { kind: "repo"; repo: string; command: string; page: string | null } | { kind: "export" };

const GITHUB = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;

/** A repository that an installer recorded comes before one that only a plugin names. */
export function sharing(name: string, copies: SkillCopy[]): Sharing {
  const named = copies.filter((c) => c.origin.repo);
  const best = named.find((c) => !c.origin.claimed) ?? named[0];
  const repo = best?.origin.repo ?? copies.find((c) => c.origin.installed_from)?.origin.installed_from;
  if (!repo) return { kind: "export" };
  // Elsewhere than GitHub, the scan writes the host before the path.
  if (GITHUB.test(repo)) return { kind: "repo", repo, command: skillCommand(repo, name), page: skillPage(repo, name) };
  return { kind: "repo", repo, command: skillCommand(`https://${repo}`, name), page: null };
}
