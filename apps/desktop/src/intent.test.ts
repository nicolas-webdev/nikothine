import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Data } from "./app";
import { isIgnored } from "./ignored";
import { heldOf, heldWarning, withIntent } from "./intent";
import { type Issue, canApply, isSafe, issues, wayOut, wayOutWhy } from "./issues";
import type { Kept } from "./kept";
import { promptForAll } from "./prompt";
import { agentComparison } from "./sync";
import type { AgentId, Fix, Scan } from "./types";

vi.mock("./api", () => ({ desktop: false, useMachine: () => ({ destination: null, api: {} }) }));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });

const entry = (copy: string, state = "loaded") => ({ path: `/${copy}`, copy, scope: { kind: "user" }, load: { state }, findings: [] });
const cell = (agent: string, ...entries: unknown[]) => ({ agent, colour: "green", entries, switch: { state: "none", why: "" } });
/** Every agent has its own copy of every skill. The hash is the version. */
const scanOf = (skills: Record<string, Partial<Record<AgentId, string>>>, problems: Scan["problems"] = []) => ({
  agents: [{ id: "codex" }, { id: "fx" }, { id: "grok" }], unsupported: [], servers: [], problems,
  skills: Object.entries(skills).map(([name, has]) => ({
    name, cells: (["codex", "fx", "grok"] as const).map((a) => cell(a, ...(has[a] ? [entry(`${name}-${a}`)] : []))),
  })),
  copies: Object.entries(skills).flatMap(([name, has]) => Object.entries(has).map(([a, hash]) =>
    ({ id: `${name}-${a}`, hash, owner: { kind: "unknown" }, manifest: {} }))),
}) as unknown as Scan;

const fix = (change: Partial<Fix>): Fix => ({
  id: "out-of-sync", effect: "limits", title: "2 skills are out of sync", why: "They differ.", agents: ["codex", "fx", "grok"], skills: ["seo", "review"],
  tokens: null, action: "Use the newest copy everywhere", note: null, mode: "review", command: null, edits: [], stamp: "s", error: null, ...change,
});
const scan = scanOf({ seo: { codex: "1", fx: "2" }, review: { codex: "1", grok: "2" } });

type Excluded = (skill: string) => AgentId[];
const look = (kept: Kept[] = [], excluded: Excluded = () => [], now = scan, fixes = [fix({})]) => {
  const comparison = agentComparison(now, fixes.find((f) => f.id === "out-of-sync")?.skills ?? [], { kept, excluded });
  return { comparison, all: issues(now, null, fixes).map((i) => withIntent(i, comparison.skills)) };
};
const keep = (...names: string[]): Kept[] => look().comparison.skills
  .filter((row) => names.includes(row.name)).map((row) => ({ kind: "skill", name: row.name, seen: row.seen!, at: 7 }));
const only = ({ all }: { all: Issue[] }) => all.find((i) => i.key === "out-of-sync")!;

test("without anything on purpose the repair is the one of the core", () => {
  const issue = only(look());
  expect(issue.fix).toMatchObject({ id: "out-of-sync", stamp: "s" });
  expect([issue.held, canApply(issue), wayOut(issue), issue.skills]).toEqual([undefined, true, "Look first", ["seo", "review"]]);
});

test("one kept skill stops the repair for all, and the others stay a problem", () => {
  const issue = only(look(keep("seo")));
  expect(issue).toMatchObject({ title: "review is out of sync", skills: ["review"], agents: ["codex", "grok"] });
  expect([...issue.cells]).toEqual(["review/codex", "review/grok"]);
  expect(issue.held).toEqual([{ skill: "seo", by: "kept", agents: [], whole: true }]);
  expect([issue.settled, canApply(issue), isSafe(issue), wayOut(issue)]).toEqual([undefined, false, false, "Review copies"]);
  expect(wayOutWhy(issue)).toContain("skip skills with copies you kept");
});

test("with every difference on purpose it is settled, and taking a choice back restores the repair", () => {
  const all = keep("seo", "review");
  expect(only(look(all))).toMatchObject({ settled: true, title: "2 skills are out of sync" });
  expect(canApply(only(look(all)))).toBe(false);
  const [first, ...rest] = all;
  expect(only(look(rest)).skills).toEqual([first!.name]);
  const back = only(look());
  expect([back.held, back.settled, canApply(back), back.skills]).toEqual([undefined, undefined, true, ["seo", "review"]]);
});

test("a kept skill that changed again is an open problem like before", () => {
  const edited = scanOf({ seo: { codex: "1", fx: "3" }, review: { codex: "1", grok: "2" } });
  const { comparison, all } = look(keep("seo"), undefined, edited);
  expect(comparison.skills.find((r) => r.name === "seo")?.standing).toBe("changed");
  expect(only({ all })).toMatchObject({ skills: ["seo", "review"] });
  expect(canApply(only({ all }))).toBe(true);
});

test("a partial scan shows a kept skill that looks different, and still makes no repair over it", () => {
  const partial = scanOf({ seo: { codex: "1", fx: "3" }, review: { codex: "1", grok: "2" } }, [{ path: "/x", message: "Unreadable" }]);
  const issue = only(look(keep("seo"), undefined, partial));
  expect(issue.skills).toEqual(["seo", "review"]);
  expect(issue.held).toEqual([{ skill: "seo", by: "kept", agents: [], whole: false }]);
  expect(canApply(issue)).toBe(false);
});

test("an excluded agent protects its own copy, also when the others still differ", () => {
  const settled = only(look([], (name) => (name === "seo" ? ["fx"] : [])));
  expect(settled).toMatchObject({ skills: ["review"], held: [{ skill: "seo", by: "library", agents: ["fx"], whole: true }] });
  const three = scanOf({ seo: { codex: "1", fx: "2", grok: "3" } });
  const mixed = only(look([], () => ["fx"], three, [fix({ skills: ["seo"], title: "seo is out of sync" })]));
  expect(mixed).toMatchObject({ title: "seo is out of sync", skills: ["seo"], agents: ["codex", "grok"], held: [{ agents: ["fx"], whole: false }] });
  expect(canApply(mixed)).toBe(false);
});

test("an excluded agent without a copy has nothing to lose, so the repair stays", () => {
  const issue = only(look([], (name) => (name === "seo" ? ["grok"] : [])));
  expect([issue.held, canApply(issue)]).toEqual([undefined, true]);
});

test("other problems keep their repair", () => {
  const link = fix({ id: "broken-links", title: "A link leads nowhere", skills: ["seo"], mode: "automatic" });
  const { all } = look(keep("seo", "review"), () => ["fx"], scan, [fix({}), link]);
  const other = all.find((i) => i.key === "broken-links")!;
  expect([other.held, isSafe(other)]).toEqual([undefined, true]);
  expect(all.filter((i) => !i.settled)).toEqual([other]);
});

test("ignoring what is left does not hide a skill that you review again", () => {
  const left = only(look(keep("seo")));
  const ignored = [{ key: left.key, effect: left.effect, agents: left.agents, cells: [...left.cells] }];
  expect(isIgnored(left, ignored)).toBe(true);
  expect(isIgnored(only(look()), ignored)).toBe(false);
});

test("the prompt for an agent names what to leave alone, and not the repair that would replace it", () => {
  const text = promptForAll([{ issue: only(look(keep("seo"))), places: [] }], "/Users/me");
  expect(text).toContain("Different on purpose. Do not replace, link or delete these:\n- seo: every copy");
  expect(text).not.toContain("Use the newest copy everywhere");
});

test("using one copy everywhere warns before it replaces something on purpose", () => {
  const row = (kept: Kept[], excluded: Excluded) => look(kept, excluded).comparison.skills.find((r) => r.name === "seo")!;
  expect(heldOf(row([], () => []))).toBeNull();
  expect(heldWarning(heldOf(row(keep("seo"), () => []))!)).toBe("You keep this difference as is. This replaces it.");
  expect(heldWarning(heldOf(row([], () => ["fx"]))!)).toBe("The Library leaves out fx, and this also replaces the copy there.");
});

test("Repair offers to apply only when nothing is on purpose, and always a way on", async () => {
  const { Repair } = await import("./screens/repair");
  const page = (kept: Kept[], key?: string, batchChanges = true) => {
    const { comparison, all } = look(kept);
    const data = {
      home: "/Users/me", scan, instructions: null, usage: null, fixes: [fix({})], history: [], readings: null, comparison: true, batchChanges,
      issues: all.filter((i) => !i.settled), settled: all.filter((i) => i.settled), ignored: [], intent: { comparison },
      changes: { busy: false, error: null }, asks: { of: () => undefined, busy: false }, cloud: { connection: null },
    } as unknown as Data;
    return renderToStaticMarkup(createElement(Repair, { ...data, route: { path: key ? ["repair", key] : ["repair"], query: new URLSearchParams() } }));
  };
  expect(page([], "out-of-sync")).toContain("Apply repair");
  const partial = page(keep("seo"), "out-of-sync");
  expect(partial).toContain("Review 1 skill…");
  const older = page(keep("seo"), "out-of-sync", false);
  expect(older).not.toContain("Review 1 skill…");
  expect(older).toContain('href="#/skills/review"');
  expect(partial).not.toContain("Apply repair");
  expect(partial).not.toContain("What the repair does");
  for (const text of ["Review in Sync", 'href="#/skills/review"', "Different on purpose", "Kept as is in Sync"]) expect(partial).toContain(text);
  const settled = page(keep("seo", "review"), "out-of-sync");
  expect(settled).toContain("Review in Sync");
  expect(settled).not.toContain("Apply repair");
  expect(settled).not.toContain(">Ignore<");
  const overview = page(keep("seo", "review"));
  expect(overview).toContain("There is nothing to repair");
  expect(overview).toContain("leaves them alone");
});
