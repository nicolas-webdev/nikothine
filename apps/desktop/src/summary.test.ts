import { expect, test } from "vitest";
import { link, parse } from "./route";
import { type Filter, matches, problems, usesOf } from "./summary";
import type { Colour, Entry, Finding, Scan, Skill, Usage } from "./types";

const finding = (rule: string, effect: Finding["effect"] = "limits"): Finding => ({
  rule,
  effect,
  line: null,
  message: rule,
});

const entry = (findings: Finding[] = [], load: Entry["load"] = { state: "loaded" }): Entry => ({
  call_name: "a",
  path: "/a",
  copy: "/a",
  scope: { kind: "user" },
  automatic: true,
  load,
  findings,
  locked: null,
});

const skill = (name: string, codex: Entry[], colour: Colour = "green"): Skill => ({
  name,
  cells: [
    { agent: "codex", colour, entries: codex, switch: { state: "on" } },
    { agent: "antigravity", colour: "gray", entries: [], switch: { state: "none", why: "" } },
  ],
});

const scan = (skills: Skill[]): Scan => ({ agents: [], unsupported: [], copies: [], servers: [], problems: [], skills });

const ALL: Filter = { text: "", colour: null, only: null, agent: null };

test("problems start with what is blocked, then go by the number of skills", () => {
  const found = problems(
    scan([
      skill("one", [entry([finding("long-text")])], "amber"),
      skill("two", [entry([finding("foreign-folder")])], "amber"),
      skill("three", [entry([finding("foreign-folder")]), entry([finding("foreign-folder")])], "amber"),
      skill("four", [entry([finding("missing-server", "blocks"), finding("missing-server", "blocks")])], "red"),
      skill("has a good copy too", [entry([finding("long-text")]), entry()]),
    ]),
    null,
  );
  expect(found.map((p) => p.title)).toEqual([
    "1 skill needs a server that is not set up",
    "2 skills use the folder of another agent",
    "1 skill is longer than its agent reads",
  ]);
});

test("the filter behind a problem finds the same skills", () => {
  const gone = entry([], { state: "off", reason: { kind: "broken_link", target: "/x" } });
  const skills = [skill("one", [gone], "gray"), skill("two", [entry()])];
  const [problem] = problems(scan(skills), null);
  expect(skills.filter((s) => matches(s, { ...ALL, only: problem!.cells })).map((s) => s.name)).toEqual(["one"]);
  expect(matches(skills[0]!, { ...ALL, agent: "codex" })).toBe(false);
});

test("a count that cannot be measured is unknown and not 0", () => {
  const usage: Usage = {
    unread: [],
    agents: [
      { agent: "codex", label: "inferred", skills: { used: { uses: 2, typed: 1, last_used: 9 } } },
      { agent: "antigravity", label: "unknown", skills: {} },
    ],
  };
  expect(usesOf(skill("used", [entry()]), usage)).toEqual({ count: 3, inferred: true, last: 9, atLeast: false });
  expect(usesOf(skill("idle", [entry()]), usage)?.count).toBe(0);
  const elsewhere = skill("elsewhere", []);
  elsewhere.cells[1]!.entries = [entry()];
  expect(usesOf(elsewhere, usage)).toBeNull();
  // Loaded in both: 3 is only a lower limit, and 0 says nothing.
  const both = (name: string) => {
    const made = skill(name, [entry()]);
    made.cells[1]!.entries = [entry()];
    return made;
  };
  expect(usesOf(both("used"), usage)?.atLeast).toBe(true);
  expect(usesOf(both("idle"), usage)).toBeNull();
});

test("a link keeps names with special characters", () => {
  const route = parse(link(["skills", "a/b c"], { q: "x&y", state: null }));
  expect(route.path).toEqual(["skills", "a/b c"]);
  expect([...route.query]).toEqual([["q", "x&y"]]);
});

test("an agent without any recorded use has unknown counts", () => {
  const usage: Usage = { unread: [], agents: [{ agent: "codex", label: "exact", skills: {} }] };
  expect(usesOf(skill("idle", [entry()]), usage)).toBeNull();
});
