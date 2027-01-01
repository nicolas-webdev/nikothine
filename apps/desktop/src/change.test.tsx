import { expect, test, vi } from "vitest";
import { oneAtATime, receivers } from "./change";
import type { Skill } from "./types";

vi.mock("./api", () => ({ desktop: false, useMachine: () => ({ destination: null, api: {} }) }));

const skill = (entry: object) => ({ name: "a", cells: [
  { agent: "grok", colour: "green", switch: { state: "on" }, entries: [{ scope: { kind: "user" }, load: { state: "loaded" }, ...entry }] },
  { agent: "codex", colour: "gray", switch: { state: "none", why: "" }, entries: [] },
] }) as unknown as Skill;

test("only a usable copy can be given to another agent", () => {
  expect(receivers(skill({ path: "/s/a", copy: "/s/a" }))).toEqual(["codex"]);
  expect(receivers(skill({ path: "/s/.trash/1/a", copy: "/s/.trash/1/a" }))).toEqual([]);
  expect(receivers(skill({ path: "/s/a", copy: null, load: { state: "off", reason: { kind: "broken_link", target: "/x" } } }))).toEqual([]);
});

test("the reason for one agent at a time reads as a sentence", () => {
  expect(oneAtATime("resolve missing or multiple copies on this machine first"))
    .toBe("It can go to one agent at a time. Resolve missing or multiple copies on this machine first.");
  expect(oneAtATime("error: managed skill.")).toBe("It can go to one agent at a time. Managed skill.");
  expect(oneAtATime(null)).toBe("Only skills that you added yourself can go to several agents at once.");
});
