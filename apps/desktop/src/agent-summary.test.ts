import { expect, test } from "vitest";
import { serversOf, serversToAdd, skillStates, skillsToAdd } from "./agent-summary";
import type { AgentId, Cell, Colour, Scan, Server } from "./types";

const cell = (agent: AgentId, colour: Colour, loaded = colour !== "gray"): Cell =>
  ({ agent, colour, entries: [{ load: loaded ? { state: "loaded" } : { state: "off", reason: { kind: "hidden_folder" } } }] }) as unknown as Cell;
const empty = (agent: AgentId): Cell => ({ agent, colour: "gray", entries: [], switch: { state: "none", why: "" } });

const server = (name: string, agents: [AgentId, boolean | null][], share: string | null = "{}"): Server => ({
  name, target: "", remote: true, needs: [], add: [], share, zapier: false, identity_hash: "test",
  places: agents.map(([agent, on]) => ({ agent, name, path: "", from: { kind: "settings" }, on, editable: true, login: null })),
});

const scan = {
  skills: [
    { name: "a", cells: [cell("codex", "green"), cell("grok", "green")] },
    { name: "b", cells: [cell("codex", "amber"), empty("grok")] },
    { name: "c", cells: [cell("codex", "gray")] },
    { name: "d", cells: [cell("fx", "green"), cell("claude_code", "green")] },
  ],
  servers: [server("linear", [["codex", true]]), server("brave", [["grok", false]], null), server("figma", [["grok", null], ["grok", false]])],
} as unknown as Scan;

test("an agent's skills are counted by state", () => {
  expect(skillStates(scan, "codex")).toEqual({ green: 1, amber: 1, red: 0, gray: 1 });
  expect(skillStates(scan, "grok")).toEqual({ green: 1, amber: 0, red: 0, gray: 0 });
});

test("the skills and servers it could get from the other agents", () => {
  expect(skillsToAdd(scan, "grok")).toEqual(["d", "b"]);
  expect(serversToAdd(scan, "codex").map((s) => s.name)).toEqual(["figma"]);
  expect(serversOf(scan, "grok").map(({ server, on }) => [server.name, on])).toEqual([["brave", false], ["figma", null]]);
});

test("trashed and broken skills are not offered to another agent", () => {
  const at = (path: string, load: object = { state: "loaded" }, copy: string | null = path) =>
    ({ agent: "grok", colour: "green", entries: [{ path, copy, load }] }) as unknown as Cell;
  const left = { skills: [
    { name: "old", cells: [at("/me/.claude/skills/.trash/1/old"), empty("codex")] },
    { name: "gone", cells: [at("/me/.claude/skills/gone", { state: "off", reason: { kind: "broken_link", target: "/x" } }, null), empty("codex")] },
    { name: "good", cells: [at("/me/.claude/skills/good"), empty("codex")] },
  ] } as unknown as Scan;
  expect(skillsToAdd(left, "codex")).toEqual(["good"]);
});
