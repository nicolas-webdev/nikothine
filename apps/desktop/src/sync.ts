import type { CloudSync } from "./cloud";
import { type Skill, type AgentId, type Conflict, type Listing, type Move, type Scan, type Server, type SyncPlan, type SyncStep } from "./types";
import { type Kept, type Seen, changesSince, fingerprint, keptKey } from "./kept";
import { mapCellKind, skillBand } from "./map-layout";
import { placeState } from "./mcp-list";
import { hasSource, isLoaded } from "./summary";
import { order, plural } from "./words";
import { storage } from "./storage";

/** Where one agent stands with something that could be in all of them. */
export type Has = "on" | "off" | "missing" | "apart" | "unknown";

/** One skill or server, and every agent in the order of the scan. */
export type Spread<T> = {
  name: string;
  of: T;
  states: [AgentId, Has][];
  /** Agents that could get it. */
  missing: AgentId[];
  /** Two copies do not say the same. */
  differs: boolean;
  /** Agents that the Library leaves out. They keep their state and ask for nothing. */
  excluded?: AgentId[];
};

/** `open` and `changed` ask for a look. `changed` was kept once, and is no longer what you kept. */
export type Standing = "even" | "open" | "changed" | "kept" | "excluded";

export type Row<T> = Spread<T> & {
  standing: Standing;
  /** What to remember when you keep it, or `null` while something about it is unknown. */
  seen: Seen[] | null;
  /** Why a kept difference came back. */
  changes: string[];
  /** When you kept it, in seconds since 1970. An open row has it when a partial scan cannot tell whether it changed. */
  at: number | null;
};

/** What you decided on this machine, in the Library and here. */
export type Intent = { excluded(skill: string): AgentId[]; kept: Kept[]; versions?: Record<string, string> | undefined };

/** Your own skills. What a plugin, an account or an agent brings is not for the others,
 * and what is left only in the trash or as a broken link is for Repair. */
export function skillSpread(scan: Scan, differing: string[]): Spread<Skill>[] {
  const copies = new Map(scan.copies.map((c) => [c.id, c]));
  const different = new Set(differing);
  return scan.skills
    .filter((skill) => skillBand(skill) === "shared" && hasSource(skill))
    .map((skill) => {
      const states = skill.cells.map((cell): [AgentId, Has] => {
        if (cell.entries.some(isLoaded)) return [cell.agent, "on"];
        if (cell.entries.length > 0 || cell.switch.state === "off") return [cell.agent, "off"];
        return [cell.agent, mapCellKind(skill, cell, "shared", copies) === "absent" ? "missing" : "apart"];
      });
      return { name: skill.name, of: skill, states, missing: lacking(states), differs: different.has(skill.name) };
    })
    .sort(openFirst);
}

export function serverSpread(scan: Scan): Spread<Server>[] {
  const names = new Map<string, number>();
  for (const { name } of scan.servers) names.set(name.toLowerCase(), (names.get(name.toLowerCase()) ?? 0) + 1);
  return scan.servers
    .map((server) => {
      const states = scan.agents.map(({ id }): [AgentId, Has] => {
        const state = placeState(server.places, id);
        return [id, state === "unlisted" ? "missing" : state];
      });
      return { name: server.name, of: server, states, missing: lacking(states), differs: names.get(server.name.toLowerCase())! > 1 };
    })
    .sort(openFirst);
}

const lacking = (states: [AgentId, Has][]) => states.filter(([, has]) => has === "missing").map(([id]) => id);

/** Excluded agents have no bearing on whether the applicable agents match. */
export function isEven(one: Spread<unknown>) {
  if (one.missing.length || one.differs) return false;
  const states = new Set(one.states.flatMap(([id, state]) => (one.excluded?.includes(id) ? [] : [state])));
  return !states.has("unknown") && !(states.has("off") && states.has("on"));
}

/** The skill copies that each agent loads from your own folders. */
function loadedCopies(skill: Skill, hashes: Map<string, string>): Map<AgentId, { ids: string[]; version: string }> {
  return new Map(skill.cells.map(({ agent, entries }) => {
    const ids = entries.flatMap((e) => (isLoaded(e) && e.scope.kind === "user" && e.copy ? [e.copy] : []));
    return [agent, { ids, version: ids.map((id) => hashes.get(id) ?? "?").sort().join() }];
  }));
}

function leaveOut(row: Spread<Skill>, excluded: AgentId[], hashes: Map<string, string>, versions?: Record<string, string>): Spread<Skill> {
  if (!excluded.length) return row;
  const states = row.states.map(([id, has]): [AgentId, Has] => [id, has === "missing" && excluded.includes(id) ? "apart" : has]);
  // Excluded folders may be the only ones that differ. On an older helper
  // an unverified pair still needs review even if both manifests match.
  const copies = [...loadedCopies(row.of, hashes)].flatMap(([id, own]) => excluded.includes(id) ? [] : own.ids);
  const left = new Set(copies.map(id => versions?.[id] ?? id));
  return { ...row, states, missing: lacking(states), differs: row.differs && left.size > 1, excluded };
}

/** What a server connects to. An older helper over SSH sends neither its identity nor its address. */
const setupOf = ({ identity_hash, target, remote, needs }: Server) =>
  identity_hash || (target ? JSON.stringify([target, remote, [...needs].sort()]) : null);

/** One state for each agent, over every setup that has the name. */
function serverSeen(rows: Spread<Server>[]): Seen[] | null {
  const setups = rows.map(({ of }) => setupOf(of));
  const known = !setups.includes(null);
  // Without a setup to compare, a later change of one of them could not be seen.
  if (!known && rows.length > 1) return null;
  return rows[0]!.states.map(([agent]) => {
    const all = rows.map((r) => r.states.find(([id]) => id === agent)![1]);
    const has = (["on", "unknown", "off"] as const).find((state) => all.includes(state)) ?? "missing";
    const own = setups.flatMap((setup, i) => (all[i] === "missing" ? [] : [`${all[i]} ${setup}`]));
    return known && own.length ? { agent, has, version: fingerprint(own.sort().join()) } : { agent, has };
  });
}

function judge<T>(kind: Kept["kind"], row: Spread<T>, raw: Spread<T>, seen: Seen[] | null, scan: Scan, kept: Map<string, Kept>): Row<T> {
  const unsure = scan.problems.length > 0 || row.states.some(([id, has]) => has === "unknown" && !row.excluded?.includes(id));
  const out = { ...row, seen: unsure ? null : seen, changes: [] as string[], at: null };
  if (isEven(row)) return { ...out, standing: isEven(raw) ? "even" : "excluded" };
  const before = kept.get(keptKey({ kind, name: row.name }));
  if (!before || !seen) return { ...out, standing: "open" };
  const changes = changesSince(before.seen, seen, { kind, differs: row.differs });
  if (!changes.length) return { ...out, standing: "kept", at: before.at };
  // A file that could not be read is no news about an agent.
  return scan.problems.length ? { ...out, standing: "open", at: before.at } : { ...out, standing: "changed", changes };
}

const asks = ({ standing }: Row<unknown>) => standing === "open" || standing === "changed";
const settled = ({ standing }: Row<unknown>) => standing === "kept" || standing === "excluded";

/** Home and Sync count the same rows, including mixed on/off settings. What you keep on purpose is counted apart. */
export function agentComparison(scan: Scan, differing: string[], intent: Intent = { excluded: () => [], kept: [] }) {
  const kept = new Map(intent.kept.map((k) => [keptKey(k), k]));
  const hashes = new Map(scan.copies.map((c) => [c.id, intent.versions?.[c.id] ?? c.hash]));
  const skills = skillSpread(scan, differing).map((raw) => {
    const row = leaveOut(raw, intent.excluded(raw.name), hashes, intent.versions);
    const copies = row.differs ? loadedCopies(row.of, hashes) : null;
    const seen = row.states.flatMap(([agent, has]): Seen[] => {
      if (row.excluded?.includes(agent)) return [];
      const version = copies?.get(agent)?.version;
      return [version ? { agent, has, version } : { agent, has }];
    });
    return judge("skill", row, raw, seen, scan, kept);
  }).sort(openFirst);
  const spread = serverSpread(scan);
  const servers = spread.map((row) =>
    judge("server", row, row, serverSeen(spread.filter((r) => r.name.toLowerCase() === row.name.toLowerCase())), scan, kept));
  const skillChanges = skills.filter(asks);
  const serverChanges = servers.filter(asks);
  const skillKept = skills.filter(settled);
  const serverKept = servers.filter(settled);
  const total = skillChanges.length + serverChanges.length;
  const keeps = skillKept.length + serverKept.length;
  const changed = [...skillChanges, ...serverChanges].filter((row) => row.standing === "changed").length;
  const status = scan.problems.length ? "Partial scan"
    : scan.agents.length < 2 ? "Needs two agents"
      : !skills.length && !servers.length ? "Nothing to compare"
        : total ? `${plural(total, "item")} to review${keeps ? ` · ${keeps} kept` : ""}`
          : keeps ? `Nothing to review · ${keeps} kept` : "No differences found";
  return { skills, servers, skillChanges, serverChanges, skillKept, serverKept, total, changed, status };
}

/** Without the choices whose difference is gone. If it returns later, that is news.
 * The list of differing versions comes after the scan, so two copies prove nothing until they are one. */
export function stillKept(kept: Kept[], { skills, servers }: Pick<ReturnType<typeof agentComparison>, "skills" | "servers">, scan: Scan): Kept[] {
  if (scan.problems.length || scan.agents.length < 2) return kept;
  const even = new Set<string>();
  for (const [kind, rows] of [["skill", skills], ["server", servers]] as const) {
    for (const row of rows) if (row.standing === "even") even.add(keptKey({ kind, name: row.name }));
  }
  const separate = (name: string) => {
    const row = skills.find((s) => s.name === name);
    return !!row && new Set([...loadedCopies(row.of, new Map()).values()].flatMap((copies) => copies.ids)).size > 1;
  };
  const left = kept.filter((k) => !even.has(keptKey(k)) ||
    (k.kind === "skill" && k.seen.some((s) => s.version !== undefined) && separate(k.name)));
  return left.length === kept.length ? kept : left;
}

export function githubStatus(cloud: Pick<CloudSync, "connection" | "waiting" | "plan" | "busy" | "error">, remote: boolean) {
  if (remote) return "On this Mac only";
  if (cloud.error) return "Check connection";
  if (!cloud.connection) return "Checking…";
  if (!cloud.connection.repo) return "Not connected";
  if (cloud.busy) return "Comparing…";
  const conflicts = cloud.plan?.conflicts.filter((item) => !item.keep).length;
  if (conflicts) return plural(conflicts, "conflict");
  if (cloud.waiting) return `${plural(cloud.waiting, "change")} to review`;
  return cloud.plan ? "Up to date" : "Awaiting comparison";
}

const openFirst = (a: Spread<unknown>, b: Spread<unknown>) =>
  Number(b.differs) - Number(a.differs) || Number(isEven(a)) - Number(isEven(b)) || order(a.name, b.name);

type Steps = Pick<SyncPlan, "up" | "down">;

/** One line for the MCP list and one for the ignored problems, which can each have a hundred entries. */
export function grouped(steps: SyncStep[]): SyncStep[] {
  const whole = (thing: "mcp" | "ignored", name: string): SyncStep[] => {
    const all = steps.filter((s) => s.thing === thing);
    return all.length ? [{ key: thing, thing, name, step: "change", undone: false, parts: all.map((s) => ({ name: s.name, step: s.step })) }] : [];
  };
  return [...steps.filter((s) => s.thing !== "mcp" && s.thing !== "ignored"), ...whole("mcp", "MCP server list"), ...whole("ignored", "Ignored problems")];
}

/** What the button does, with the direction in words. */
export function syncWords(plan: Steps): string {
  const [up, down] = [grouped(plan.up), grouped(plan.down)];
  if (up.length && down.length) return `Upload ${up.length} and download ${down.length}`;
  if (up.length) return `Upload ${plural(up.length, "change")}`;
  return down.length ? `Download ${plural(down.length, "change")}` : "Nothing to sync";
}

/** What one step does to the side that gets it. */
export function stepWords({ thing, step, undone }: Pick<SyncStep, "thing" | "step"> & { undone?: boolean }, to: "github" | "mac"): string {
  if (thing === "mcp") return "Only names, and on or off. No server is set up anywhere";
  if (undone) return "You undid the download. Uploading puts your older version back on GitHub, for all your Macs";
  const there = to === "github" ? "GitHub" : "this Mac";
  return { add: `New on ${there}`, change: `Replaces the version on ${there}`, remove: `Deleted from ${there}` }[step];
}

/** "1 file added, 2 changed" */
export function partWords({ thing, step, parts }: Pick<SyncStep, "thing" | "step" | "parts">): string {
  if (step === "remove" || !parts.length) return "";
  const what = { profile: "skill", mcp: "entry", ignored: "problem", skill: "file", instruction: "file" }[thing];
  const several = what === "entry" ? "entries" : `${what}s`;
  if (step === "add") return plural(parts.length, what, several);
  const names: [Move, string][] = [["add", "added"], ["change", "changed"], ["remove", "removed"]];
  const some = names.flatMap(([move, word]) => {
    const count = parts.filter((p) => p.step === move).length;
    return count ? [[count, word] as const] : [];
  });
  return some.map(([count, word], i) => (i ? `${count} ${word}` : `${plural(count, what, several)} ${word}`)).join(", ");
}

/** What follows from the side you keep, when both changed. */
export function keepWords({ keep, deleted }: Pick<Conflict, "keep" | "deleted">): string {
  if (!keep) return "Stays as it is on both sides until you choose";
  const [to, there] = keep === "mac" ? ["Upload", "GitHub"] : ["Download", "this Mac"];
  return deleted === keep ? `${to}: deletes it from ${there}` : deleted ? `${to}: puts it back on ${there}` : `${to}: replaces the version on ${there}`;
}

export type ServerComparison = Listing & {
  here: boolean | null;
  listedHere: boolean;
  duplicateHere: boolean;
  duplicateThere: boolean;
  state: "same" | "different" | "missing" | "absent" | "ambiguous" | "unknown";
};

/** A saved inventory identifies registrations by agent and exact name only.
 * Neither a display alias nor the same name in a different agent proves a match. */
export function serversOf(listings: Listing[], scan: Scan): ServerComparison[] {
  const key = ({ agent, name }: Listing) => agent + ":" + name;
  const local = new Map<string, Listing[]>();
  const names = new Set<string>();
  for (const server of scan.servers) {
    for (const place of server.places) {
      local.set(key(place), [...(local.get(key(place)) ?? []), place]);
      names.add(place.name.toLowerCase());
    }
    names.add(server.name.toLowerCase());
  }
  const saved = new Map<string, Listing[]>();
  for (const entry of listings) saved.set(key(entry), [...(saved.get(key(entry)) ?? []), entry]);
  const rows: ServerComparison[] = [];
  for (const [id, registrations] of saved) {
    const { name, agent } = registrations[0]!;
    const places = local.get(id) ?? [];
    const on = registrations.length === 1 ? registrations[0]!.on : null;
    const here = places.length === 1 ? places[0]!.on : null;
    const state = registrations.length > 1 || places.length > 1 ? "ambiguous"
      : !places.length && scan.problems.length ? "unknown"
        : !scan.agents.some(a => a.id === agent) ? "absent"
          : !places.length ? "missing"
            : on === null || here === null ? "unknown"
              : on === here ? "same" : "different";
    rows.push({ name, agent, on, here, state, listedHere: names.has(name.toLowerCase()),
      duplicateHere: places.length > 1, duplicateThere: registrations.length > 1 });
  }
  return rows.sort((a, b) => Number(a.state === "same") - Number(b.state === "same")
    || order(a.name, b.name) || order(a.agent, b.agent));
}

/** What the last sync that moved something did. Names only. */
export type Moved = { at: number; up: string[]; down: string[] };

const MOVED = "last-sync";
const names = (steps: SyncStep[]) => grouped(steps).map((s) => (s.thing === "mcp" ? "the MCP server list" : s.thing === "ignored" ? "ignored problems" : s.name));

export function saveMoved(plan: Steps, at: number | null): void {
  if (!at || !(plan.up.length + plan.down.length)) return;
  const moved: Moved = { at, up: names(plan.up), down: names(plan.down) };
  storage.setItem(MOVED, JSON.stringify(moved));
}

export function readMoved(text = storage.getItem(MOVED)): Moved | null {
  try {
    const value = JSON.parse(text ?? "null") as Moved | null;
    const strings = (all: unknown) => Array.isArray(all) && all.every((v) => typeof v === "string");
    return value && typeof value.at === "number" && strings(value.up) && strings(value.down) ? value : null;
  } catch {
    return null;
  }
}
