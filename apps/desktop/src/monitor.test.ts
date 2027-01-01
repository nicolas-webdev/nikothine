import { expect, test } from "vitest";
import type { SkillChoice } from "./kept";
import type { AgentId } from "./types";
import { FINDINGS, needsAlert, parseApproval, report, respectChoices } from "./monitor";

test("alert only for new problems and recurrent drift after recovery", () => {
  const wanted = [{ place: { agent: "codex", item: { kind: "instructions" } }, digest: "new", baseline: "old" }] as const;
  const first = report({ findings: [], copies: [{ state: "missing" }], incomplete: false }, [...wanted]);
  expect(first.details).toEqual(["Codex · Shared instructions · Missing"]);
  expect(needsAlert(undefined, first.keys)).toBe(true);
  expect(needsAlert(first.keys, first.keys)).toBe(false);
  const next = report({ findings: ["a"], copies: [], incomplete: true }, [...wanted]);
  expect(next.details.join(" ")).toContain("Unknown");
  expect(needsAlert(first.keys, next.keys)).toBe(true);
  expect(needsAlert(next.keys, [])).toBe(false);
  expect(needsAlert([], first.keys)).toBe(true);
});

test("only retain a valid approval identifier and exact stamp", () => {
  expect(parseApproval("broken")).toBeNull();
  expect(parseApproval('{"id":"trash","stamp":"stale"}')).toBeNull();
  const approval = { id: "trash", stamp: "1".repeat(64) };
  expect(parseApproval(JSON.stringify({ ...approval, edits: [] }))).toEqual(approval);
});

test("monitor filters exact local choices per skill and never hides changed, partial or unrelated findings", async () => {
  const hash = "ab5aa97074c454a0632057e704220d9a6678fbf773a0a5806fc09b8173b07309";
  const one = "1".repeat(64);
  const two = "2".repeat(64);
  const health = (version = two) => ({
    findings: ["copies", "other"], copies: [], incomplete: false,
    differences: { copies: [hash, [["codex", "on", one], ["fx", "on", version]]] as [string, [AgentId, string, string][]] },
  });
  const kept: Record<string, SkillChoice> = { notes: { seen: [
    { agent: "codex", has: "on", version: one }, { agent: "fx", has: "on", version: two },
  ], excluded: [] } };
  expect((await respectChoices(health(), kept)).findings).toEqual(["other"]);
  expect((await respectChoices(health("3".repeat(64)), kept)).findings).toEqual(["copies", "other"]);
  expect((await respectChoices({ ...health(), incomplete: true }, kept)).findings).toEqual(["copies", "other"]);
  expect((await respectChoices(health(), {})).findings).toEqual(["copies", "other"]);
  const excluded: Record<string, SkillChoice> = { notes: { seen: [], excluded: ["fx"] } };
  expect((await respectChoices(health(), excluded)).findings).toEqual(["other"]);
  const mixed = health();
  mixed.differences.copies[1].push(["grok", "on", two]);
  expect((await respectChoices(mixed, excluded)).findings).toEqual(["copies", "other"]);
});

test("a copy restored by Undo is behind, not edited", () => {
  const wanted = [{ place: { agent: "codex" as const, item: { kind: "instructions" as const } }, digest: "new", baseline: "new", earlier: ["old"] }];
  expect(report({ findings: [], copies: [{ state: "present", digest: "old" }], incomplete: false }, wanted).details)
    .toEqual(["Codex · Shared instructions · Update available"]);
});

test("findings point to Problems without raising a new alert for the old wording", () => {
  const { details, keys } = report({ findings: ["a"], copies: [], incomplete: false }, []);
  expect(details).toEqual([FINDINGS]);
  expect(needsAlert(["a", "Check Repair for skill or instruction problems."], keys)).toBe(false);
});
