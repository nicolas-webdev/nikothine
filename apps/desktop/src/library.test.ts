import { expect, test } from "vitest";
import { agents, assignments, baselineFor, destinationPath, preference, drift, holding, itemKey, overview, overviewText, savePreference, standing } from "./library";

test("never treats disconnected, protected or locally edited copies as updates", () => {
  expect(drift("new", "old", undefined)).toBe("Unknown");
  expect(drift("new", "old", { state: "blocked", reason: "installer" })).toBe("Protected or unavailable");
  expect(drift("new", "old", { state: "present", digest: "mine" })).toBe("Local edits");
  expect(drift("new", null, { state: "present", digest: "mine" })).toBe("Local edits");
  expect(drift("new", "old", { state: "present", digest: "old" })).toBe("Update available");
  expect(drift("new", "old", { state: "present", digest: "new" })).toBe("Current");
  expect(itemKey({ kind: "skill", name: "instructions" })).not.toBe(itemKey({ kind: "instructions" }));
});

test("an install follows a master copy that you already had only when it is the same version", () => {
  const entry = { item: { kind: "skill" as const, name: "seo" }, digest: "new", upstream: null };
  const copies = [{ state: "present" as const, digest: "new" }, { state: "present" as const, digest: "other" }, { state: "missing" as const }];
  expect(holding(entry, ["codex", "grok", "fx"], copies)).toEqual(["codex"]);
});

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  window: { dispatchEvent: () => true },
});

test("the list says how many assigned agents are behind, and only what it knows", async () => {
  const { agents, overview, overviewText, savePreference } = await import("./library");
  const edition = { item: { kind: "skill" as const, name: "seo" }, digest: "new", upstream: null };
  const host = "This Mac";
  expect(overviewText(overview(host, edition, []))).toEqual({ text: "No agent assigned", tone: "neutral" });
  savePreference(host, { item: edition.item, agent: "codex" }, { mode: "assigned", baseline: "old" });
  savePreference(host, { item: edition.item, agent: "grok" }, { mode: "assigned", baseline: "new" });
  const copies = agents.map((a) => (a === "codex" ? { state: "present" as const, digest: "old" } : a === "grok" ? { state: "present" as const, digest: "new" } : undefined));
  const view = overview(host, edition, copies);
  expect(view).toMatchObject({ assigned: ["codex", "grok"], behind: ["codex"], current: ["grok"] });
  expect(overviewText(view).text).toBe("1 to install or update");
  expect(overviewText(overview(host, edition, [])).text).toBe("2 agents assigned");
});

test("standing never offers to write over local edits, and updates say what changed", async () => {
  const { standing, updatesText } = await import("./library");
  const assigned = { mode: "assigned" as const, baseline: "old" };
  expect(standing(assigned, { state: "present", digest: "mine" }, "Local edits").write).toBeUndefined();
  expect(standing(assigned, { state: "present", digest: "old" }, "Update available").write).toBe("update");
  expect(standing(assigned, { state: "missing" }, "Missing").write).toBe("install");
  expect(standing(null, { state: "present", digest: "x" }, "Local edits").label).toBe("Not assigned");
  const item = { kind: "skill" as const, name: "a" };
  expect(updatesText([])).toBe("No master copy comes from GitHub.");
  expect(updatesText([{ item, changed: true, error: null }, { item, changed: false, error: "offline" }])).toBe("1 of 2 sources changed on GitHub. 1 could not be checked.");
});

test("an installer-controlled copy is unavailable, even when it was assigned earlier", () => {
  const entry = { item: { kind: "instructions" as const }, digest: "revision", upstream: null };
  const assigned = { mode: "assigned" as const, baseline: "old" };
  const copy = { state: "blocked" as const, reason: "managed by an installer" };
  const status = standing(assigned, copy, drift(entry.digest, assigned.baseline, copy));
  expect(status.label).toBe("Installer-managed");
  expect(status.write).toBeUndefined();
  const host = "installer";
  savePreference(host, { item: entry.item, agent: "claude_code" }, assigned);
  expect(overviewText(overview(host, entry, agents.map(() => copy))).text).toBe("Assigned copy unavailable");
  expect(standing(null, { ...copy, reason: "Agent not detected" }, "Protected or unavailable").label).toBe("Not detected");
  expect(standing(null, { ...copy, reason: "a link" }, "Protected or unavailable").detail).toBe("a link");
});

test("excluded agents retain a dated reason and never appear as assigned on that machine", () => {
  const entry = { item: { kind: "instructions" as const }, digest: "revision", upstream: null };
  const place = { item: entry.item, agent: "codex" as const };
  const assigned = { mode: "assigned" as const, baseline: null };
  const exception = { mode: "excluded" as const, date: "1 Jan 2027", reason: "Different rules" };
  savePreference("a", place, assigned);
  savePreference("b", place, assigned);
  savePreference("a", place, exception);
  expect(assignments("a", [entry])).toEqual([]);
  expect(assignments("b", [entry])).toEqual([{ place, baseline: null, digest: "revision" }]);
  expect(standing(exception, { state: "missing" }, "Missing").detail).toBe("1 Jan 2027 · Different rules");
  savePreference("a", place, null);
  expect(assignments("a", [entry])).toEqual([]);
});

test("the hints distinguish agent-specific instruction files and skill folders", () => {
  const item = { kind: "instructions" as const };
  expect(destinationPath({ item, agent: "claude_code" })).toBe("~/.claude/CLAUDE.md");
  expect(destinationPath({ item, agent: "codex" })).toBe("~/.codex/AGENTS.md");
  expect(destinationPath({ item: { kind: "skill", name: "notes" }, agent: "antigravity" })).toBe("~/.gemini/config/skills/notes/");
});

test("an undone update is an update again, and unassigning forgets earlier versions", () => {
  const entry = { item: { kind: "skill" as const, name: "undo" }, digest: "v3", upstream: null };
  const place = { item: entry.item, agent: "codex" as const };
  for (const baseline of ["v1", "v2", "v3", "v3"]) savePreference("undo", place, { mode: "assigned", baseline });
  expect(preference("undo", place)).toEqual({ mode: "assigned", baseline: "v3", earlier: ["v2", "v1"] });
  const [target] = assignments("undo", [entry]);
  const state = (digest: string) => drift("v3", baselineFor(target!, { state: "present", digest }), { state: "present", digest });
  expect([state("v1"), state("v2"), state("v3"), state("mine")]).toEqual(["Update available", "Update available", "Current", "Local edits"]);
  expect(overview("undo", entry, agents.map(() => ({ state: "present" as const, digest: "v2" }))).behind).toEqual(["codex"]);
  savePreference("undo", place, null);
  savePreference("undo", place, { mode: "assigned", baseline: "v3" });
  expect(preference("undo", place)).toEqual({ mode: "assigned", baseline: "v3" });
});
