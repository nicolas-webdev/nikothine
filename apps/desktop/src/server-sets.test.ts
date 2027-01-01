import { expect, test } from "vitest";
import { attachServerSets, portableSets, setNameProblem, replaceSet, setChanges, chooseSwitches, matchingSwitches, planSwitches, readServerSets, registrationKey, serverSlots } from "./server-sets";
import type { AgentId, Scan, Server, ServerPlace } from "./types";

const place = (name: string, on: boolean | null, agent: AgentId = "codex", editable = true): ServerPlace => ({
  agent, name, on, path: "/local/" + agent, editable, from: { kind: "settings" }, login: null,
});
const server = (places: ServerPlace[], id = "a"): Server => ({
  name: "Alias", target: "https://private.example", identity_hash: id.repeat(64), zapier: false,
  share: null, needs: ["EXAMPLE_KEY"], add: [], remote: true, places,
});
const scan = { servers: [
  server([place("design", true), place("design", false, "grok"), place("design", true, "fx", false)]),
  server([place("docs", false), place("unknown", null)], "b"),
] } as Scan;
const slots = serverSlots(scan);
const current = chooseSwitches([], slots, "current");
const byCode = slots.filter(r => r.agent === "codex");

test("a snapshot keeps separate agent switches, never credentials, paths, shared data or read-only entries", () => {
  expect(current.map(c => [registrationKey(c), c.on])).toEqual([
    ["codex:design", true], ["codex:docs", false], ["grok:design", false],
  ]);
  expect(planSwitches(slots, current).actions).toEqual([]);
  expect(JSON.stringify(current)).not.toMatch(/private|local|EXAMPLE_KEY|path|share/);
});

test("filtered edits leave hidden switches unchanged and skipping does not disable a server", () => {
  const chosen = chooseSwitches(current, byCode, "off");
  expect(planSwitches(slots, chosen).actions).toEqual([
    { name: "design", agent: "codex", path: "/local/codex", expected: "a".repeat(64), enabled: false },
  ]);
  const rest = chooseSwitches(chosen, byCode, "skip");
  expect(rest.map(registrationKey)).toEqual(["grok:design"]);
  expect(planSwitches(slots, rest).actions).toEqual([]);
});

test("a different command under the same name, a removed agent or ambiguous source cannot receive a saved choice", () => {
  const replaced = serverSlots({ servers: [server([place("design", false)], "c")] } as Scan);
  const next = planSwitches(replaced, current);
  expect(next.unavailable).toHaveLength(3);
  expect(next.actions).toEqual([]);
  const duplicates = serverSlots({ servers: [server([place("design", false), place("design", true)])] } as Scan);
  expect(planSwitches(duplicates, current).actions).toEqual([]);
  expect(chooseSwitches([], duplicates, "on")).toEqual([]);
  expect(planSwitches(replaced, chooseSwitches(current, replaced, "on")).actions).toHaveLength(1);
});

test("saved preferences are validated before use and cannot inject a location", () => {
  const raw = (choices: unknown[]) => JSON.stringify([{ name: "Task", choices }]);
  expect(readServerSets(null)).toEqual([]);
  expect(readServerSets("broken")).toBeNull();
  expect(readServerSets(raw([current[0], current[0]]))).toBeNull();
  expect(readServerSets(raw([{ ...current[0], agent: "constructor" }]))).toBeNull();
  expect(readServerSets(raw([{ ...current[0], path: "/outside" }]))).toEqual([{ name: "Task", choices: [current[0]] }]);
});

test("a saved Mac list can only propose changes to existing, editable local registrations", () => {
  const changed = { name: "design", on: false, agent: "codex" as const, identity: "other" };
  expect(matchingSwitches(slots, [changed])).toEqual([]);
  const actions = matchingSwitches(slots, [
    { name: "design", on: true, agent: "fx" }, { name: "design", on: false, agent: "codex" },
    { name: "design", on: null, agent: "grok" }, { name: "unknown", on: true, agent: "codex" },
    { name: "missing", on: true, agent: "codex" }, { name: "docs", on: false, agent: "codex" },
  ]);
  expect(actions).toEqual([{ name: "design", agent: "codex", path: "/local/codex", expected: "a".repeat(64), enabled: false }]);
});

test("portable sets never transfer paths and only match the reviewed target", () => {
  const old = { name: "Work", choices: current };
  const choices = [{ ...current[0]!, identity: "f".repeat(64), path: "/other", target: "https://other.invalid" }];
  const next = portableSets(JSON.stringify([{ name: "work", choices }]))![0]!;
  expect(JSON.stringify(next)).not.toMatch(/path|target|other/);
  expect(planSwitches(slots, next.choices).unavailable).toHaveLength(1);
  expect(planSwitches(slots, next.choices).actions).toEqual([]);
  const keep = { name: "Other", choices: current };
  expect(replaceSet([old, keep], next)).toEqual([keep, next]);
  const changes = setChanges(old, next);
  expect(changes[0]?.changedTarget).toBe(true);
  expect(changes.filter(c => c.after === undefined)).toHaveLength(2);
  expect(portableSets(JSON.stringify([{ ...old, name: "https://example.org" }]))).toBeNull();
  expect(portableSets(JSON.stringify([{ ...old, name: "Current switches" }]))).toBeNull();
  expect(portableSets(JSON.stringify([old, next]))).toBeNull();
});

test("server set attachments preserve profile text and are optional", () => {
  const original = '{\n  "nikothine": 1,\n  "profiles": []\n}\n';
  const sets = [{ name: "Writing", choices: current }];
  const attached = attachServerSets(original, sets);
  expect(attachServerSets(original, [])).toBe(original);
  expect(attached.startsWith(original.slice(0, -3))).toBe(true);
  expect(JSON.parse(attached)).toEqual({ ...JSON.parse(original), server_sets: sets });
  expect(() => attachServerSets(original, [{ name: "/private/path", choices: current }])).toThrow();
});

test("a new set name must be shareable, and older names stay readable", () => {
  for (const name of ["Work", "Design review", "a:b", "a/b", "a\\b", "a=b", "why?", "me@x", "tab\there"]) {
    const text = JSON.stringify([{ name, choices: current }]);
    expect(setNameProblem(name) === null, name).toBe(portableSets(text) !== null);
    expect(readServerSets(text)).toHaveLength(1);
  }
  expect(setNameProblem("x".repeat(101))).toMatch(/100/);
});

test("a server that an agent never had is not called removed", () => {
  const { unavailable } = planSwitches([], [{ agent: "codex", name: "x", identity: "a".repeat(64), on: true }]);
  expect(unavailable[0]!.reason).toBe("Not set up in this agent");
});
