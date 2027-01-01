import { expect, test, vi } from "vitest";
import { snapshot, differences, remember, rare, recorded, unrecorded } from "./insights";
import type { Scan, Usage } from "./types";

const scan = {
  agents: [{ name: "Codex", version: "1" }], servers: [], problems: [],
  copies: [{ id: "a", hash: "hash", manifest: { description: "private description" } }],
  skills: [{ name: "notes", cells: [{ agent: "codex", colour: "green", entries: [
    { automatic: true, load: { state: "loaded" }, copy: "a" },
  ] }] }],
} as unknown as Scan;

test("history holds fingerprints without description text and separates machines and days", () => {
  const data = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key), setItem: (k: string, v: string) => data.set(k,v) });
  try {
    const first = snapshot(scan, { agents: [], project: [], folder: null }, new Date(2026,11,26,10).getTime());
    expect(JSON.stringify(first)).not.toContain("private description");
    const next = { at: first.at + 1000, items: { "CLI · Codex": "2" } };
    expect(differences(first,next)).toEqual(["Changed · CLI · Codex","Removed · Skill · Codex · notes"]);
    expect(remember("local",first)).toHaveLength(1);
    expect(remember("local",next)).toHaveLength(2);
    expect(remember("remote",next)).toHaveLength(1);
    expect(remember("local",{ ...first, at: first.at + 86400000 })?.[0]).toEqual(next);
  } finally { vi.unstubAllGlobals(); }
});

test("only measured, rarely used automatic descriptions are ranked", () => {
  const usage: Usage = { agents: [{ agent: "codex", label: "exact", skills: { other: { uses: 3, typed: 0, last_used: 1 } } }], unread: [] };
  expect(rare(scan,usage)[0]).toMatchObject({ calls: 0, tokens: 5 });
  expect(rare(scan,{ ...usage, unread: ["missing"] })).toEqual([]);
  usage.agents[0]!.skills.notes = { uses: 1, typed: 1, last_used: 1 };
  expect(rare(scan,usage)).toEqual([]);
  usage.agents[0]!.label = "unknown";
  usage.agents[0]!.skills = {};
  expect(rare(scan,usage)).toEqual([]);
});

test("an agent with no recorded use is unknown, not unused", () => {
  const usage: Usage = { agents: [{ agent: "codex", label: "exact", skills: {} }], unread: [] };
  expect(rare(scan, usage)).toEqual([]);
  expect(recorded(usage, "codex")).toBeNull();
  expect(unrecorded(scan, usage)).toEqual(["codex"]);
  usage.agents[0]!.skills.notes = { uses: 0, typed: 1, last_used: 1 };
  expect(rare(scan, usage)[0]).toMatchObject({ calls: 1 });
  expect(unrecorded(scan, usage)).toEqual([]);
});
