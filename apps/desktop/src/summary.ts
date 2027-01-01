import { backendText, t } from "./i18n";
import { recorded } from "./insights";
import type { AgentId, Cell, Colour, Effect, Entry, Instructions, Label, Scan, Skill, SkillCopy, Usage } from "./types";
import { AGENT, LABEL, WHY, instructionProblem, offReason, originOf, sentence, skillProblem } from "./words";

export function cellKey(skill: string, agent: AgentId): string {
  return `${skill}/${agent}`;
}

export function isLoaded(entry: Entry): boolean {
  return entry.load.state === "loaded";
}

/** Whether another agent can start from this entry: not from Claude Code's trash, a broken link or an unreadable folder. */
export function isSource(entry: Entry): boolean {
  const trashed = (path: string | null | undefined) => !!path?.split("/").includes(".trash");
  if (trashed(entry.path) || trashed(entry.copy)) return false;
  const reason = entry.load.state === "off" ? entry.load.reason?.kind : null;
  return reason !== "broken_link" && reason !== "unreadable";
}

/** A skill that exists only in the trash or as a broken link has nothing to give. */
export function hasSource(skill: Skill): boolean {
  return skill.cells.some((c) => c.entries.some(isSource));
}

export function loadedIn(scan: Scan, agent: AgentId): Entry[] {
  return scan.skills
    .flatMap((s) => s.cells)
    .filter((c) => c.agent === agent)
    .flatMap((c) => c.entries)
    .filter(isLoaded);
}

/** The entries that give a cell its colour. Problems of a worse copy do not matter to the agent. */
function deciding(cell: Cell): Entry[] {
  const blocks = (entry: Entry) => entry.findings.some((f) => f.effect === "blocks");
  switch (cell.colour) {
    case "green":
      return [];
    case "amber":
      return cell.entries.filter((e) => isLoaded(e) && !blocks(e));
    case "red":
      return cell.entries.filter(isLoaded);
    case "gray":
      return cell.entries;
  }
}

type Fault = { cause: string; entry: Entry; line: number | null; message: string };

/** What is wrong with a cell. A proven block has its own cause, because it reads differently. */
export function faults(cell: Cell, home: string): Fault[] {
  return deciding(cell).flatMap((entry): Fault[] => {
    const { load, findings } = entry;
    if (load.state === "loaded") {
      return findings.map(({ rule, effect, line, message }) => ({
        cause: effect === "blocks" ? `blocks:${rule}` : rule,
        entry,
        line,
        message,
      }));
    }
    const { reason } = load;
    if (reason.kind !== "broken_link" && reason.kind !== "unreadable") return [];
    const cause = reason.kind === "broken_link" ? "broken-link" : "unreadable";
    return [{ cause, entry, line: null, message: sentence(offReason(reason, home)) }];
  });
}

function causes(cell: Cell): string[] {
  return [...new Set(faults(cell, "").map((f) => f.cause))];
}

/** Why a cell is not green. */
export function reasons(cell: Cell, home: string): string[] {
  const all = deciding(cell).flatMap(({ load, findings }) =>
    load.state === "off" ? [offReason(load.reason, home)] : findings.map((f) => backendText(f.message)),
  );
  return [...new Set(all)];
}

/** Always in the order of the columns. */
function inOrder(agents: Set<AgentId>): AgentId[] {
  return (Object.keys(AGENT) as AgentId[]).filter((a) => agents.has(a));
}

type Problem = {
  key: string;
  effect: Effect;
  title: string;
  why: string;
  agents: AgentId[];
  skills: string[];
  /** `skill/agent` for every place this touches. */
  cells: Set<string>;
};

/** Blocked skills first, then what costs every session, then the rest by the number of skills. */
export function problems(scan: Scan, instructions: Instructions | null): Problem[] {
  const groups = new Map<string, { agents: Set<AgentId>; skills: Set<string>; cells: Set<string>; why: string }>();
  for (const skill of scan.skills) {
    for (const cell of skill.cells) {
      for (const cause of causes(cell)) {
        const group = groups.get(cause) ?? {
          agents: new Set(),
          skills: new Set(),
          cells: new Set(),
          why: WHY[cause] ?? "",
        };
        groups.set(cause, group);
        group.agents.add(cell.agent);
        group.skills.add(skill.name);
        group.cells.add(cellKey(skill.name, cell.agent));
      }
    }
  }
  const ofSkills = [...groups]
    .sort((a, b) => b[1].skills.size - a[1].skills.size)
    .map(([cause, { agents, skills, cells, why }]): Problem => ({
      key: cause,
      effect: cause.startsWith("blocks:") ? "blocks" : "limits",
      title: skillProblem(cause, skills.size),
      why,
      agents: inOrder(agents),
      skills: [...skills],
      cells,
    }));
  const settings = scan.problems.map((p): Problem => ({
    key: p.path,
    effect: "limits",
    title: "A settings file cannot be read",
    why: t("{path}: {message}. Some answers may be wrong.", { path: p.path, message: backendText(p.message) }),
    agents: [],
    skills: [],
    cells: new Set(),
  }));
  const isBlock = (p: Problem) => p.effect === "blocks";
  return [
    ...ofSkills.filter(isBlock),
    ...settings,
    ...ofInstructions(instructions),
    ...ofSkills.filter((p) => !isBlock(p)),
  ];
}

function ofInstructions(instructions: Instructions | null): Problem[] {
  const groups = new Map<string, { agents: Set<AgentId>; messages: Set<string> }>();
  for (const agent of instructions?.agents ?? []) {
    for (const finding of [...agent.files.flatMap((f) => f.findings), ...agent.findings]) {
      const group = groups.get(finding.rule) ?? { agents: new Set(), messages: new Set() };
      groups.set(finding.rule, group);
      group.agents.add(agent.agent);
      group.messages.add(finding.message);
    }
  }
  return [...groups].map(([rule, { agents, messages }]) => ({
    key: `instructions:${rule}`,
    effect: "limits",
    title: instructionProblem(rule, inOrder(agents)),
    why: [...messages]
      .map((m) => t("{note}.", { note: backendText(m) }))
      .reduce((first, next) => t("{first} {next}", { first, next })),
    agents: inOrder(agents),
    skills: [],
    cells: new Set(),
  }));
}

type Uses = {
  count: number;
  inferred: boolean;
  last: number;
  /** An agent whose log cannot be read loads the skill too. */
  atLeast: boolean;
};

const counted = new WeakMap<Usage, Set<AgentId>>();

/** Agents with some recorded use. Without any, there may be no logs at all. */
function withHistory(usage: Usage): Set<AgentId> {
  let agents = counted.get(usage);
  if (!agents) counted.set(usage, (agents = new Set(usage.agents.flatMap((a) => (recorded(usage, a.agent) ? [a.agent] : [])))));
  return agents;
}

/** `null` when the count is unknown. That includes 0 uses where one agent cannot be counted. */
export function usesOf(skill: Skill, usage: Usage): Uses | null {
  let known = false;
  const total: Uses = { count: 0, inferred: false, last: 0, atLeast: false };
  const history = withHistory(usage);
  for (const agent of usage.agents) {
    if (!history.has(agent.agent)) {
      total.atLeast ||= skill.cells.some((c) => c.agent === agent.agent && c.entries.some(isLoaded));
      continue;
    }
    const count = agent.skills[skill.name];
    const present = skill.cells.some((c) => c.agent === agent.agent && c.entries.length > 0);
    known ||= present || count !== undefined;
    if (!count) continue;
    total.count += count.uses + count.typed;
    total.inferred ||= agent.label === "inferred";
    total.last = Math.max(total.last, count.last_used);
  }
  return known && (total.count > 0 || !total.atLeast) ? total : null;
}

export function labelOf(usage: Usage, agent: AgentId): Label {
  return withHistory(usage).has(agent) ? usage.agents.find((a) => a.agent === agent)!.label : "unknown";
}

/** How an agent's uses were counted, or why they are unknown. */
export function countNote(usage: Usage, agent: AgentId): string {
  const label = labelOf(usage, agent);
  const silent = label === "unknown" && usage.agents.some((a) => a.agent === agent && a.label !== "unknown");
  return silent ? t("Unknown, because no use of any skill is recorded for this agent") : LABEL[label];
}

export type Filter = {
  text: string;
  colour: Colour | null;
  /** The cells of one problem. */
  only: Set<string> | null;
  agent: AgentId | null;
};

/** With an agent, the other parts of the filter look only at that agent. */
export function matches(skill: Skill, filter: Filter): boolean {
  if (!skill.name.toLowerCase().includes(filter.text.trim().toLowerCase())) return false;
  const { only } = filter;
  const cells = skill.cells.filter(
    (c) => (!filter.agent || c.agent === filter.agent) && (!only || only.has(cellKey(skill.name, c.agent))),
  );
  if (cells.length === 0) return false;
  if (filter.agent && !cells.some((c) => c.entries.some(isLoaded))) return false;
  return !filter.colour || cells.some((c) => c.colour === filter.colour && c.entries.length > 0);
}

/** Where a skill came from, by copy. What an agent loads counts, and old copies only when nothing loads. */
export function sourcesOf(skill: Skill, copies: Map<string, SkillCopy>): string[] {
  const entries = skill.cells.flatMap((c) => c.entries).filter((e) => e.copy);
  const loaded = entries.filter(isLoaded);
  const from = (loaded.length > 0 ? loaded : entries).flatMap((e) => {
    const copy = copies.get(e.copy!);
    return copy ? originOf(copy).from : [];
  });
  return [...new Set(from)];
}
