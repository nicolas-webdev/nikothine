import { expect, test } from "vitest";
import { WAYS, canApply, isSafe, issues, narrow, wayOut, wayOutWhy } from "./issues";
import type { AgentId, Fix, Scan, Skill } from "./types";

const fix = (change: Partial<Fix>): Fix => ({
  id: "missing-command-stripe",
  effect: "limits",
  title: "repair",
  why: "",
  agents: ["codex"],
  skills: ["pay"],
  tokens: null,
  action: "",
  note: null,
  mode: "automatic",
  command: null,
  edits: [],
  stamp: "",
  error: null,
  ...change,
});

const broken = (name: string, agent: AgentId, rule: string): Skill => ({
  name,
  cells: [
    {
      agent,
      colour: "amber",
      entries: [
        {
          call_name: name,
          path: "/a",
          copy: "/a",
          scope: { kind: "user" },
          automatic: true,
          load: { state: "loaded" },
          findings: [{ rule, effect: "limits", line: null, message: rule }],
          locked: null,
        },
      ],
      switch: { state: "on" },
    },
  ],
});

const scan = (skills: Skill[]): Scan => ({ agents: [], unsupported: [], copies: [], servers: [], problems: [], skills });

test("a problem with a repair is shown once", () => {
  const found = issues(scan([broken("pay", "codex", "missing-command")]), null, [fix({})]);
  expect(found.map((i) => i.title)).toEqual(["repair"]);
});

test("a problem stays when the repair covers only a part of it", () => {
  const pay = broken("pay", "codex", "missing-command");
  const other = issues(scan([pay, broken("ship", "codex", "missing-command")]), null, [fix({})]);
  expect(other.map((i) => i.key)).toEqual(["missing-command-stripe", "missing-command"]);
  const elsewhere = issues(scan([pay, broken("pay", "grok", "missing-command")]), null, [fix({})]);
  expect(elsewhere).toHaveLength(2);
});

test("the list narrows by agent, by repair and by text", () => {
  const [safe, stuck, none] = [
    issues(scan([]), null, [fix({ title: "Link the rules" })])[0]!,
    issues(scan([]), null, [fix({ id: "broken-links", title: "Broken", agents: ["grok"], error: "managed" })])[0]!,
    issues(scan([broken("ship", "grok", "long-text")]), null, [])[0]!,
  ];
  const all = [safe, stuck, none];
  expect(narrow(all, "grok", "all").map((i) => i.title)).toEqual(["Broken", none.title]);
  expect(narrow(all, null, "repair").map((i) => i.title)).toEqual(["Link the rules"]);
  expect(narrow(all, null, "none")).toEqual([stuck, none]);
  expect(narrow(all, null, "all", "SHIP")).toEqual([none]);
  expect(narrow(all, null, "all", "pay")).toEqual([safe, stuck]);
});

test("each label says what it means", () => {
  const look = issues(scan([]), null, [fix({ mode: "review" })])[0]!;
  expect(wayOut(look)).toBe("Look first");
  expect(wayOutWhy(look)).toContain("Read the lines that change");
  expect(WAYS.map(([label]) => label)).toContain("Safe to apply");
});

test("only a safe repair without an error is made with the others", () => {
  const [safe, look, you, stuck] = [
    fix({}),
    fix({ mode: "review" }),
    fix({ mode: "by_you", command: "brew install x" }),
    fix({ error: "it belongs to the installer" }),
  ].map((f) => issues(scan([]), null, [f])[0]!);
  expect([safe, look, you, stuck].map((i) => isSafe(i!))).toEqual([true, false, false, false]);
  expect([safe, look, you, stuck].map((i) => canApply(i!))).toEqual([true, true, false, false]);
});
