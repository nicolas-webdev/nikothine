import type { AgentId, AgentUsage, Instructions, Scan, Usage } from "./types";
import { AGENT } from "./words";
import { storage } from "./storage";

export type Snapshot = { at: number; items: Record<string, string> };
export function snapshot(scan: Scan, instructions: Instructions, at: number): Snapshot {
  const items: Record<string, string> = {};
  const hashes = new Map(scan.copies.map(c => [c.id, c.hash]));
  for (const agent of scan.agents) items["CLI · " + agent.name] = agent.version ?? "unknown";
  for (const skill of scan.skills) for (const cell of skill.cells) {
    if (!cell.entries.length) continue;
    items["Skill · " + AGENT[cell.agent] + " · " + skill.name] = cell.entries.map(e =>
      [e.load.state, cell.colour, hashes.get(e.copy ?? "")].join("/")).sort().join(",");
  }
  for (const agent of instructions.agents) for (const file of agent.files)
    items["Instructions · " + AGENT[agent.agent] + " · " + file.path] = file.digest + "/" + file.load.state;
  for (const server of scan.servers) for (const place of server.places) {
    const key = "MCP · " + AGENT[place.agent] + " · " + place.name;
    items[key] = [...(items[key] ?? ""), place.on === null ? "?" : place.on ? "+" : "-"].sort().join("");
  }
  return { at, items };
}

export function differences(before: Snapshot, after: Snapshot) {
  return [...new Set([...Object.keys(before.items), ...Object.keys(after.items)])].sort().flatMap(key => {
    const a = before.items[key], b = after.items[key];
    if (a === b) return [];
    return [(a === undefined ? "Added" : b === undefined ? "Removed" : "Changed") + " · " + key];
  });
}

// Keep the first reading today plus the last reading of each previous day.
export function remember(key: string, current: Snapshot) {
  try {
    const stored = JSON.parse(storage.getItem(key) ?? "[]") as Snapshot[];
    const today = new Date(current.at).toDateString();
    const byDay = new Map(stored.map(s => [new Date(s.at).toDateString(), s]));
    byDay.delete(today);
    const prior = [...byDay.values()];
    const first = stored.find(s => new Date(s.at).toDateString() === today);
    const days = [...prior, current].slice(-8);
    const keep = first && differences(first, current).length ? [...days.slice(0,-1), first, current] : days;
    storage.setItem(key, JSON.stringify(keep));
    return keep;
  } catch { return null; }
}

/** The log of an agent, or `null` when its use is unknown. No recorded use at all can also mean that there are no logs. */
export function recorded(usage: Usage, agent: AgentId): AgentUsage | null {
  const log = usage.agents.find(a => a.agent === agent);
  return log && log.label !== "unknown" && Object.values(log.skills).some(c => c.uses + c.typed > 0) ? log : null;
}

/** Agents with loaded skills whose use is unknown. */
export function unrecorded(scan: Scan, usage: Usage): AgentId[] {
  const loading = new Set(scan.skills.flatMap(s => s.cells.flatMap(c => c.entries.some(e => e.load.state === "loaded") ? [c.agent] : [])));
  return [...loading].filter(agent => !recorded(usage, agent));
}

export function rare(scan: Scan, usage: Usage) {
  if (usage.unread.length) return [];
  const logs = new Map(usage.agents.map(a => [a.agent, recorded(usage, a.agent)]));
  const descriptions = new Map(scan.copies.map(c => [c.id, c.manifest.description]));
  return scan.skills.flatMap(skill => skill.cells.flatMap(cell => {
    const log = logs.get(cell.agent);
    if (!log) return [];
    const count = log.skills[skill.name];
    const calls = count ? count.uses + count.typed : 0;
    if (calls > 1) return [];
    const bytes = cell.entries.reduce((total, e) => {
      const description = e.automatic && e.load.state === "loaded" && e.copy && descriptions.get(e.copy);
      return total + (description ? new TextEncoder().encode(description).length : 0);
    }, 0);
    return bytes ? [{ name: skill.name, agent: cell.agent, calls, inferred: log.label === "inferred", tokens: Math.ceil(bytes / 4) }] : [];
  })).sort((a,b) => b.tokens - a.tokens);
}
