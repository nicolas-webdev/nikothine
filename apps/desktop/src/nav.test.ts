import { expect, test } from "vitest";
import { SECTIONS, afterUndo, entry, keysOf, locate, place, showsLastChange } from "./nav";
import { parse } from "./route";

const at = (hash: string) => {
  const found = locate(parse(hash).path);
  return found && `${found.section.title} > ${found.tab.label}`;
};

test("five sections with one key each", () => {
  expect(SECTIONS.map((s) => [s.title, keysOf(s)])).toEqual([
    ["Home", "⌘1"], ["Agents", "⌘2"], ["Profiles", "⌘3"], ["Sync", "⌘4"], ["Activity", "⌘5"],
  ]);
});

test.each([
  ["#/", "Home > Home"],
  ["#/agents/codex", "Agents > Overview"],
  ["#/skills/notes", "Agents > Skills"],
  ["#/mcp/codex", "Agents > MCP servers"],
  ["#/gateway", "Agents > Shared connectors"],
  ["#/instructions", "Agents > Instructions"],
  ["#/discover/servers", "Agents > Discover"],
  ["#/profiles/new", "Profiles > Skill profiles"],
  ["#/mcp/sets", "Profiles > Server sets"],
  ["#/setup", "Profiles > Snapshots"],
  ["#/project", "Profiles > Snapshots"],
  ["#/sync", "Sync > Between agents"],
  ["#/sync/github", "Sync > GitHub"],
  ["#/sync/machines", "Sync > Machines"],
  ["#/compare", "Sync > Compare"],
  ["#/library", "Sync > Library"],
  ["#/machines", "Sync > Manage machines"],
  ["#/repair/some-id", "Activity > Problems"],
  ["#/activity", "Activity > History"],
  ["#/monitoring", "Activity > Monitoring"],
  ["#/settings/updates", null],
  ["#/machine", null],
])("%s belongs to %s", (hash, where) => {
  expect(at(hash)).toBe(where);
});

test("Activity opens on problems only while there are any", () => {
  const activity = SECTIONS[4]!;
  expect(entry(activity, 0)).toBe("#/activity");
  expect(entry(activity, 1)).toBe("#/repair");
  expect(entry(SECTIONS[3]!, 1)).toBe("#/sync");
});

test("which screens need an agent", () => {
  const of = (hash: string) => place(parse(hash));
  for (const hash of ["#/project", "#/settings", "#/settings/updates", "#/agents"]) expect(of(hash).needsAgents).toBe(false);
  for (const hash of ["#/agents/codex", "#/skills", "#/repair"]) expect(of(hash).needsAgents).toBe(true);
  expect(of("#/nowhere")).toMatchObject({ screen: "", title: "Home", needsAgents: false });
  expect(of("#/machine/tokens").title).toBe("Machine");
  expect(of("#/project").title).toBe("Project setup");
  expect(of("#/mcp/sets").title).toBe("Server sets");
});

test("the last change shows everywhere except where a screen reports it", () => {
  const done = { last: {}, error: null };
  const failed = { last: null, error: "no" };
  for (const screen of ["", "agents", "instructions", "setup", "activity", "machines", "monitoring", "project", "repair"]) {
    expect(showsLastChange(screen, done, true)).toBe(true);
  }
  expect(showsLastChange("agents", failed, true)).toBe(true);
  expect(showsLastChange("repair", failed, true)).toBe(false);
  expect(showsLastChange("project", failed, true)).toBe(false);
  expect(showsLastChange("repair", failed, false)).toBe(true);
  expect(showsLastChange("", { last: null, error: null }, true)).toBe(false);
});

test("undo returns to the problem, or to History when there is none", () => {
  const receipt = ["repair", "r1"];
  expect(afterUndo(receipt, "broken-links", false, true)).toBe("#/repair/broken-links");
  expect(afterUndo(receipt, "cloud", false, false)).toBe("#/activity");
  expect(afterUndo(receipt, "install", true, false)).toBe("#/activity");
  expect(afterUndo(["skills"], "install", true, false)).toBeNull();
  expect(afterUndo(["profiles"], "profile", false, false)).toBeNull();
});
