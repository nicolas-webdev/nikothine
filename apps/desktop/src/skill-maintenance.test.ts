import { expect, test } from "vitest";
import { overlaps, lowUsage } from "./skill-maintenance";
import type { Scan, Usage } from "./types";

const scan = {
  copies: [
    { id: "a", hash: "1", manifest: { description: "Review my work" } },
    { id: "b", hash: "2", manifest: { description: "review   MY work " } },
    { id: "c", hash: "1", manifest: { description: null } },
  ],
  skills: ["a", "b", "c", "off"].map(name => ({ name, cells: [
    { agent: "codex", entries: [{ copy: name === "off" ? "a" : name, load: { state: name === "off" ? "off" : "loaded" }, automatic: name !== "c" }] },
    { agent: "grok", entries: [{ copy: "a", load: { state: "loaded" } }] },
  ] })),
} as unknown as Scan;

test("overlap uses loaded files and normalized descriptions per agent", () => {
  expect(overlaps(scan).filter(row => row.agent === "codex")).toEqual([
    { agent: "codex", names: ["a", "c"], reason: "Identical SKILL.md" },
    { agent: "codex", names: ["a", "b"], reason: "Matching descriptions" },
  ]);
  expect(overlaps(scan).filter(row => row.agent === "grok")).toHaveLength(1);
});

test("counts typed calls, reports manual skills and skips incomplete coverage", () => {
  const usage: Usage = { agents: [
    { agent: "codex", label: "inferred", skills: { b: { uses: 0, typed: 2, last_used: 0 } } },
    { agent: "grok", label: "unknown", skills: {} },
  ], unread: [] };
  expect(lowUsage(scan, usage)).toEqual([
    { name: "a", agent: "codex", inferred: true, calls: 0, tokens: 4 },
    { name: "c", agent: "codex", inferred: true, calls: 0, tokens: 0 },
  ]);
  expect(lowUsage(scan, { ...usage, unread: ["missing"] })).toEqual([]);
});

test("no skill is unused in an agent without any recorded use", () => {
  expect(lowUsage(scan, { agents: [{ agent: "codex", label: "exact", skills: {} }, { agent: "grok", label: "inferred", skills: {} }], unread: [] })).toEqual([]);
});
