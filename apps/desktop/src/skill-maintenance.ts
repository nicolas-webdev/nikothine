import { t } from "./i18n";
import { rare, recorded } from "./insights";
import { cellKey, isLoaded } from "./summary";
import type { AgentId, Scan, Usage } from "./types";

export function lowUsage(scan: Scan, usage: Usage) {
  if (usage.unread.length) return [];
  const rows = rare(scan, usage);
  const counted = new Set(rows.map(row => cellKey(row.name, row.agent)));
  const logs = new Map(usage.agents.map(a => [a.agent, recorded(usage, a.agent)]));
  for (const { name, cells } of scan.skills) for (const cell of cells) {
    if (!cell.entries.some(isLoaded) || counted.has(cellKey(name, cell.agent))) continue;
    const log = logs.get(cell.agent);
    if (!log) continue;
    const count = log.skills[name];
    if (count && count.uses + count.typed !== 0) continue;
    rows.push({ name, agent: cell.agent, inferred: log.label === "inferred", calls: 0, tokens: 0 });
  }
  return rows;
}

/** Only compare skills loaded by the same agent. No description text leaves this function. */
export function overlaps(scan: Scan) {
  const copies = new Map(scan.copies.map(copy => [copy.id, copy]));
  const groups = new Map<string, { agent: AgentId; names: Set<string>; reason: string }>();
  const add = (agent: AgentId, name: string, reason: string, value?: string) => {
    if (!value) return;
    const key = JSON.stringify([reason, agent, value]);
    const group = groups.get(key) ?? { agent, reason, names: new Set<string>() };
    group.names.add(name);
    groups.set(key, group);
  };
  for (const { name, cells } of scan.skills) for (const cell of cells) for (const entry of cell.entries) {
    if (!entry.copy || !isLoaded(entry)) continue;
    const copy = copies.get(entry.copy);
    if (!copy) continue;
    add(cell.agent, name, t("Identical SKILL.md"), copy.hash);
    add(cell.agent, name, t("Matching descriptions"), copy.manifest.description?.trim().toLowerCase().replace(/\s+/g, " "));
  }
  const seen = new Set<string>();
  return [...groups.values()].flatMap(({ agent, reason, names }) => {
    const key = JSON.stringify([agent, ...names]);
    if (names.size < 2 || seen.has(key)) return [];
    seen.add(key);
    return [{ agent, reason, names: [...names] }];
  });
}
