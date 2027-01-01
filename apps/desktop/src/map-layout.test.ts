import { describe, expect, it } from "vitest";
import { explainCell, mapCellKind, mapGroups, skillBand } from "./map-layout";
import type { AgentId, Cell, Entry, Scan, Skill, SkillCopy } from "./types";

const AGENTS: AgentId[] = ["claude_code", "codex", "grok", "open_code", "antigravity", "fx"];

function makeCopy(
  id: string,
  owner: SkillCopy["owner"],
  opts: { repo?: string | null; marketplace?: string | null; disable_model_invocation?: boolean } = {},
): SkillCopy {
  return {
    id,
    hash: "abc",
    manifest: {
      name: id,
      description: "desc",
      fields: [],
      disable_model_invocation: opts.disable_model_invocation ?? false,
      error: null,
    },
    owner,
    origin: {
      repo: opts.repo ?? null,
      claimed: false,
      marketplace: opts.marketplace ?? null,
      maker: null,
    },
  };
}

function makeSkill(name: string, present: Partial<Record<AgentId, Entry[]>>): Skill {
  const cells: Cell[] = AGENTS.map((agent) => {
    const entries = present[agent] ?? [];
    const loaded = entries.some((e) => e.load.state === "loaded");
    return {
      agent,
      colour: loaded ? "green" : "gray",
      entries,
      switch: { state: "none", why: "" },
    };
  });
  return { name, cells };
}

function entry(copy: string, scope: Entry["scope"], loaded = true): Entry {
  return {
    call_name: copy,
    path: `/home/u/${copy}`,
    copy,
    scope,
    automatic: true,
    load: loaded ? { state: "loaded" } : { state: "off", reason: { kind: "disabled", setting: "skills" } },
    findings: [],
    locked: null,
  };
}

describe("map-layout", () => {
  it("places shared skills before built-in and plugin groups, never mixing them", () => {
    const cShared = makeCopy("file-notes", { kind: "installer", name: "the installer" });
    const cBrowser = makeCopy("agent-browser", { kind: "skills_cli" }, { repo: "vercel-labs/agent-browser" });
    const cGrok = makeCopy("code-review", { kind: "agent", name: "grok" });
    const cCodex = makeCopy("openai-docs", { kind: "agent", name: "codex" });
    const cPlugin = makeCopy("align", { kind: "plugin", name: "team" }, { marketplace: "team-kit" });

    const sShared = makeSkill(
      "file-notes",
      Object.fromEntries(AGENTS.map((a) => [a, [entry("file-notes", { kind: "user" })]])),
    );
    const sBrowser = makeSkill(
      "agent-browser",
      Object.fromEntries(AGENTS.map((a) => [a, [entry("agent-browser", { kind: "user" })]])),
    );
    const sGrok = makeSkill("code-review", { grok: [entry("code-review", { kind: "bundled" })] });
    const sCodex = makeSkill("openai-docs", { codex: [entry("openai-docs", { kind: "bundled" })] });
    const sPlugin = makeSkill("align", {
      claude_code: [entry("align", { kind: "plugin", plugin: "team@team-kit" })],
      grok: [entry("align", { kind: "plugin", plugin: "team@team-kit" })],
    });

    const scan: Scan = {
      agents: AGENTS.map((id) => ({ id, name: id, binary: null, version: null, roots: [], note: null, answers: false })),
      unsupported: [],
      skills: [sGrok, sCodex, sPlugin, sShared, sBrowser],
      copies: [cShared, cBrowser, cGrok, cCodex, cPlugin],
      servers: [],
      problems: [],
    };
    const sources = new Map<string, string[]>([
      ["file-notes", ["the installer"]],
      ["agent-browser", ["vercel-labs/agent-browser"]],
      ["code-review", ["Grok Build"]],
      ["openai-docs", ["Codex"]],
      ["align", ["team-kit"]],
    ]);

    const grouped = mapGroups(scan, sources);
    expect(grouped.map((g) => [g.band, g.name, g.subtitle])).toEqual([
      ["shared", "the installer", "1 skill"],
      ["shared", "agent-browser", "1 skill"],
      ["agent", "Codex", "Built-in · 1"],
      ["agent", "Grok Build", "Built-in · 1"],
      ["agent", "team-kit", "Plugin · 1"],
    ]);
    expect(skillBand(sShared)).toBe("shared");
    expect(skillBand(sBrowser)).toBe("shared");
    expect(skillBand(sGrok)).toBe("agent");
    expect(skillBand(sPlugin)).toBe("agent");
  });

  it("distinguishes agent-only blanks, invoke-only skips, and real absent shared skills", () => {
    const copies = new Map<string, SkillCopy>([
      ["wrap-up", makeCopy("wrap-up", { kind: "installer", name: "the installer" }, { disable_model_invocation: true })],
      ["file-notes", makeCopy("file-notes", { kind: "installer", name: "the installer" })],
      ["code-review", makeCopy("code-review", { kind: "agent", name: "grok" })],
      ["align", makeCopy("align", { kind: "plugin", name: "team" }, { marketplace: "team-kit" })],
    ]);

    const wrapUp = makeSkill("wrap-up", {
      claude_code: [entry("wrap-up", { kind: "user" })],
      grok: [entry("wrap-up", { kind: "user" })],
      open_code: [entry("wrap-up", { kind: "user" })],
    });
    const missingShared = makeSkill("file-notes", {
      claude_code: [entry("file-notes", { kind: "user" })],
    });
    const grokBuiltin = makeSkill("code-review", {
      grok: [entry("code-review", { kind: "bundled" })],
    });
    const teamPlugin = makeSkill("align", {
      claude_code: [entry("align", { kind: "plugin", plugin: "team@team-kit" })],
      grok: [entry("align", { kind: "plugin", plugin: "team@team-kit" })],
    });

    const codexWrap = wrapUp.cells.find((c) => c.agent === "codex")!;
    const fxWrap = wrapUp.cells.find((c) => c.agent === "fx")!;
    const claudeWrap = wrapUp.cells.find((c) => c.agent === "claude_code")!;
    expect(mapCellKind(wrapUp, claudeWrap, "shared", copies)).toBe("green");
    expect(mapCellKind(wrapUp, codexWrap, "shared", copies)).toBe("skipped");
    expect(mapCellKind(wrapUp, fxWrap, "shared", copies)).toBe("skipped");
    expect(explainCell(wrapUp, codexWrap, "/home/u", copies)).toContain("skipped by design");
    expect(explainCell(wrapUp, codexWrap, "/home/u", copies)).toContain("disable-model-invocation");

    const codexMissing = missingShared.cells.find((c) => c.agent === "codex")!;
    expect(mapCellKind(missingShared, codexMissing, "shared", copies)).toBe("absent");
    expect(explainCell(missingShared, codexMissing, "/home/u", copies)).toContain("absent");

    const claudeGrok = grokBuiltin.cells.find((c) => c.agent === "claude_code")!;
    expect(mapCellKind(grokBuiltin, claudeGrok, "agent", copies)).toBe("not_applicable");
    expect(explainCell(grokBuiltin, claudeGrok, "/home/u", copies)).toBe(
      "code-review in Claude Code: not applicable. Built into Grok Build only",
    );

    const codexPlugin = teamPlugin.cells.find((c) => c.agent === "codex")!;
    expect(mapCellKind(teamPlugin, codexPlugin, "agent", copies)).toBe("not_applicable");
    expect(explainCell(teamPlugin, codexPlugin, "/home/u", copies)).toBe(
      "align in Codex: not installed here. Plugin from team-kit (Claude Code and Grok Build)",
    );
  });
});
