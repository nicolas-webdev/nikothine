import { expect, test } from "vitest";
import { alsoReadBy, budgetLimit, budgetReport, byFile, sessionTokens, weight } from "./instruction-files";
import type { AgentId, AgentInstructions, InstructionFile } from "./types";

const file = (path: string, target: string, more: Partial<InstructionFile> = {}): InstructionFile => ({
  path, target, reach: "every_project", imported_by: null, bytes: 400, tokens: 100, on_demand: false,
  load: { state: "loaded" }, owner: { kind: "unknown" }, copy_of: null, digest: "d", findings: [], ...more,
});

const agent = (id: AgentId, files: InstructionFile[]): AgentInstructions => ({ agent: id, files, tokens: 0, findings: [] });

const shared = "/h/.agents/AGENTS.md";
const agents = [
  agent("codex", [file("/h/.codex/AGENTS.md", shared)]),
  agent("grok", [file(shared, shared), file("/h/.grok/extra.md", "/h/.grok/extra.md", { tokens: 900 })]),
  agent("fx", [file(shared, shared, { load: { state: "off", reason: { kind: "hidden_folder" } } })]),
];

test("a file that several agents read is listed once, with each reader", () => {
  const files = byFile(agents);
  expect(files.map((f) => [f.target, f.readers, f.off])).toEqual([
    [shared, ["codex", "grok"], ["fx"]],
    ["/h/.grok/extra.md", ["grok"], []],
  ]);
});

test("each file knows the other agents that read it", () => {
  const also = alsoReadBy(agents);
  expect(also.get("codex:/h/.codex/AGENTS.md")).toEqual(["grok"]);
  expect(also.get("grok:/h/.grok/extra.md")).toEqual([]);
});

test("only files read in every session cost tokens in every session", () => {
  expect(sessionTokens(file("a", "a"))).toBe(100);
  expect(sessionTokens(file("a", "a", { on_demand: true }))).toBe(0);
  expect(weight(file("a", "a", { on_demand: true }))).toBe("only when it applies");
  expect(weight(file("a", "a", { tokens: 1 }))).toBe("1 token");
});

test("instruction budgets accept positive whole tokens and recommend only session files", () => {
  for (const invalid of ["", "0", "-1", "1.5", "1e3", "9007199254740992"]) expect(budgetLimit(invalid)).toBeNull();
  expect(budgetLimit("250")).toBe(250);
  const reading = { ...agent("codex", [
    file("optional", "optional", { tokens: 900, on_demand: true }),
    file("off", "off", { tokens: 950, load: { state: "off", reason: { kind: "hidden_folder" } } }),
    file("main", "main", { tokens: 180 }), file("other", "other"),
  ]), tokens: 280 };
  expect(budgetReport(reading, 200)).toMatchObject({ over: 80, largest: { path: "main" } });
  expect(budgetReport(reading, 280).over).toBe(0);
  expect(budgetReport(reading, null).over).toBe(0);
});
