// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { capture, elsewhere, insteadOfCurrent, mirror, prepare, switches, verifyMasters, type Setup, type Target } from "./environments";
import { keptStore } from "./kept";
import { savePreference } from "./library";
import type { Api } from "./api";
import type { Scan } from "./types";

const scan = {
  problems: [],
  skills: [{ name: "notes", cells: ["codex", "grok"].map(agent => ({
    agent, entries: [{ path: "PRIVATE" }], switch: { state: agent === "codex" ? "on" : "off" },
  })) }],
  servers: [{ identity_hash: "a".repeat(64), target: "PRIVATE", places: [
    { agent: "codex", name: "docs", on: true, editable: true, path: "PRIVATE" },
    { agent: "grok", name: "docs", on: false, editable: true, path: "PRIVATE" },
  ] }],
} as unknown as Scan;
const saved: Setup = { ...mirror(scan, "codex", ["grok"]), name: "Work", source: "This Mac", at: 123, masters: [] };
afterEach(() => localStorage.clear());

test("snapshots hold switches and fingerprints, with no settings, keys, URLs or paths", () => {
  expect(JSON.stringify(capture(scan))).not.toContain("PRIVATE");
  const result = switches(scan, "mini", saved, ["grok"]);
  expect(result.skills).toEqual([{do:"switch",agent:"grok",skill:"notes",on:true}]);
  expect(result.servers[0]?.enabled).toBe(true);
  expect(switches(scan,"mini",saved,["codex"]).skills).toEqual([]);
  expect(() => switches({...scan,problems:[{} as never]}, "mini", saved, ["grok"])).toThrow(/incomplete/);
});

test("a changed target, library exclusion or kept difference cannot enter the batch", () => {
  savePreference("mini", {agent:"grok",item:{kind:"skill",name:"notes"}},{mode:"excluded",reason:"personal",date:"today"});
  const changed = {...saved,servers:saved.servers.map(c=>({...c,identity:"b".repeat(64)}))};
  expect(switches(scan,"mini",changed,["grok"])).toMatchObject({skills:[],servers:[]});
  localStorage.setItem(keptStore("mini"),JSON.stringify([{kind:"server",name:"docs",at:1,seen:[{agent:"grok",has:"off"}]}]));
  expect(switches(scan,"mini",saved,["grok"]).skipped).toHaveLength(2);
});

test("a changed Library assignment prevents confirmation even after preview", async () => {
  const place = {agent:"grok",item:{kind:"instructions"}} as const;
  savePreference("mini", place, {mode:"assigned",baseline:null});
  const masters = [{item:place.item,digest:"1",upstream:null}];
  const api = {library:async ({op}:{op:string})=>op==="list"?masters:{item:place.item}} as unknown as Api;
  const target = {host:"mini",scan,check:async()=>[{state:"missing"}],preview:vi.fn().mockResolvedValue({stamp:"x"})} as unknown as Target;
  const plan = await prepare(api,target,{...saved,masters},["grok"]);
  expect(plan.setup.copies).toHaveLength(1);
  await verifyMasters(api,[plan]);
  savePreference("mini",place,null);
  await expect(verifyMasters(api,[plan])).rejects.toThrow(/changed/);
});

test("an older snapshot skips a Library copy that changed since, and still reviews the rest", async () => {
  const place = {agent:"grok",item:{kind:"instructions"}} as const;
  savePreference("mini", place, {mode:"assigned",baseline:"2"});
  const masters = [{item:place.item,digest:"1",upstream:null}];
  let now = [{...masters[0]!,digest:"2"}];
  const api = {library:async ({op}:{op:string})=>op==="list"?now:{item:place.item}} as unknown as Api;
  const target = {host:"mini",scan,check:async()=>[{state:"present",digest:"2"}],preview:vi.fn().mockResolvedValue({stamp:"x"})} as unknown as Target;
  const plan = await prepare(api,target,{...saved,masters},["grok"]);
  expect(plan.setup.copies).toEqual([]);
  expect(plan.setup.skills).toHaveLength(1);
  expect(plan.skipped).toEqual([expect.stringContaining("Grok Build · Shared instructions · the Library version changed after this snapshot was saved")]);
  await verifyMasters(api,[plan]);
  now = [];
  expect((await prepare(api,target,{...saved,masters},["grok"])).skipped[0]).toContain("no longer in the Library");
  now = masters;
  const fresh = await prepare(api,target,{...saved,masters},["grok"]);
  now = [{...masters[0]!,digest:"3"}];
  await expect(verifyMasters(api,[fresh])).rejects.toThrow(/Review again/);
});

test("a snapshot can update a copy that Undo restored, and still guards the saved baseline", async () => {
  const place = {agent:"grok",item:{kind:"instructions"}} as const;
  savePreference("mini", place, {mode:"assigned",baseline:"1"});
  savePreference("mini", place, {mode:"assigned",baseline:"2"});
  const masters = [{item:place.item,digest:"2",upstream:null}];
  const api = {library:async ({op}:{op:string})=>op==="list"?masters:{item:place.item}} as unknown as Api;
  const target = {host:"mini",scan,check:async()=>[{state:"present",digest:"1"}],preview:vi.fn().mockResolvedValue({stamp:"x"})} as unknown as Target;
  const plan = await prepare(api,target,{...saved,masters},["grok"]);
  expect(plan.setup.copies[0]?.baseline).toBe("1");
  await verifyMasters(api,[plan]);
  savePreference("mini", place, {mode:"assigned",baseline:"1"});
  await expect(verifyMasters(api,[plan])).rejects.toThrow(/changed/);
});

test("the hint for an empty review names only choices that exist", () => {
  const none = { agents: 1, snapshots: 0, profiles: 0, sets: 0, peers: 0 };
  expect(insteadOfCurrent("This Mac", none)).toContain("Save a snapshot now");
  expect(insteadOfCurrent("This Mac", { ...none, agents: 2, snapshots: 1, peers: 1 }))
    .toContain("Choose a saved snapshot, an agent to match or another machine under Apply to instead.");
});

test("agents that only another machine has can be targeted", () => {
  expect(elsewhere(["codex"], saved.skills, [], [], false)).toEqual(["grok"]);
  expect(elsewhere(["codex"], [], ["mini"], [], false)).toEqual([]);
  const item = { kind: "instructions" } as const;
  savePreference("mini", { item, agent: "fx" }, { mode: "assigned", baseline: null });
  expect(elsewhere(["codex"], [], ["mini"], [{ item, digest: "1", upstream: null }], false)).toEqual(["fx"]);
  expect(elsewhere(["codex"], [], ["mini"], [], true)).toContain("claude_code");
});
