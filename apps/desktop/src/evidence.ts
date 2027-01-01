import { type Issue, rulesOf } from "./issues";
import { faults } from "./summary";
import type { AgentId, Instructions, Owner, Scan } from "./types";
import { AGENT } from "./words";

/** One place where a problem was found, and the agents that meet it there. */
export type Place = {
  /** `null` for an instruction file. */
  skill: string | null;
  agents: AgentId[];
  /** The real file or folder, after links. */
  path: string;
  line: number | null;
  message: string;
  /** Who writes the file. `null` for an instruction file. */
  owner: Owner | null;
};

type Found = Omit<Place, "agents"> & { agent: AgentId };

/** Without its own name, so that the same message about two agents is the same text. */
function neutral(message: string, agent: AgentId): string {
  return message.replace(new RegExp(`(?<![\\w./-])${AGENT[agent]}(?![\\w/-])`, "g"), "this agent");
}

/** Agents that read the same file share one place. */
function together(all: Found[]): Place[] {
  const places = new Map<string, { place: Place; shared: string }>();
  for (const { agent, ...found } of all) {
    const shared = neutral(found.message, agent);
    const key = JSON.stringify([found.skill, found.path, found.line, shared]);
    const known = places.get(key);
    if (!known) places.set(key, { place: { ...found, agents: [agent] }, shared });
    else if (!known.place.agents.includes(agent)) known.place.agents.push(agent);
  }
  return [...places.values()].map(({ place, shared }) => ({
    ...place,
    message: place.agents.length > 1 ? shared.replace(/^this/, "This") : place.message,
  }));
}

export function evidence(issue: Issue, scan: Scan, instructions: Instructions | null, home: string): Place[] {
  const rules = rulesOf(issue);
  const owners = new Map(scan.copies.map((c) => [c.id, c.owner]));
  const wanted = new Set(issue.skills);
  const inSkills = scan.skills
    .filter((skill) => wanted.has(skill.name))
    .flatMap((skill) =>
      skill.cells
        .filter((cell) => issue.cells.has(`${skill.name}/${cell.agent}`))
        .flatMap((cell) =>
          faults(cell, home)
            .filter((fault) => rules.includes(fault.cause))
            .map(({ entry, line, message }): Found => ({
              skill: skill.name,
              agent: cell.agent,
              path: entry.copy ? `${entry.copy}/SKILL.md` : entry.path,
              line,
              message,
              owner: (entry.copy && owners.get(entry.copy)) || null,
            })),
        ),
    );
  const inFiles = (instructions?.agents ?? [])
    .filter((a) => issue.agents.includes(a.agent))
    .flatMap((a) =>
      a.files.flatMap((file) =>
        file.findings
          .filter((f) => rules.includes(`instructions:${f.rule}`))
          .map(({ line, message }): Found => ({
            skill: null,
            agent: a.agent,
            path: file.path,
            line,
            message,
            owner: null,
          })),
      ),
    );
  return together([...inSkills, ...inFiles]);
}
