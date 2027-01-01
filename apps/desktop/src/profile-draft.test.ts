import { expect, test } from "vitest";
import { draftFor, filterProfiles, loadedSkills, matchesCurrent, nameTaken, startProfile } from "./profile-draft";
import { parse } from "./route";
import type { Cell, Entry, Profile, Scan } from "./types";

const entry: Entry = {
  path: "a", call_name: "a", scope: { kind: "user" }, load: { state: "loaded" },
  automatic: true, copy: null, locked: null, findings: [],
};
const on: Cell = { agent: "codex", entries: [entry, entry], colour: "green", switch: { state: "on" } };
const readOnly: Cell = {
  agent: "fx", entries: [{ ...entry, automatic: false }], colour: "amber",
  switch: { state: "none", why: "No switch" },
};
const off: Cell = {
  agent: "codex", entries: [{ ...entry, load: { state: "off", reason: { kind: "disabled", setting: "a" } } }],
  colour: "gray", switch: { state: "off" },
};
const scan: Scan = {
  agents: [], unsupported: [], copies: [], servers: [], problems: [],
  skills: [
    { name: "shared", cells: [on, readOnly] },
    { name: "disabled", cells: [off] },
    { name: "fx-only", cells: [off, readOnly] },
    { name: "missing", cells: [] },
    { name: "codex-only", cells: [on] },
  ],
};
const review: Profile = { id: "review", name: "Code review", about: "Before release", skills: ["missing", "shared"] };

test("save current takes the union of loaded names, including read-only agents, exactly once", () => {
  const profile = startProfile({ kind: "current" }, [], scan, new Date(2027, 0, 1, 0, 1));
  expect(profile).toEqual({
    id: "", name: "Current · 2027-01-01", about: "", skills: ["codex-only", "fx-only", "shared"],
  });
  expect([...loadedSkills(scan, "codex")]).toEqual(["shared", "codex-only"]);
  expect([...loadedSkills(scan, "fx")]).toEqual(["shared", "fx-only"]);
});

test("matches current compares the whole set regardless of order and never marks empty templates", () => {
  const current = loadedSkills(scan);
  expect(matchesCurrent({ ...review, skills: ["fx-only", "codex-only", "shared"] }, current)).toBe(true);
  expect(matchesCurrent({ ...review, skills: ["fx-only", "shared"] }, current)).toBe(false);
  expect(matchesCurrent({ ...review, skills: ["fx-only", "disabled", "shared"] }, current)).toBe(false);
  expect(matchesCurrent({ ...review, skills: [] }, new Set())).toBe(false);
});

test("names ignore surrounding whitespace, letter case and the profile being edited", () => {
  expect(nameTaken([review], " CODE REVIEW ", "")).toBe(true);
  expect(nameTaken([review], " CODE REVIEW ", review.id)).toBe(false);
  const saved = ["current · 2027-01-01", "Current · 2027-01-01 (2)"].map((name) => ({ ...review, name }));
  expect(startProfile({ kind: "current" }, saved, scan, new Date(2027, 0, 1)).name).toBe("Current · 2027-01-01 (3)");
});

test("duplicate keeps the description and missing names, with room for a suffix even at the Unicode limit", () => {
  const source = { ...review, name: "📚".repeat(100) };
  const first = startProfile({ kind: "duplicate", source }, [source], scan);
  const copy = startProfile({ kind: "duplicate", source }, [source, { ...first, id: "first" }], scan);
  expect(copy).toEqual({ ...source, id: "", name: "Copy of " + "📚".repeat(88) + " (2)" });
  expect(source.id).toBe(review.id);
});

test("a profile named New can be opened, edited or duplicated without interfering with creation", () => {
  const source = { ...review, id: "new", name: "New" };
  const draft = (suffix: string) => draftFor(parse("#/profiles/new" + suffix), source);
  expect(draft("")).toBeNull();
  expect(draft("/edit")).toEqual({ kind: "edit", source });
  expect(draft("/duplicate")).toEqual({ kind: "duplicate", source });
  expect(draft("?from=current")).toEqual({ kind: "current" });
  expect(draft("?from=blank")).toEqual({ kind: "new", skills: [] });
  expect(draft("?skills=abc,abc")).toEqual({ kind: "new", skills: ["abc"] });
  expect(draftFor(parse("#/profiles/gone/duplicate"))).toBeNull();
});

test("profile search combines title, description and skill names", () => {
  expect(filterProfiles([review], " missing  REVIEW release ")).toEqual([review]);
  expect(filterProfiles([review], "review writing")).toEqual([]);
  expect(filterProfiles([review], "   ")).toEqual([review]);
});

test("a snapshot for one agent uses its loaded names, a unique label and a validated id", () => {
  const draft = draftFor(parse("#/profiles/new?from=current&agent=codex"));
  expect(draft).toEqual({ kind: "current", agent: "codex" });
  expect(startProfile(draft!, [{ ...review, name: "Codex · 2027-01-01" }], scan, new Date(2027, 0, 1))).toEqual({
    id: "", name: "Codex · 2027-01-01 (2)", about: "", skills: ["codex-only", "shared"],
  });
  expect(draftFor(parse("#/profiles/new?from=current&agent=constructor"))).toBeNull();
});
