import { readOnly } from "./mcp-list";
import { address } from "./machines";
import type { Destination, Listing, Scan, ServerAction } from "./types";
import { AGENT, order } from "./words";
import { t } from "./i18n";

export const setStorageKey = (home: string, destination: Destination | null) =>
  JSON.stringify(["server-sets-v1", destination && address(destination), home]);

type Registration = Pick<Listing, "agent" | "name">;
export const registrationKey = ({ agent, name }: Registration) => agent + ":" + name;

/** All that is retained for a switch. No config, paths, commands or addresses. */
export type Choice = Registration & { identity: string; on: boolean };
export type ServerSet = { name: string; choices: Choice[] };
export type Slot = Listing & { identity: string; path: string; target: string; reason: string | null };
export type Setting = "on" | "off" | "skip";

export function serverSlots(scan: Scan): Slot[] {
  const slots = new Map<string, Slot>();
  for (const server of scan.servers) {
    for (const place of server.places) {
      const key = registrationKey(place);
      const { agent, name, on, path } = place;
      const existing = slots.get(key);
      if (existing) {
        existing.reason = t("Multiple entries. Check the sources in MCP servers.");
        existing.on = null;
        existing.target = "";
        continue;
      }
      const reason = !place.editable || on === null ? readOnly(place)
        : !server.identity_hash ? t("Update nikothine on this machine to use server sets.") : null;
      slots.set(key, { agent, name, on, path, reason, identity: server.identity_hash, target: server.target });
    }
  }
  return [...slots.values()].sort((a, b) => order(AGENT[a.agent], AGENT[b.agent]) || order(a.name, b.name));
}

/** Only the visible rows chosen by the user change. Unavailable saved entries survive edits. */
export function chooseSwitches(before: Choice[], rows: Slot[], setting: Setting | "current"): Choice[] {
  const choices = new Map(before.map(c => [registrationKey(c), c]));
  for (const row of rows) {
    if (row.reason || row.on === null) continue;
    const { name, agent, identity } = row;
    if (setting === "skip") choices.delete(registrationKey(row));
    else choices.set(registrationKey(row), { agent, name, identity, on: setting === "current" ? row.on : setting === "on" });
  }
  return [...choices.values()];
}

export function planSwitches(slots: Slot[], choices: Choice[]) {
  const rows = new Map(slots.map(r => [registrationKey(r), r]));
  const actions: ServerAction[] = [];
  const unavailable: (Choice & { reason: string })[] = [];
  const selected = new Map<string, Setting>();
  for (const choice of choices) {
    const key = registrationKey(choice);
    const slot = rows.get(key);
    const reason = !slot ? t("Not set up in this agent") : slot.reason ??
      (slot.identity !== choice.identity ? t("The server changed. Choose it again to use the new setup.") : null);
    if (!slot || reason) {
      unavailable.push({ ...choice, reason: reason ?? t("Not set up in this agent") });
      continue;
    }
    selected.set(key, choice.on ? "on" : "off");
    if (slot.on !== choice.on) {
      actions.push({ name: slot.name, agent: slot.agent, path: slot.path, expected: slot.identity, enabled: choice.on });
    }
  }
  return { selected, actions, unavailable };
}

/** A saved GitHub list is a hint. It can never supply a path or a service to install. */
export function matchingSwitches(slots: Slot[], differences: (Listing & { identity?: string })[]): ServerAction[] {
  const saved = new Map(differences.map(d => [registrationKey(d), d]));
  return slots.flatMap(slot => {
    const entry = saved.get(registrationKey(slot));
    if (entry?.identity !== undefined && entry.identity !== slot.identity) return [];
    const enabled = entry?.on;
    return slot.reason || slot.on === null || typeof enabled !== "boolean" || enabled === slot.on ? []
      : [{ name: slot.name, agent: slot.agent, path: slot.path, expected: slot.identity, enabled }];
  });
}

function isChoice(item: Partial<Choice> | null): item is Choice {
  return !!item && typeof item.agent === "string" && Object.hasOwn(AGENT, item.agent)
    && typeof item.name === "string" && !!item.name && typeof item.on === "boolean"
    && typeof item.identity === "string" && /^[a-f0-9]{64}$/.test(item.identity);
}

export function readServerSets(raw: string | null): ServerSet[] | null {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const result: ServerSet[] = [];
    for (const item of parsed) {
      if (!item || typeof item.name !== "string" || !item.name.trim() || item.name.length > 100 ||
          result.some(s => s.name.toLowerCase() === item.name.toLowerCase()) ||
          !Array.isArray(item.choices) || !item.choices.length || !item.choices.every(isChoice)) return null;
      const choices: Choice[] = item.choices.map(({ agent, name, identity, on }: Choice) => ({ agent, name, identity, on }));
      if (new Set(choices.map(registrationKey)).size !== choices.length) return null;
      result.push({ name: item.name, choices });
    }
    return result.sort((a, b) => order(a.name, b.name));
  } catch {
    return null;
  }
}

const UNSAFE = /[\\/:=?@]/;
const label = (name: string) => name.trim() === name && name.length <= 100 &&
  !UNSAFE.test(name) && !Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** Why a new set cannot have this name. Sets saved before this check stay readable. */
export function setNameProblem(name: string): string | null {
  if (label(name)) return null;
  return name.length > 100 ? t("Use at most 100 characters.") : t("Leave out \\ / : = ? @ and control characters, so that the set can be shared.");
}

// Parse a narrow, portable representation. Imported metadata cannot supply
// commands, paths or settings. planSwitches binds every action to a fresh scan.
export function portableSets(text: string): ServerSet[] | null {
  if (text.length > 1_000_000 || new TextEncoder().encode(text).length > 1_000_000) return null;
  const sets = readServerSets(text);
  return sets?.length && sets.every(s => label(s.name) && s.name.toLowerCase() !== "current switches" &&
    s.choices.every(c => label(c.name))) ? sets : null;
}

export function replaceSet(sets: ServerSet[], incoming: ServerSet): ServerSet[] {
  return [...sets.filter(s => s.name.toLowerCase() !== incoming.name.toLowerCase()), incoming];
}

export function setChanges(previous: ServerSet | undefined, next: ServerSet) {
  const before = new Map(previous?.choices.map(c => [registrationKey(c), c]));
  const after = new Map(next.choices.map(c => [registrationKey(c), c]));
  return [...new Set([...before.keys(), ...after.keys()])].map(key => {
    const old = before.get(key);
    const current = after.get(key);
    return {
      key, choice: (current ?? old)!, before: old?.on, after: current?.on,
      changedTarget: !!old && !!current && old.identity !== current.identity,
    };
  });
}

// Keep the original setup byte-for-byte except the final brace. The native
// file picker verifies this exact suffix against the new export at save time.
export function attachServerSets(base: string, sets: ServerSet[]) {
  if (!sets.length) return base;
  const safe = portableSets(JSON.stringify(sets));
  if (!base.endsWith("\n}\n") || !safe) throw new Error(t("Use simple names for the server sets and keep their combined size below 1 MB."));
  return base.slice(0, -3) + ',\n  "server_sets": ' + JSON.stringify(safe) + "\n}\n";
}
