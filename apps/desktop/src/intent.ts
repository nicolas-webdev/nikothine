import type { Issue } from "./issues";
import { isLoaded, cellKey } from "./summary";
import type { Row } from "./sync";
import type { AgentId, Entry, Skill } from "./types";
import { AGENT, list, plural } from "./words";

/** The repair that uses the newest copy of every differing skill everywhere, all at once. */
export const OUT_OF_SYNC = "out-of-sync";

/** A skill with a copy that a repair must not replace without asking. */
export type Held = {
  skill: string;
  by: "kept" | "library";
  /** Agents with a copy of their own that the Library leaves out. */
  agents: AgentId[];
  /** No other copies of the skill differ. */
  whole: boolean;
};

/** What a repair counts as yours: an installer's or your own folder, and nothing in the Trash. */
const own = (entry: Entry) => !!entry.copy && entry.scope.kind === "user" && !entry.path.includes("/.trash/");
const entriesOf = (skill: Skill, agent: AgentId) => skill.cells.find((c) => c.agent === agent)?.entries.filter(own) ?? [];

/** Why one skill cannot go along with the others. `null` when nothing speaks against it. */
export function heldOf(row: Row<Skill>): Held | null {
  const agents = (row.excluded ?? []).filter((agent) => entriesOf(row.of, agent).length > 0);
  const of = (by: Held["by"], whole: boolean): Held => ({ skill: row.name, by, agents, whole });
  if (row.standing === "kept") return of("kept", true);
  // You kept it, and a partial scan cannot tell whether that still holds.
  if (row.standing === "open" && row.at !== null) return of("kept", false);
  // Another agent can still lack the skill. That is for Sync, and no difference between copies.
  return agents.length > 0 ? of("library", !row.differs) : null;
}

/** The default repair would replace every differing copy. Set it aside when a choice is protected.
 * Repair can still preview the remaining skills as a separate selection. */
export function withIntent(issue: Issue, skills: Row<Skill>[]): Issue {
  if (issue.key !== OUT_OF_SYNC || !issue.fix) return issue;
  const rows = new Map(skills.map((row) => [row.name, row]));
  const held = issue.skills.flatMap((name) => {
    const row = rows.get(name);
    return (row && heldOf(row)) ?? [];
  });
  if (!held.length) return issue;
  const whole = new Set(held.filter((h) => h.whole).map((h) => h.skill));
  const left = issue.skills.filter((name) => !whole.has(name));
  if (!left.length) return { ...issue, held, settled: true };
  const meets = (name: string, agent: AgentId) => {
    const row = rows.get(name);
    return !row || (!row.excluded?.includes(agent) && entriesOf(row.of, agent).some(isLoaded));
  };
  const agents = issue.agents.filter((agent) => left.some((name) => meets(name, agent)));
  return {
    ...issue,
    held,
    title: left.length === 1 ? `${left[0]} is out of sync` : `${plural(left.length, "skill")} are out of sync`,
    skills: left,
    agents,
    cells: new Set(left.flatMap((name) => agents.filter((agent) => meets(name, agent)).map((agent) => cellKey(name, agent)))),
  };
}

/** Before you use one copy of the skill everywhere yourself. */
export function heldWarning({ by, agents }: Held): string {
  const names = list(agents.map((agent) => AGENT[agent]));
  const excluded = agents.length > 0 && `The Library leaves out ${names}, and this also replaces the copy there.`;
  return [by === "kept" && "You keep this difference as is. This replaces it.", excluded].filter(Boolean).join(" ");
}
