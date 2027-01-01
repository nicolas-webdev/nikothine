import { expect, test, vi } from "vitest";
import { type Kept, type Seen, changesSince, concerns, fingerprint, keptKey, keptStore, libraryExclusions, parseKept, skillChoices, withKept } from "./kept";
import { savePreference } from "./library";
import { agentComparison, stillKept } from "./sync";
import type { Scan } from "./types";

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null,
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k),
});
vi.stubGlobal("window", { dispatchEvent: () => true });

const entry = (copy: string | null, state = "loaded") => ({ path: "/x", copy, scope: { kind: "user" }, load: { state }, findings: [] });
const cell = (agent: string, ...entries: unknown[]) => ({ agent, entries, switch: { state: "none", why: "" } });
const skill = (name: string, ...cells: unknown[]) => ({ name, cells });
const server = (name: string, target: string | null, places: Record<string, boolean | null>) =>
  ({ name, target, remote: true, needs: [], places: Object.entries(places).map(([agent, on]) => ({ agent, name, on })) });
const copy = (id: string, hash: string) => ({ id, hash, manifest: {} });
const scanOf = (parts: object) => ({
  agents: [{ id: "codex" }, { id: "fx" }], copies: [], problems: [], skills: [], servers: [], ...parts,
}) as unknown as Scan;

const gap = scanOf({ skills: [skill("gap", cell("codex", entry("a")), cell("fx"))], copies: [copy("a", "1")] });
const two = (one: string, other: string) => scanOf({
  skills: [skill("two", cell("codex", entry("a")), cell("fx", entry("b")))], copies: [copy("a", one), copy("b", other)],
});

/** Keeps every row that can be kept, as the button does. */
const keepAll = (scan: Scan, differing: string[] = []): Kept[] => {
  const { skills, servers } = agentComparison(scan, differing);
  return [...skills.map((row) => ({ kind: "skill" as const, row })), ...servers.map((row) => ({ kind: "server" as const, row }))]
    .flatMap(({ kind, row }) => (row.seen && row.standing !== "even" ? [{ kind, name: row.name, seen: row.seen, at: 7 }] : []));
};
const compare = (scan: Scan, kept: Kept[], differing: string[] = [], excluded: (skill: string) => ReturnType<typeof libraryExclusions> = () => []) =>
  agentComparison(scan, differing, { kept, excluded });

test("a damaged store loses single choices and never throws", () => {
  const good: Kept = { kind: "skill", name: "a", seen: [{ agent: "codex", has: "on" }], at: 1 };
  expect(parseKept(null)).toEqual([]);
  expect(parseKept("{")).toEqual([]);
  expect(parseKept('{"kind":"skill"}')).toEqual([]);
  const bad = [null, { ...good, seen: [] }, { ...good, kind: "x" }, { ...good, seen: [{ agent: "toString", has: "on" }] }, { ...good, seen: [{ agent: "codex", has: "?" }] }];
  expect(parseKept(JSON.stringify([...bad, good]))).toEqual([good]);
});

test("one choice for each name, and each machine has its own store", () => {
  const one: Kept = { kind: "server", name: "Linear", seen: [{ agent: "codex", has: "on" }], at: 1 };
  const again = { ...one, name: "linear", at: 2 };
  expect(withKept([one], keptKey(again), again)).toEqual([again]);
  expect(withKept([one], keptKey(again), null)).toEqual([]);
  expect(keptKey({ kind: "skill", name: "Linear" })).not.toBe(keptKey({ kind: "skill", name: "linear" }));
  expect(keptStore("me@lab")).not.toBe(keptStore("This Mac"));
});

test("a change names the agent and what happened, and an agent that is gone asks for nothing", () => {
  const skills = { kind: "skill" as const, differs: true };
  const before: Seen[] = [{ agent: "codex", has: "on", version: "1" }, { agent: "fx", has: "off" }];
  expect(changesSince(before, before, skills)).toEqual([]);
  expect(changesSince(before, before.slice(0, 1), skills)).toEqual([]);
  expect(changesSince(before, [{ agent: "codex", has: "on", version: "2" }, { agent: "fx", has: "on" }, { agent: "grok", has: "missing" }], skills))
    .toEqual(["fx was off, now on", "Grok Build was not compared before", "Codex has another version of the skill"]);
  const shared = (version: string): Seen[] => [{ agent: "codex", has: "on", version }, { agent: "fx", has: "on", version }];
  expect(changesSince(shared("1"), shared("2"), skills)).toEqual(["Codex and fx have another version of the skill"]);
  expect(changesSince([{ agent: "fx", has: "on" }], [{ agent: "fx", has: "on", version: "1" }], skills)).toEqual(["Its versions now differ"]);
});

test("a kept gap leaves the count and stays listed, until an agent is added or its state changes", () => {
  const kept = keepAll(gap);
  const now = compare(gap, kept);
  expect([now.status, now.total, now.skillKept[0]?.at]).toEqual(["Nothing to review · 1 kept", 0, 7]);
  const more = { ...gap, agents: [...gap.agents, { id: "grok" }], skills: [skill("gap", cell("codex", entry("a")), cell("fx"), cell("grok"))] } as unknown as Scan;
  expect(compare(more, kept)).toMatchObject({ total: 1, changed: 1, skillChanges: [{ standing: "changed", changes: ["Grok Build was not compared before"] }] });
  const off = { ...gap, skills: [skill("gap", cell("codex", entry("a", "off")), cell("fx"))] } as unknown as Scan;
  expect(compare(off, kept).skillChanges[0]?.changes).toEqual(["Codex was on, now off"]);
});

test("kept versions come back when a SKILL.md changes, and not for an edit of a skill that only one agent has", () => {
  const kept = keepAll(two("1", "2"), ["two"]);
  expect(compare(two("1", "2"), kept, ["two"]).total).toBe(0);
  expect(compare(two("1", "3"), kept, ["two"]).skillChanges[0]?.changes).toEqual(["fx has another version of the skill"]);
  expect(compare({ ...gap, copies: [{ ...gap.copies[0]!, hash: "2" }] }, keepAll(gap)).total).toBe(0);
});

test("a supporting file in a differing copy reopens the right decision, without storing its location", () => {
  const scan = two("same-document", "same-document");
  const compare = (kept: Kept[], b: string) =>
    agentComparison(scan, ["two"], { kept, excluded: () => [], versions: { a: "unchanged", b } });
  const row = compare([], "original-folder").skills[0]!;
  const kept: Kept[] = [{ kind: "skill", name: row.name, seen: row.seen!, at: 1 }];
  expect(compare(kept, "original-folder").total).toBe(0);
  expect(compare(kept, "new-folder").skillChanges[0]?.changes).toEqual(["fx has another version of the skill"]);
  expect(JSON.stringify(kept)).not.toContain("same-document");
});

test("a partial scan keeps its warning, calls nothing changed and lets you keep nothing", () => {
  const partial = { ...gap, problems: [{ path: "/x", message: "Unreadable" }] };
  const kept = keepAll(gap);
  expect(compare(partial, kept).status).toBe("Partial scan");
  expect(keepAll(partial)).toEqual([]);
  const lost = { ...partial, skills: [skill("gap", cell("codex", entry("a", "off")), cell("fx"))] } as unknown as Scan;
  expect(compare(lost, kept)).toMatchObject({ changed: 0, skillChanges: [{ standing: "open", changes: [] }] });
  expect(stillKept(kept, compare(partial, kept), partial)).toBe(kept);
});

test("an unknown switch cannot be kept, and brings a kept server back", () => {
  const servers = (on: boolean | null) => scanOf({ servers: [server("docs", "https://a", { codex: on, fx: false })] });
  expect(keepAll(servers(null))).toEqual([]);
  expect(compare(servers(null), keepAll(servers(true))).serverChanges[0]).toMatchObject({ seen: null, standing: "changed", changes: ["Codex was on, now unknown"] });
});

test("servers with one name are one choice, without their address in the store", () => {
  const pair = (target: string | null) => scanOf({ servers: [server("docs", "https://one.example", { codex: true }), server("Docs", target, { fx: true })] });
  const kept = withKept([], "server/docs", keepAll(pair("https://two.example"))[0]!);
  expect(JSON.stringify(kept)).not.toContain("example");
  expect(compare(pair("https://two.example"), kept)).toMatchObject({ total: 0, serverKept: [{}, {}] });
  expect(compare(pair("https://three.example"), kept).serverChanges[0]?.changes).toEqual(["fx has another setup"]);
  // An older helper over SSH says nothing about the setup, so a later change would go unseen.
  expect(keepAll(pair(null))).toEqual([]);
  expect(fingerprint("a")).not.toBe(fingerprint("b"));
});

test("over SSH the identity of a server tells when what you kept connects somewhere else", () => {
  const remote = (identity_hash: string | undefined, places: Record<string, boolean>) => ({ ...server("docs", null, places), identity_hash });
  const one = (hash?: string) => scanOf({ servers: [remote(hash, { codex: true })] });
  const kept = keepAll(one("aaa"));
  expect(JSON.stringify(kept)).not.toContain("aaa");
  expect(compare(one("aaa"), kept).total).toBe(0);
  expect(compare(one("bbb"), kept).serverChanges[0]).toMatchObject({ standing: "changed", changes: ["Codex has another setup"] });
  const pair = (hash: string) => scanOf({ servers: [remote("aaa", { codex: true }), remote(hash, { fx: true })] });
  expect(compare(pair("ccc"), keepAll(pair("bbb"))).serverChanges[0]?.changes).toEqual(["fx has another setup"]);
  // A helper without identities keeps gaps as before, and its update is no change of a server.
  const old = keepAll(one());
  expect(old).toHaveLength(1);
  expect(compare(one("aaa"), old).total).toBe(0);
  expect(compare(one(), kept).total).toBe(0);
});

test("a Library exclusion settles the row on its own machine, and clearing it brings the row back", () => {
  const place = { item: { kind: "skill" as const, name: "gap" }, agent: "fx" as const };
  const on = (host: string) => compare(gap, [], [], (name) => libraryExclusions(host, name));
  savePreference("lab", place, { mode: "excluded", date: "1 Jan 2027", reason: "Private reason" });
  expect(on("lab")).toMatchObject({ total: 0, status: "Nothing to review · 1 kept", skillKept: [{ standing: "excluded", missing: [], excluded: ["fx"] }] });
  expect(on("This Mac").total).toBe(1);
  savePreference("lab", place, null);
  expect(on("lab").total).toBe(1);
});

test("an exclusion hides only its own agent", () => {
  const three = scanOf({
    agents: [{ id: "codex" }, { id: "fx" }, { id: "grok" }],
    skills: [skill("gap", cell("codex", entry("a")), cell("fx"), cell("grok")), skill("two", cell("codex", entry("a")), cell("fx", entry("b")), cell("grok", entry("c")))],
  });
  const { skillChanges } = compare(three, [], ["two"], () => ["fx"]);
  expect(skillChanges.map((r) => [r.name, r.missing, r.differs])).toEqual([["two", [], true], ["gap", ["grok"], false]]);
  expect(compare(two("1", "2"), [], ["two"], () => ["fx"]).skillKept[0]?.standing).toBe("excluded");
  expect([concerns(skillChanges[1]!, "fx"), concerns(skillChanges[1]!, "grok"), concerns(skillChanges[1]!, "codex"), concerns(skillChanges[0]!, "codex")])
    .toEqual([false, true, false, true]);
});

test("a choice is dropped once its difference is gone, but not before the versions were compared", () => {
  const kept = [...keepAll(gap), ...keepAll(two("1", "2"), ["two"])];
  const same = scanOf({ skills: [skill("gap", cell("codex", entry("a")), cell("fx", entry("a")))], copies: [copy("a", "1")] });
  expect(stillKept(kept, compare(same, kept), same).map((k) => k.name)).toEqual(["two"]);
  // The list of differing skills loads after the scan.
  expect(stillKept(kept, compare(two("1", "2"), kept), two("1", "2"))).toBe(kept);
  const linked = scanOf({ skills: [skill("two", cell("codex", entry("a")), cell("fx", entry("a")))] });
  expect(stillKept(kept, compare(linked, kept), linked).map((k) => k.name)).toEqual(["gap"]);
});

test("the shared choices omit remote data, reasons, servers and malformed versions", () => {
  const host = "local-store";
  const place = { agent: "fx", item: { kind: "skill", name: "notes" } } as const;
  savePreference(host, place, { mode: "excluded", reason: "private", date: "now" });
  savePreference("remote-store", { ...place, agent: "codex" }, { mode: "excluded", reason: "remote", date: "now" });
  const seen = [{ agent: "codex", has: "on", version: "a".repeat(64) }];
  store.set(keptStore(host), JSON.stringify([
    { kind: "skill", name: "notes", seen, at: 35 },
    { kind: "server", name: "private", seen, at: 35 },
    { kind: "skill", name: "invalid", seen: [{ ...seen[0], version: "private" }], at: 35 },
  ]));
  expect(JSON.parse(JSON.stringify(skillChoices(host)))).toEqual({ notes: { seen, excluded: ["fx"] } });
});
