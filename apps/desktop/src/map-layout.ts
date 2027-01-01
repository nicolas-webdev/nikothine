import type { AgentId, Cell, Scan, Skill, SkillCopy } from "./types";
import { AGENT, BY_HAND, STATE, list, offReason, originOf, plural, order } from "./words";
import { reasons } from "./summary";

export type MapBand = "shared" | "agent";
export type GroupKind = "shared" | "bundled" | "plugin" | "account" | "mixed";

export type MapGroup = {
  name: string;
  full: string;
  band: MapBand;
  kind: GroupKind;
  subtitle: string;
  skills: Skill[];
};

export type MapCellKind = "green" | "amber" | "red" | "gray" | "absent" | "skipped" | "not_applicable";

const NAMED_SHARED = 3;
const NAMED_AGENT = 4;

/**
 * Agents proven in `crates/core/src/rules/mod.rs` to ignore `disable-model-invocation`.
 * Keeping an invoke-only skill out of these agents prevents them from starting it unasked.
 */
const IGNORES_INVOKE_ONLY = new Set<AgentId>(["codex", "antigravity", "fx"]);

function short(source: string): string {
  return source.split("/").pop()!.replace("Your claude.ai account", "Account");
}

function entriesOf(skill: Skill) {
  return skill.cells.flatMap((c) => c.entries);
}

/** A skill is shared when at least one copy sits in a user folder rather than only bundled/plugin/account paths. */
export function skillBand(skill: Skill): MapBand {
  return entriesOf(skill).some((e) => e.scope.kind === "user") ? "shared" : "agent";
}

function groupKind(skills: Skill[], band: MapBand): GroupKind {
  if (band === "shared") return "shared";
  const scopes = new Set(skills.flatMap((s) => entriesOf(s).map((e) => e.scope.kind)));
  if (scopes.size === 1) {
    if (scopes.has("bundled")) return "bundled";
    if (scopes.has("plugin")) return "plugin";
    if (scopes.has("account")) return "account";
  }
  return "mixed";
}

function subtitleFor(kind: GroupKind, count: number): string {
  switch (kind) {
    case "bundled":
      return `Built-in · ${count}`;
    case "plugin":
      return `Plugin · ${count}`;
    case "account":
      return `Account · ${count}`;
    default:
      return plural(count, "skill");
  }
}

function sortSkills(skills: Skill[]): Skill[] {
  const pattern = (skill: Skill) =>
    skill.cells.map((c) => (c.colour === "green" || c.colour === "amber" ? 0 : 1)).join("");
  return [...skills].sort((a, b) => pattern(a).localeCompare(pattern(b)) || order(a.name, b.name));
}

function buildBand(
  skills: Skill[],
  band: MapBand,
  sources: Map<string, string[]>,
  namedLimit: number,
): MapGroup[] {
  const by = new Map<string, Skill[]>();
  for (const skill of skills) {
    const source = sources.get(skill.name)?.[0] ?? BY_HAND;
    by.set(source, [...(by.get(source) ?? []), skill]);
  }
  const byHand = by.get(BY_HAND) ?? [];
  by.delete(BY_HAND);
  const sorted = [...by].sort((a, b) => b[1].length - a[1].length || order(a[0], b[0]));
  const named = sorted.slice(0, namedLimit).map(([source, list]) => {
    const kind = groupKind(list, band);
    return {
      name: short(source),
      full: source,
      band,
      kind,
      subtitle: subtitleFor(kind, list.length),
      skills: sortSkills(list),
    };
  });
  const rest = sorted.slice(namedLimit).flatMap(([, list]) => list);
  const out: MapGroup[] = [...named];
  if (rest.length > 0) {
    const kind = groupKind(rest, band);
    const name = band === "shared" ? "Other shared" : kind === "plugin" ? "Plugins" : "Other";
    out.push({
      name,
      full: band === "shared" ? "All other shared sources" : "All other built-in and plugin sources",
      band,
      kind,
      subtitle: subtitleFor(kind, rest.length),
      skills: sortSkills(rest),
    });
  }
  if (byHand.length > 0) {
    const kind = groupKind(byHand, band);
    out.push({
      name: "By hand",
      full: BY_HAND,
      band,
      kind,
      subtitle: subtitleFor(kind, byHand.length),
      skills: sortSkills(byHand),
    });
  }
  return out;
}

/**
 * Group skills into two ordered bands: shared user skills first (left), then agent-specific
 * built-ins, plugins and account skills (right).
 */
export function mapGroups(scan: Scan, sources: Map<string, string[]>): MapGroup[] {
  const shared: Skill[] = [];
  const agent: Skill[] = [];
  for (const skill of scan.skills) {
    if (skillBand(skill) === "shared") shared.push(skill);
    else agent.push(skill);
  }
  return [
    ...buildBand(shared, "shared", sources, NAMED_SHARED),
    ...buildBand(agent, "agent", sources, NAMED_AGENT),
  ];
}

function isInvokeOnlySkipped(skill: Skill, cell: Cell, copies: Map<string, SkillCopy>): boolean {
  if (cell.entries.length > 0) return false;
  if (!IGNORES_INVOKE_ONLY.has(cell.agent)) return false;
  const presentCopies = entriesOf(skill)
    .map((e) => (e.copy ? copies.get(e.copy) : undefined))
    .filter((c): c is SkillCopy => Boolean(c));
  if (!presentCopies.some((c) => c.manifest.disable_model_invocation)) return false;
  return skill.cells.some((c) => !IGNORES_INVOKE_ONLY.has(c.agent) && c.entries.length > 0);
}

/** Classify one cell on the map so agent-only blanks and invoke-only skips never read like sync drift. */
export function mapCellKind(skill: Skill, cell: Cell, band: MapBand, copies: Map<string, SkillCopy>): MapCellKind {
  if (cell.entries.length > 0) return cell.colour;
  if (band === "agent") return "not_applicable";
  if (isInvokeOnlySkipped(skill, cell, copies)) return "skipped";
  return "absent";
}

/** Plain-English hover explanation that distinguishes real absence from intentional harness boundaries. */
export function explainCell(skill: Skill, cell: Cell, home: string, copies: Map<string, SkillCopy>): string {
  const agent = AGENT[cell.agent];
  if (cell.entries.length > 0) {
    const why = reasons(cell, home).join(". ").replaceAll("`", "");
    return `${skill.name} in ${agent}: ${STATE[cell.colour].toLowerCase()}${why ? `. ${why}` : ""}`;
  }

  const band = skillBand(skill);
  if (band === "agent") {
    const allEntries = entriesOf(skill);
    const presentAgents = [...new Set(skill.cells.filter((c) => c.entries.length > 0).map((c) => AGENT[c.agent]))];
    const firstCopy = allEntries.map((e) => (e.copy ? copies.get(e.copy) : undefined)).find(Boolean);
    if (allEntries.every((e) => e.scope.kind === "bundled") && presentAgents.length > 0) {
      return `${skill.name} in ${agent}: not applicable. Built into ${list(presentAgents)} only`;
    }
    if (allEntries.every((e) => e.scope.kind === "plugin")) {
      const from = firstCopy ? originOf(firstCopy).from : null;
      const where = presentAgents.length > 0 ? ` (${list(presentAgents)})` : "";
      const source = from ? `from ${from}` : "a plugin";
      return `${skill.name} in ${agent}: not installed here. Plugin ${source}${where}`;
    }
    if (allEntries.every((e) => e.scope.kind === "account")) {
      return `${skill.name} in ${agent}: not applicable. Synced from your claude.ai account only`;
    }
    if (presentAgents.length > 0) {
      return `${skill.name} in ${agent}: not applicable. Specific to ${list(presentAgents)}`;
    }
  }

  if (isInvokeOnlySkipped(skill, cell, copies)) {
    return `${skill.name} in ${agent}: skipped by design. Invoke-only skill — ${agent} ignores disable-model-invocation and would start it unasked`;
  }

  const why = cell.entries
    .flatMap((e) => (e.load.state === "off" ? [offReason(e.load.reason, home)] : []))
    .join(". ");
  return `${skill.name} in ${agent}: ${STATE.none.toLowerCase()}. ${why || "It is in no folder this agent reads"}`;
}
