import { expect, test } from "vitest";
import { evidence } from "./evidence";
import { isIgnored, parseIgnored } from "./ignored";
import { type Issue, issues, scanChange, skillFindings } from "./issues";
import { promptFor, promptForAll } from "./prompt";
import type { AgentId, Cell, Scan } from "./types";

const HOME = "/Users/me";

const cell = (agent: AgentId, copy: string, name: string): Cell =>
  ({
    agent,
    colour: "amber",
    entries: [
      {
        path: `${HOME}/.${agent}/skills/recall`,
        copy,
        load: { state: "loaded" },
        findings: [
          { rule: "foreign-folder", effect: "limits", line: 28, message: `It uses \`~/.claude\`, which ${name} does not` },
          { rule: "long-text", effect: "limits", line: null, message: "Another problem" },
        ],
      },
    ],
  }) as unknown as Cell;

const shared = `${HOME}/.agents/skills/recall`;
const scan = {
  agents: [],
  problems: [],
  copies: [
    { id: shared, owner: { kind: "unknown" } },
    { id: "/plugin/recall", owner: { kind: "plugin", name: "pstack" } },
  ],
  skills: [
    { name: "recall", cells: [cell("codex", shared, "Codex"), cell("fx", shared, "fx"), cell("grok", "/plugin/recall", "Grok Build")] },
  ],
} as unknown as Scan;

const issue = issues(scan, null, []).find((i) => i.key === "foreign-folder")!;

test("agents that read the same file share one place, and other problems stay out", () => {
  const places = evidence(issue, scan, null, HOME);
  expect(places.map(({ agents, path, line, message }) => ({ agents, path, line, message }))).toEqual([
    { agents: ["codex", "fx"], path: `${shared}/SKILL.md`, line: 28, message: "It uses `~/.claude`, which this agent does not" },
    { agents: ["grok"], path: "/plugin/recall/SKILL.md", line: 28, message: "It uses `~/.claude`, which Grok Build does not" },
  ]);
});

test("the prompt names the file, the line, the agents and who manages it", () => {
  const prompt = promptFor(issue, evidence(issue, scan, null, HOME), HOME);
  expect(prompt).toContain("- ~/.agents/skills/recall/SKILL.md, line 28, skill recall (Codex and fx): ");
  expect(prompt).toContain("(Grok Build): It uses `~/.claude`, which Grok Build does not. Managed by plugin pstack.");
  expect(prompt).not.toContain("Managed by unknown");
});

test("one prompt holds every problem, and asks for one yes before any edit", () => {
  const places = evidence(issue, scan, null, HOME);
  const fix = { action: "Remove the link", command: null, error: null } as Issue["fix"];
  const prompt = promptForAll([{ issue, places }, { issue: { ...issue, title: "Another", fix }, places: [] }], HOME);
  expect(prompt).toContain("## 1 of 2");
  expect(prompt).toContain("## 2 of 2\n\nProblem: Another.");
  expect(prompt).toContain("nikothine has a repair for this: Remove the link.");
  expect(prompt).toContain("Then wait for my yes.");
  expect(promptForAll([{ issue, places }], HOME)).toBe(promptFor(issue, places, HOME));
});

test("an ignored problem comes back when it grows, and not when it shrinks", () => {
  const then = [{ ...issue, cells: [...issue.cells] }];
  const change = (more: Partial<Issue>) => isIgnored({ ...issue, ...more }, then);
  expect(change({})).toBe(true);
  expect(change({ cells: new Set(["recall/codex"]), agents: ["codex"] })).toBe(true);
  expect(change({ cells: new Set([...issue.cells, "other/codex"]) })).toBe(false);
  expect(change({ agents: [...issue.agents, "claude_code"] })).toBe(false);
  expect(change({ effect: "blocks" })).toBe(false);
  expect(change({ key: "long-text" })).toBe(false);
});

test("a store that cannot be read ignores nothing", () => {
  for (const text of [null, "{", "{}", '[{"key":1},null]']) expect(parseIgnored(text)).toEqual([]);
});

test("copied prompts identify the SSH destination for one or several problems", () => {
  const job = { issue, places: evidence(issue, scan, null, HOME) };
  for (const jobs of [[job], [job, job]]) {
    const prompt = promptForAll(jobs, HOME, "dev@lab:2222");
    expect(prompt).toContain("dev@lab:2222");
    expect(prompt).not.toContain("on this Mac");
  }
});

test("source-managed compatibility warnings stay visible without sending an agent in circles", () => {
  const plugin = { ...scan, copies: scan.copies.map(c => ({ ...c, owner: { kind: "plugin", name: "docs" } as const })) };
  const warning = issues(plugin, null, []).find(i => i.key === "foreign-folder")!;
  expect(warning.sourceOnly).toBe(true);
  expect(issue.sourceOnly).toBeFalsy(); // includes a personal copy
  const job = { issue, places: evidence(issue, scan, null, HOME) };
  for (const text of [promptForAll([job], HOME), promptForAll([job, job], HOME)]) {
    expect(text).toContain("foreign-folder");
    expect(text).toContain("nikothine show");
    expect(text).toContain("still present");
  }
});

test("refresh measures occurrences within the same grouped problem", () => {
  const before = skillFindings(scan);
  const after = skillFindings({ ...scan, skills: [{ ...scan.skills[0]!, cells: scan.skills[0]!.cells.slice(1) }] });
  expect(scanChange(before, before)).toContain("Nothing changed since the last read");
  expect(scanChange(before, after)).toContain("2 resolved · 4 still present · 0 new");
  expect(scanChange(after, before)).toContain("0 resolved · 4 still present · 2 new");
});
