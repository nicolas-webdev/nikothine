import type { Profile } from "./types";
import { order } from "./words";

export type Selection = "all" | "chosen" | "unchosen";
export type Availability = "any" | "loaded" | "off" | "missing";

/** A group can bring skills from another machine. Keep them visible even after a rescan. */
export function editorSkills(initial: string[], sources: Map<string, string[]>, chosen: Set<string>) {
  const first = new Set(initial);
  const others = new Set([...sources.keys(), ...chosen]);
  return [...initial, ...[...others].filter((n) => !first.has(n)).sort(order)];
}

export function filterEditorSkills(
  names: string[], sources: Map<string, string[]>, loaded: Set<string>, chosen: Set<string>,
  selection: Selection, availability: Availability, text: string,
) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return names.filter((name) => {
    if (selection !== "all" && chosen.has(name) !== (selection === "chosen")) return false;
    const status = !sources.has(name) ? "missing" : loaded.has(name) ? "loaded" : "off";
    if (availability !== "any" && availability !== status) return false;
    const all = [name, ...(sources.get(name) ?? [])].join(" ").toLowerCase();
    return words.every((word) => all.includes(word));
  });
}

export function profileChanges(original: Profile, name: string, about: string, chosen: Set<string>) {
  const before = new Set(original.skills);
  const added = [...chosen].filter((s) => !before.has(s)).sort(order);
  const removed = original.skills.filter((s) => !chosen.has(s)).sort(order);
  const dirty = !!(added.length || removed.length || original.name !== name.trim() || original.about !== about.trim());
  return { added, removed, dirty };
}

export function profileConflict(original: Profile, latest: Profile[]) {
  if (!original.id) return null;
  const saved = latest.find((p) => p.id === original.id);
  if (!saved) return "deleted";
  return profileChanges(original, saved.name, saved.about, new Set(saved.skills)).dirty ? "changed" : null;
}
