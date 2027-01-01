import type { Issue } from "./issues";
import type { Ignored } from "./types";

/** A problem comes back when it touches another skill or agent, or when it starts to block. */
export function isIgnored(issue: Issue, ignored: Ignored[]): boolean {
  const then = ignored.find((i) => i.key === issue.key);
  return (
    then !== undefined &&
    (issue.effect !== "blocks" || then.effect === "blocks") &&
    issue.agents.every((agent) => then.agents.includes(agent)) &&
    [...issue.cells].every((cell) => then.cells.includes(cell))
  );
}

/** Drops what it cannot read, because the store can come from another version of the app. */
export function parseIgnored(text: string | null): Ignored[] {
  try {
    const all: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(all)) return [];
    return all.filter((i) => typeof i?.key === "string" && Array.isArray(i.agents) && Array.isArray(i.cells));
  } catch {
    return [];
  }
}
