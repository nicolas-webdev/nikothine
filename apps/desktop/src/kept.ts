import { t } from "./i18n";
import { agents, preference } from "./library";
import type { Has, Spread } from "./sync";
import type { AgentId } from "./types";
import { AGENT, list } from "./words";
import { storage } from "./storage";

/** What one agent had when you kept a difference. Names, states and a fingerprint, never content or an address. */
export type Seen = { agent: AgentId; has: Has; version?: string };

/** A difference on one machine that you want to stay. */
export type Kept = { kind: "skill" | "server"; name: string; seen: Seen[]; /** Seconds since 1970. */ at: number };

/** Servers with one name are one choice, also when their setups differ. */
export const keptKey = ({ kind, name }: Pick<Kept, "kind" | "name">) => `${kind}/${kind === "server" ? name.toLowerCase() : name}`;

const STATES: Record<Has, string> = { on: t("on"), off: t("off"), missing: t("missing"), unknown: t("unknown"), apart: t("not needed") };

/** Why a kept difference needs another look. Empty while it is what you kept. An agent that is gone asks for nothing.
 * A choice without versions was made when there were none to compare, or on a helper that sent none. */
export function changesSince(before: Seen[], now: Seen[], { kind, differs }: { kind: Kept["kind"]; differs: boolean }): string[] {
  const old = new Map(before.map((s) => [s.agent, s]));
  const newlyDiffers = differs && before.every((s) => s.version === undefined);
  const edited: string[] = [];
  const changes = now.flatMap(({ agent, has, version }) => {
    const was = old.get(agent);
    if (!was) return [t("{agent} was not compared before", { agent: AGENT[agent] })];
    if (was.has !== has) return [t("{agent} was {before}, now {after}", { agent: AGENT[agent], before: STATES[was.has], after: STATES[has] })];
    if (version !== undefined && was.version !== undefined && version !== was.version) edited.push(AGENT[agent]);
    return [];
  });
  if (newlyDiffers) changes.unshift(kind === "skill" ? t("Its versions now differ") : t("Its setups now differ"));
  // Agents that share a copy change together.
  if (edited.length) {
    const named = { agents: list(edited) };
    if (kind === "skill") changes.push(edited.length === 1 ? t("{agents} has another version of the skill", named) : t("{agents} have another version of the skill", named));
    else changes.push(edited.length === 1 ? t("{agents} has another setup", named) : t("{agents} have another setup", named));
  }
  return changes;
}

/** A short fingerprint. It only has to tell two setups apart, and keeps an address out of the store. */
export function fingerprint(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** Each machine has its own choices, like the assignments of the Library. */
export const keptStore = (host: string) => JSON.stringify(["kept-differences", host]);

/** Drops what it cannot read. A lost choice only brings a difference back. */
export function parseKept(text: string | null): Kept[] {
  try {
    const all: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(all)) return [];
    return all.filter((k): k is Kept =>
      (k?.kind === "skill" || k?.kind === "server") && typeof k.name === "string" && typeof k.at === "number" &&
      Array.isArray(k.seen) && k.seen.length > 0 && k.seen.every((s: Partial<Seen> | null) =>
        !!s && Object.hasOwn(AGENT, String(s.agent)) && Object.hasOwn(STATES, String(s.has)) &&
        (s.version === undefined || typeof s.version === "string")));
  } catch {
    return [];
  }
}

/** Puts `next` in the place of the choice with its key, or takes that one out. */
export function withKept(all: Kept[], key: string, next: Kept | null): Kept[] {
  const others = all.filter((k) => keptKey(k) !== key);
  return next ? [...others, next] : others;
}

/** Agents that the Library leaves out of one skill, on purpose and with a reason. */
export function libraryExclusions(host: string, skill: string): AgentId[] {
  return agents.filter((agent) => preference(host, { item: { kind: "skill", name: skill }, agent })?.mode === "excluded");
}

/** What `agent` lacks, has turned off, or has in another version. */
export function concerns({ states, differs, excluded = [] }: Spread<unknown>, agent: AgentId): boolean {
  if (excluded.includes(agent)) return false;
  const has = states.find(([id]) => id === agent)?.[1];
  return has === "missing" || has === "off" || has === "unknown" || (differs && has === "on");
}

/** Only skill comparisons produce a multi-copy repair. Do not send reasons,
 * server registrations, timestamps, paths or settings to the CLI. */
export type SkillChoice = { seen: Seen[]; excluded: AgentId[] };

export function skillChoices(host: string): Record<string, SkillChoice> {
  const choices = new Map<string, SkillChoice>();
  for (const { kind, name, seen } of parseKept(storage.getItem(keptStore(host)))) {
    if (kind !== "skill" || seen.some(s => s.has === "unknown" ||
      (s.version !== undefined && !/^[a-f0-9]{64}(,[a-f0-9]{64})*$/.test(s.version)))) continue;
    choices.set(name, { seen: seen.map(({ agent, has, version }) => ({ agent, has, version })), excluded: [] });
  }
  // Include exclusions for currently absent skills as well. A new installation
  // can appear before the desktop has scanned again.
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith('["library",')) continue;
    let parts: unknown;
    try { parts = JSON.parse(key); } catch { continue; }
    if (!Array.isArray(parts) || parts[1] !== host || typeof parts[2] !== "string" || !parts[2].startsWith("skill:")) continue;
    const name = parts[2].slice(6);
    const agent = agents.find(id => id === parts[3]);
    if (!agent || preference(host, { item: { kind: "skill", name }, agent })?.mode !== "excluded") continue;
    const choice = choices.get(name) ?? { seen: [], excluded: [] };
    choice.excluded.push(agent);
    choices.set(name, choice);
  }
  return Object.fromEntries(choices);
}
