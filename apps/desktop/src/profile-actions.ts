import { isLoaded } from "./summary";
import type { AgentId, Scan, Skill, Turn, Turned } from "./types";
import { list, plural } from "./words";
import { t } from "./i18n";

export function filterProfileSkills(skills: Skill[], names: string[], text: string, missingOnly: boolean) {
  const known = new Map(skills.map((s) => [s.name, s]));
  const missing = names.filter((name) => !known.has(name));
  // A new scan can resolve the last missing skill and remove the Missing filter.
  const subset = missingOnly && missing.length ? missing : names;
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = subset.filter((name) => words.every((word) => name.toLowerCase().includes(word)));
  return { known, shown, missing: missing.length };
}

/** Which previews can change this agent, before the core checks the actual files. */
export function profileActions(skills: Skill[], names: Set<string>, id: AgentId) {
  const present: string[] = [];
  const inactive: string[] = [];
  const absent = new Set(names);
  let on = false;
  let off = false;
  let outside = false;
  const reasons = new Set<string>();
  for (const skill of skills) {
    const cell = skill.cells.find((c) => c.agent === id);
    if (!cell?.entries.length) continue;
    if (!names.has(skill.name)) {
      outside ||= cell.switch.state === "on";
      continue;
    }
    absent.delete(skill.name);
    if (cell.entries.some(isLoaded)) present.push(skill.name);
    else inactive.push(skill.name);
    if (cell.switch.state === "none") reasons.add(cell.switch.why);
    else if (cell.switch.state === "off") on = true;
    else off = true;
  }
  const loaded = present.length;
  const here = loaded + inactive.length;
  // Avoid switching off unrelated skills unless a profile skill is loaded or can be enabled.
  const only = on || (loaded > 0 && outside);
  const why = reasons.size === 1 ? [...reasons][0] : t("These skills have no individual switches.");
  return {
    id, here, loaded, present, inactive, absent: [...absent],
    can: { on, off, only }, why: on || off || only || !here ? null : why,
  };
}

/** A new scan can make a previously selected agent unavailable. Never widen the selection. */
export function turnTargets(scan: Scan, names: string[], selected: AgentId[], turn: Turn) {
  const profile = new Set(names);
  return scan.agents
    .filter(({ id }) => selected.includes(id) && profileActions(scan.skills, profile, id).can[turn])
    .map(({ id }) => id);
}

/** A refused switch-on must not leave "Use only" turning off everything else in that agent. */
export function wouldEmpty(skills: Skill[], names: string[], preview: ReturnType<typeof turnPreview>) {
  const profile = new Set(names);
  return preview.agents.filter((agent) => {
    const switches = preview.byAgent.get(agent)!;
    return switches.off.length && !switches.on.length && !profileActions(skills, profile, agent).loaded;
  });
}

/** A successful edit can affect fewer agents than the request. Use the accepted steps. */
export function turnPreview({ plan, skipped, turned_on, turned_off }: Turned, turn: Turn) {
  const limited = skipped.length > 0 || plan.refused.length > 0;
  const byAgent = new Map<AgentId, { on: string[]; off: string[] }>();
  if (!plan.edits.length) {
    const summary = limited ? t("Nothing can be changed. See what was skipped below.") : t("Nothing changes. These switches are already set.");
    return { agents: [], byAgent, outside: [], limited, summary };
  }
  const outside = new Set<string>();
  for (const step of plan.steps) {
    if (step.do !== "switch") continue;
    const group = byAgent.get(step.agent) ?? { on: [], off: [] };
    (step.on ? group.on : group.off).push(step.skill);
    byAgent.set(step.agent, group);
    if (turn === "only" && !step.on) outside.add(step.skill);
  }
  const parts = [
    turned_on > 0 && t("turns on {count}", { count: plural(turned_on, "skill") }),
    turned_off > 0 && (turn === "only"
      ? t("turns off {count} outside this profile", { count: plural(turned_off, "skill") })
      : t("turns off {count}", { count: plural(turned_off, "skill") })),
  ].filter((part): part is string => !!part);
  const changes = t("This {changes}.", { changes: list(parts) });
  const summary = turn === "only" && !turned_off ? t("{summary} No other skills will turn off.", { summary: changes }) : changes;
  return { agents: [...byAgent.keys()], byAgent, outside: [...outside], limited, summary };
}
