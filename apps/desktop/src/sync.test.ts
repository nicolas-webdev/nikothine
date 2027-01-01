import { expect, test } from "vitest";
import { agentComparison, githubStatus, grouped, isEven, keepWords, partWords, readMoved, serverSpread, serversOf, skillSpread, stepWords, syncWords } from "./sync";
import type { Scan, SyncStep } from "./types";

const entry = (kind: string, state = "loaded") => ({ path: "/x", copy: null, scope: { kind }, load: { state }, findings: [] });
const cell = (agent: string, ...entries: unknown[]) => ({ agent, colour: entries.length ? "green" : "gray", entries, switch: { state: "none", why: "" } });
const scan = {
  agents: [{ id: "codex" }, { id: "fx" }],
  copies: [], problems: [],
  skills: [
    { name: "even", cells: [cell("codex", entry("user")), cell("fx", entry("user"))] },
    { name: "gap", cells: [cell("codex", entry("user")), cell("fx")] },
    { name: "off", cells: [cell("codex", entry("user")), cell("fx", entry("user", "off"))] },
    { name: "plugin", cells: [cell("codex", entry("plugin")), cell("fx")] },
    { name: "two", cells: [cell("codex", entry("user")), cell("fx", entry("user"))] },
  ],
  servers: [
    { name: "docs", places: [{ agent: "codex", name: "docs", on: true }] },
    { name: "Linear", places: [{ agent: "codex", name: "linear", on: true }, { agent: "fx", name: "linear", on: false }] },
  ],
} as unknown as Scan;

test("agents that differ come first, and a skill that is off is not missing", () => {
  const rows = skillSpread(scan, ["two"]);
  expect(rows.map((r) => [r.name, r.missing, isEven(r)])).toEqual([
    ["two", [], false], ["gap", ["fx"], false], ["off", [], false], ["even", [], true],
  ]);
  expect(rows[2]!.states).toEqual([["codex", "on"], ["fx", "off"]]);
  expect(serverSpread(scan).map((r) => [r.name, r.missing])).toEqual([["docs", ["fx"]], ["Linear", []]]);
});

const step = (thing: string, step: string, parts: [string, string][] = []) =>
  ({ key: "k", name: "n", thing, step, parts: parts.map(([name, step]) => ({ name, step })) }) as SyncStep;

test("every step and button names its direction", () => {
  const one = step("skill", "change");
  expect(syncWords({ up: [one], down: [] })).toBe("Upload 1 change");
  expect(syncWords({ up: [], down: [one, one] })).toBe("Download 2 changes");
  expect(syncWords({ up: [one], down: [one, one] })).toBe("Upload 1 and download 2");
  expect(stepWords(one, "github")).toBe("Replaces the version on GitHub");
  expect(stepWords(step("skill", "remove"), "mac")).toBe("Deleted from this Mac");
  const servers = [step("mcp", "add"), step("mcp", "add"), step("ignored", "remove"), one];
  expect(grouped(servers).map((s) => [s.name, partWords(s)])).toEqual([["n", ""], ["MCP server list", "2 entries added"], ["Ignored problems", "1 problem removed"]]);
  expect(syncWords({ up: servers, down: [] })).toBe("Upload 3 changes");
  expect(partWords(step("skill", "change", [["a", "add"], ["b", "change"], ["c", "change"]]))).toBe("1 file added, 2 changed");
  expect(partWords(step("profile", "add", [["a", "add"], ["b", "add"]]))).toBe("2 skills");
});

test("a choice says what it does, also when one side deleted it", () => {
  expect(keepWords({ keep: null, deleted: null })).toMatch(/^Stays/);
  expect(keepWords({ keep: "mac", deleted: null })).toBe("Upload: replaces the version on GitHub");
  expect(keepWords({ keep: "mac", deleted: "mac" })).toBe("Upload: deletes it from GitHub");
  expect(keepWords({ keep: "github", deleted: "mac" })).toBe("Download: puts it back on this Mac");
});

test("a saved server list compares individual registrations, including conflicting and missing switches", () => {
  const rows = serversOf([
    { name: "linear", agent: "codex", on: true },
    { name: "linear", agent: "fx", on: true },
    { name: "docs", agent: "fx", on: true },
    { name: "new", agent: "codex", on: false },
    { name: "new", agent: "grok", on: null },
  ], scan);
  expect(rows.map(({ name, agent, state, here, listedHere }) => [name, agent, state, here, listedHere])).toEqual([
    ["docs", "fx", "missing", null, true],
    ["linear", "fx", "different", false, true],
    ["new", "codex", "missing", null, false],
    ["new", "grok", "absent", null, false],
    ["linear", "codex", "same", true, true],
  ]);
});

test("unreadable, ambiguous or unknown switches cannot look like matches or new installs", () => {
  const listing = { name: "docs", agent: "codex", on: true } as const;
  const first = scan.servers[0]!;
  expect(serversOf([listing, { ...listing, on: false }], scan).map(r => r.state)).toEqual(["ambiguous"]);
  expect(serversOf([listing], { ...scan, servers: [first, first] })[0]?.state).toBe("ambiguous");
  expect(serversOf([{ ...listing, on: null }], scan)[0]?.state).toBe("unknown");
  expect(serversOf([listing], { ...scan, servers: [], problems: [{ path: "x", message: "Unreadable" }] })[0]?.state).toBe("unknown");
  // An alias or differently cased registration is not evidence of identical settings.
  expect(serversOf([{ ...listing, name: "Docs" }], scan)[0]?.state).toBe("missing");
});

test("a damaged note about the last sync is left out", () => {
  expect(readMoved("{")).toBeNull();
  expect(readMoved('{"at":1,"up":[1],"down":[]}')).toBeNull();
  expect(readMoved('{"at":1,"up":["a"],"down":[]}')?.up).toEqual(["a"]);
});

test("the Home count includes mixed switches, different content and missing registrations", () => {
  const result = agentComparison(scan, ["two"]);
  expect(result.status).toBe("5 items to review");
  expect(result.skillChanges.map((s) => s.name)).toEqual(["two", "gap", "off"]);
  expect(result.serverChanges.map((s) => s.name)).toEqual(["docs", "Linear"]);
  expect(agentComparison({ ...scan, agents: [] }, []).status).toBe("Needs two agents");
  expect(agentComparison({ ...scan, problems: [{ path: "", message: "partial" }] }, []).status).toBe("Partial scan");
  expect(isEven({ ...result.servers[0]!, missing: [], states: [["codex", "unknown"]] })).toBe(false);
});

test("a present server with an unknown switch is listed for review and never offered as missing", () => {
  const { servers: [one] } = scan;
  const server = { ...one!, places: [{ ...one!.places[0]!, on: null }, { ...one!.places[0]!, agent: "fx" as const, on: false }] };
  const result = agentComparison({ ...scan, servers: [server] }, []);
  expect(result.serverChanges[0]?.states).toEqual([["codex", "unknown"], ["fx", "off"]]);
  expect(result.serverChanges[0]?.missing).toEqual([]);
});

test("GitHub status never reports success from missing, remote or incomplete results", () => {
  const empty = { connection: null, plan: null, error: null, busy: false, waiting: 0 };
  const connection = { repo: "me/settings", skills: false, instructions: false, inventory: null, last: null, gh: true };
  expect(githubStatus(empty, true)).toBe("On this Mac only");
  expect(githubStatus(empty, false)).toBe("Checking…");
  expect(githubStatus({ ...empty, connection }, false)).toBe("Awaiting comparison");
  expect(githubStatus({ ...empty, connection, waiting: 2 }, false)).toBe("2 changes to review");
  expect(githubStatus({ ...empty, connection, error: "failed" }, false)).toBe("Check connection");
});

test("a skill left only in the trash or as a broken link is no difference to copy", () => {
  const trashed = { ...entry("user"), path: "/me/.claude/skills/.trash/1/old", copy: "/me/.claude/skills/.trash/1/old" };
  const linked = { ...entry("user"), path: "/me/.agents/skills/old", copy: trashed.copy };
  const broken = { ...entry("user"), load: { state: "off", reason: { kind: "broken_link", target: "/gone" } } };
  const live = { ...entry("user"), path: "/me/.claude/skills/kept", copy: "/me/.claude/skills/kept" };
  const left = { ...scan, servers: [], skills: [
    { name: "old", cells: [cell("codex", trashed), cell("fx")] },
    { name: "linked", cells: [cell("codex", linked), cell("fx")] },
    { name: "broken", cells: [cell("codex", broken), cell("fx")] },
    { name: "kept", cells: [cell("codex", trashed, live), cell("fx")] },
  ] } as unknown as Scan;
  const result = agentComparison(left, []);
  expect(result.skills.map((r) => [r.name, r.missing])).toEqual([["kept", ["fx"]]]);
  expect(result.total).toBe(1);
});
