import { expect, test } from "vitest";
import { byCopy, copiesOf, warningsOf, worst } from "./audit";
import type { Skill, Warning } from "./types";

const warning = (risk: Warning["risk"]): Warning => ({ rule: "r", risk, file: "SKILL.md", line: 1, message: "m" });
const entry = (copy: string | null) => ({
  call_name: "a", path: `/p/${copy}`, copy, scope: { kind: "user" as const }, automatic: true, load: { state: "loaded" as const }, findings: [], locked: null,
});
const skill: Skill = {
  name: "a",
  cells: [
    { agent: "codex", colour: "green", entries: [entry("/one"), entry(null)], switch: { state: "on" } },
    { agent: "grok", colour: "green", entries: [entry("/one"), entry("/two")], switch: { state: "on" } },
  ],
};

test("a skill has the warnings of each of its copies once", () => {
  expect(copiesOf(skill)).toEqual(["/one", "/two"]);
  const found = byCopy([{ copy: "/two", warnings: [warning("caution")] }, { copy: "/three", warnings: [] }]);
  expect(found.has("/three")).toBe(false);
  expect(warningsOf(skill, found)).toHaveLength(1);
  expect(warningsOf(skill, new Map())).toEqual([]);
});

test("the worst risk decides the sign, and no warning gives none", () => {
  expect(worst([])).toBeNull();
  expect(worst([warning("caution")])).toBe("caution");
  expect(worst([warning("caution"), warning("danger")])).toBe("danger");
});
