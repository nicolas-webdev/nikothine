import { expect, test } from "vitest";
import { filterProfileSkills, profileActions, turnPreview, turnTargets, wouldEmpty } from "./profile-actions";
import type { Agent, AgentId, Entry, Scan, Skill, Switch, Turned } from "./types";

function skill(name: string, state: Switch["state"], loaded = state === "on"): Skill {
  const entry: Entry = {
    call_name: name, path: name, copy: null, scope: { kind: "user" },
    automatic: true, findings: [], locked: null,
    load: loaded ? { state: "loaded" } : { state: "off", reason: { kind: "disabled", setting: "test" } },
  };
  return { name, cells: [{
    agent: "codex", colour: loaded ? "green" : "gray", entries: [entry],
    switch: state === "none" ? { state, why: "No switch" } : { state },
  }] };
}

const outside = skill("elsewhere", "on");
const none = { on: false, off: false, only: false };

test("the missing count is independent of the query and excludes installed skills that are off", () => {
  const names = ["review-code", "review-text", "write-code"];
  const skills = [skill("review-code", "off")];
  expect(filterProfileSkills(skills, names, "REVIEW", true)).toMatchObject({ shown: ["review-text"], missing: 2 });
  expect(filterProfileSkills(skills, names, " code review ", true).shown).toEqual([]);
  expect(filterProfileSkills(skills, names, " code review ", false).shown).toEqual(["review-code"]);
  expect(filterProfileSkills(names.map((name) => skill(name, "on")), names, "", true).shown).toEqual(names);
});

test("Use only never strips an agent whose profile is empty, missing or unable to load", () => {
  const skills = [outside, skill("unavailable", "none")];
  for (const names of [[], ["unknown"], ["unavailable"]]) {
    expect(profileActions(skills, new Set(names), "codex").can).toEqual(none);
  }
  expect(profileActions(skills, new Set(["elsewhere"]), "grok").can).toEqual(none);
});

test("only meaningful actions are available, and multiple copies count once", () => {
  const names = new Set(["writing", "missing"]);
  const writing = skill("writing", "on");
  writing.cells[0]!.entries.push(...writing.cells[0]!.entries);
  expect(profileActions([writing], names, "codex")).toMatchObject({
    here: 1, loaded: 1, can: { on: false, off: true, only: false },
  });
  expect(profileActions([writing, outside], names, "codex").can.only).toBe(true);
  expect(profileActions([skill("writing", "off")], names, "codex").can).toEqual({
    on: true, off: false, only: true,
  });
  expect(profileActions([skill("writing", "none", true)], names, "codex")).toMatchObject({
    can: none, why: "No switch",
  });
});

test("the agent disclosure separates loaded, inactive and absent skills, even for read-only copies", () => {
  const skills = [skill("active", "none", true), skill("disabled", "off"), skill("broken", "none"), outside];
  const names = new Set(["disabled", "absent", "broken", "active"]);
  expect(profileActions(skills, names, "codex")).toMatchObject({
    present: ["active"], inactive: ["disabled", "broken"], absent: ["absent"], here: 3, loaded: 1,
  });
  expect(profileActions(skills, names, "grok").absent).toEqual([...names]);
});

test("selected targets can shrink on rescan, but never grow to include an unselected agent", () => {
  const agent = (id: AgentId): Agent => ({ id, name: id, version: null, binary: null, roots: [], note: null, answers: false });
  const agents = [agent("codex"), agent("grok"), agent("open_code")];
  const example = skill("writing", "off");
  example.cells = agents.map(({ id }) => ({ ...example.cells[0]!, agent: id }));
  const scan: Scan = { agents, skills: [example], copies: [], servers: [], unsupported: [], problems: [] };
  const selected: AgentId[] = ["codex", "grok"];
  expect(turnTargets(scan, ["writing"], selected, "on")).toEqual(selected);
  expect(turnTargets(scan, ["writing"], selected, "off")).toEqual([]);
  example.cells.splice(0, 1);
  expect(turnTargets(scan, ["writing"], selected, "only")).toEqual(["grok"]);
  expect(turnTargets(scan, [], selected, "only")).toEqual([]);
  expect(turnTargets(scan, ["writing"], [], "on")).toEqual([]);
});

const empty: Turned = {
  title: "Writing", plan: { edits: [], steps: [], refused: [], stamp: "" },
  skipped: [], turned_on: 0, turned_off: 0,
};

test("an unavailable change is distinguished from a profile already in effect", () => {
  expect(turnPreview(empty, "on").summary).toContain("already set");
  const skipped = { ...empty, skipped: [{ why: "Missing", skills: ["writing"] }] };
  const refused = { ...empty, plan: { ...empty.plan, refused: ["Read only"] } };
  for (const result of [skipped, refused]) {
    expect(turnPreview(result, "on")).toMatchObject({ limited: true, summary: expect.stringContaining("skipped") });
  }
});

test("the preview names affected agents and counts each outside skill once", () => {
  const result: Turned = {
    ...empty, turned_on: 1, turned_off: 1,
    plan: {
      ...empty.plan, edits: [{ path: "/test", what: { kind: "edit" }, lines: [] }],
      steps: [
        { do: "switch", skill: "writing", agent: "codex", on: true },
        { do: "switch", skill: "other", agent: "codex", on: false },
        { do: "switch", skill: "other", agent: "grok", on: false },
      ],
    },
  };
  expect(turnPreview(result, "only")).toMatchObject({
    agents: ["codex", "grok"], outside: ["other"], summary: expect.stringContaining("1 skill outside this profile"),
  });
  const preview = turnPreview(result, "only");
  expect(preview.byAgent.get("codex")).toEqual({ on: ["writing"], off: ["other"] });
  expect(preview.byAgent.get("grok")).toEqual({ on: [], off: ["other"] });
  expect(turnPreview(empty, "on").byAgent.size).toBe(0);
});

test("a refused enabling step cannot leave Use only turning off everything else", () => {
  const preview = turnPreview({
    ...empty,
    turned_off: 1,
    plan: {
      stamp: "preview", refused: ["writing cannot be enabled"],
      steps: [{ do: "switch", skill: outside.name, agent: "codex", on: false }],
      edits: [{ path: "/test", what: { kind: "edit" }, lines: [] }],
    },
  }, "only");
  expect(wouldEmpty([outside, skill("writing", "off")], ["writing"], preview)).toEqual(["codex"]);
  expect(wouldEmpty([outside, skill("writing", "on")], ["writing"], preview)).toEqual([]);
});
