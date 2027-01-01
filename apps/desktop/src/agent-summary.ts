import { order } from "./words";
import { isLoaded, isSource } from "./summary";
import type { AgentId, Cell, Colour, Scan, Server } from "./types";

/** How many of the agent's skills are in each state. A skill it does not have counts nowhere. */
export function skillStates(scan: Scan, agent: AgentId): Record<Colour, number> {
  const counts: Record<Colour, number> = { green: 0, amber: 0, red: 0, gray: 0 };
  for (const skill of scan.skills) {
    const cell = skill.cells.find((c) => c.agent === agent);
    if (cell && cell.entries.length > 0) counts[cell.colour] += 1;
  }
  return counts;
}

export function serversOf(scan: Scan, agent: AgentId): { server: Server; on: boolean | null }[] {
  return scan.servers.flatMap((server) => {
    const own = server.places.filter((p) => p.agent === agent);
    if (own.length === 0) return [];
    const on = own.some((p) => p.on) ? true : own.some((p) => p.on === null) ? null : false;
    return [{ server, on }];
  });
}

/** Servers that another agent has and this one can get in one step: their setup holds no key. */
export function serversToAdd(scan: Scan, agent: AgentId): Server[] {
  return scan.servers.filter((s) => s.share && !s.zapier && !s.places.some((p) => p.agent === agent));
}

/** Skills another agent loads that this one does not have at all, the most shared first.
 * A copy in the trash is nothing to give. */
export function skillsToAdd(scan: Scan, agent: AgentId): string[] {
  const gives = (c: Cell) => c.entries.some((e) => isLoaded(e) && isSource(e));
  return scan.skills
    .filter((skill) => {
      const own = skill.cells.find((c) => c.agent === agent);
      return (!own || own.entries.length === 0) && skill.cells.some((c) => c.agent !== agent && gives(c));
    })
    .map((skill) => ({ name: skill.name, by: skill.cells.filter(gives).length }))
    .sort((a, b) => b.by - a.by || order(a.name, b.name))
    .map((s) => s.name);
}
