import type { AgentId, Edition, Item, Placement, Presence, SourceState } from "./types";
import type { MarkState } from "./ui";
import { AGENT } from "./words";
import { storage } from "./storage";

export const itemKey = (item: Item) => item.kind === "instructions" ? "instructions" : `skill:${item.name}`;
export const itemName = (item: Item) => item.kind === "instructions" ? "Shared instructions" : item.name;
export const agents = Object.keys(AGENT).filter((id): id is AgentId => Object.hasOwn(AGENT, id));

/** The per-agent destinations from cloud::library::target and agents::own_folder.
 * These are hints only. The preview gives the resolved path used for a write. */
const destinations: Record<AgentId, [string, string]> = {
  claude_code: [".claude/CLAUDE.md", ".claude/skills"],
  codex: [".codex/AGENTS.md", ".codex/skills"],
  grok: [".grok/AGENTS.md", ".grok/skills"],
  open_code: [".config/opencode/AGENTS.md", ".config/opencode/skills"],
  antigravity: [".gemini/AGENTS.md", ".gemini/config/skills"],
  fx: [".fx/AGENTS.md", ".fx/skills"],
};

export function destinationPath({ item, agent }: Placement) {
  const [instructions, skills] = destinations[agent];
  return item.kind === "instructions" ? `~/${instructions}` : `~/${skills}/${item.name}/`;
}

/** `earlier` holds the baselines before this one, newest first. Undo can bring such a copy back. */
type Baselines = { baseline: string | null; earlier?: string[] };

export type Preference =
  | ({ mode: "assigned" } & Baselines)
  | { mode: "excluded"; reason: string; date: string };

const key = (host: string, place: Placement) => JSON.stringify(["library", host, itemKey(place.item), place.agent]);

export function preference(host: string, place: Placement): Preference | null {
  const raw = storage.getItem(key(host, place));
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object" || !("mode" in v)) return null;
    if (v.mode === "assigned" && "baseline" in v && (v.baseline === null || typeof v.baseline === "string")) {
      const earlier = "earlier" in v && Array.isArray(v.earlier) ? v.earlier.filter((e): e is string => typeof e === "string") : [];
      return { mode: "assigned", baseline: v.baseline, ...(earlier.length ? { earlier } : {}) };
    }
    if (v.mode === "excluded" && "reason" in v && typeof v.reason === "string" && "date" in v && typeof v.date === "string") {
      return { mode: "excluded", reason: v.reason, date: v.date };
    }
  } catch { return null; }
  return null;
}

const REMEMBERED = 20;

/** Every new baseline passes here, so the one it replaces is remembered for as long as the assignment lasts. */
export function savePreference(host: string, place: Placement, value: Preference | null) {
  if (value?.mode === "assigned") {
    const before = preference(host, place);
    const known = before?.mode === "assigned" ? [before.baseline, ...(before.earlier ?? [])] : [];
    const earlier = [...new Set(known)].filter((e): e is string => e !== null && e !== value.baseline).slice(0, REMEMBERED);
    storage.setItem(key(host, place), JSON.stringify({ mode: "assigned", baseline: value.baseline, ...(earlier.length ? { earlier } : {}) }));
  } else if (value) storage.setItem(key(host, place), JSON.stringify(value));
  else storage.removeItem(key(host, place));
  window.dispatchEvent(new Event("library-changed"));
}

/** Agents whose new copy is the master copy. Another version would look like an update to go back to. */
export const holding = (entry: Edition, chosen: AgentId[], copies: Presence[]) => chosen.filter((_, i) => {
  const copy = copies[i];
  return copy?.state === "present" && copy.digest === entry.digest;
});

export function assignments(host: string, entries: Edition[]) {
  return entries.flatMap(({ item, digest }) => agents.flatMap(agent => {
    const place = { item, agent };
    const pref = preference(host, place);
    if (pref?.mode !== "assigned") return [];
    const { mode: _, ...baselines } = pref;
    return [{ place, digest, ...baselines }];
  }));
}

/** The baseline to judge this copy by: an earlier one when the copy is back at that version. */
export function baselineFor({ baseline, earlier }: Baselines, actual: Presence | undefined): string | null {
  return actual?.state === "present" && earlier?.includes(actual.digest) ? actual.digest : baseline;
}

export function drift(edition: string, baseline: string | null, actual: Presence | undefined) {
  if (!actual) return "Unknown";
  switch (actual.state) {
    case "blocked": return "Protected or unavailable";
    case "missing": return "Missing";
    case "present":
      if (actual.digest === edition) return "Current";
      return actual.digest === baseline ? "Update available" : "Local edits";
  }
}

export type Tone = "neutral" | "loaded" | "limited" | "blocked";

/** Where one agent stands with one master copy, in words. `write` is what a preview would do. */
export type Standing = { label: string; tone: Tone; mark: MarkState; detail?: string; write?: "install" | "update" };

export function undetected(copy?: Presence) {
  return copy?.state === "blocked" && copy.reason === "Agent not detected";
}

export function installerManaged(copy?: Presence) {
  return copy?.state === "blocked" && /installer/i.test(copy.reason);
}

export function standing(pref: Preference | null, copy: Presence | undefined, state: ReturnType<typeof drift>): Standing {
  if (pref?.mode === "excluded") return { label: "Excluded", tone: "neutral", mark: "gray", detail: `${pref.date} · ${pref.reason}` };
  if (copy?.state === "blocked") {
    if (installerManaged(copy)) return { label: "Installer-managed", tone: "neutral", mark: "gray" };
    if (undetected(copy)) return { label: "Not detected", tone: "neutral", mark: "none" };
    return { label: "Read-only", tone: "limited", mark: "amber", detail: copy.reason };
  }
  if (pref?.mode !== "assigned") {
    const detail = copy?.state !== "present" ? undefined
      : state === "Current" ? "Already matches the Library" : "Different local copy. Library will leave it in place.";
    return { label: "Not assigned", tone: "neutral", mark: "none", detail };
  }
  switch (state) {
    case "Current": return { label: "Up to date", tone: "loaded", mark: "green" };
    case "Missing": return { label: "Ready to install", tone: "limited", mark: "amber", write: "install" };
    case "Update available": return { label: "Update available", tone: "limited", mark: "amber", write: "update" };
    case "Local edits": return {
      label: "Local edits", tone: "limited", mark: "amber",
      detail: "Library protects local edits. Keep this version or import it on its own machine.",
    };
    case "Unknown": return { label: "Not checked", tone: "neutral", mark: "none" };
    default: return { label: state, tone: "blocked", mark: "red" };
  }
}

/** What one master copy looks like across the agents of one machine. */
export type Overview = { assigned: AgentId[]; current: AgentId[]; behind: AgentId[]; edited: AgentId[]; blocked: AgentId[]; unknown: boolean };

/** `copies` follows the order of `agents`, and is empty when this machine was not read. */
export function overview(host: string, edition: Edition, copies: (Presence | undefined)[]): Overview {
  const out: Overview = { assigned: [], current: [], behind: [], edited: [], blocked: [], unknown: copies.length === 0 };
  agents.forEach((agent, i) => {
    const pref = preference(host, { item: edition.item, agent });
    if (pref?.mode !== "assigned") return;
    out.assigned.push(agent);
    const state = drift(edition.digest, baselineFor(pref, copies[i]), copies[i]);
    if (state === "Current") out.current.push(agent);
    else if (state === "Missing" || state === "Update available") out.behind.push(agent);
    else if (state === "Local edits") out.edited.push(agent);
    else if (state === "Protected or unavailable") out.blocked.push(agent);
    else out.unknown = true;
  });
  return out;
}

/** One line for the list of sources. */
export function overviewText({ assigned, current, behind, edited, blocked, unknown }: Overview): { text: string; tone: Tone } {
  if (assigned.length === 0) return { text: "No agent assigned", tone: "neutral" };
  if (unknown) return { text: `${assigned.length} ${assigned.length === 1 ? "agent" : "agents"} assigned`, tone: "neutral" };
  if (behind.length > 0) return { text: `${behind.length} to install or update`, tone: "limited" };
  if (edited.length > 0) return { text: `${edited.length} with local edits`, tone: "limited" };
  if (blocked.length > 0) return { text: assigned.length === 1 ? "Assigned copy unavailable" : `${blocked.length} of ${assigned.length} unavailable`, tone: "neutral" };
  if (current.length === assigned.length) return { text: "Up to date", tone: "loaded" };
  return { text: `${current.length} of ${assigned.length} up to date`, tone: "neutral" };
}

/** What a check of GitHub found, in one sentence. */
export function updatesText(states: SourceState[]): string {
  const changed = states.filter((s) => s.changed).length;
  const failed = states.filter((s) => s.error).length;
  if (states.length === 0) return "No master copy comes from GitHub.";
  const parts = [
    changed === 0 ? "No source changed on GitHub" : `${changed} of ${states.length} ${states.length === 1 ? "source" : "sources"} changed on GitHub`,
    failed > 0 ? `${failed} could not be checked` : null,
  ].filter(Boolean);
  return `${parts.join(". ")}.`;
}
