import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { AgentInspection, differences, effective, Preferences, ProviderFolders } from "./agent-inspection";
import type { Instructions, Scan } from "./types";

vi.mock("./api", () => ({ desktop: false }));

test("each setting has its own winning file and override chain", () => {
  const view = renderToStaticMarkup(<Preferences rows={[
    { agent: "claude_code", source: "~/.claude/settings.json", model: "opus", channel: "stable" },
    { agent: "claude_code", source: "Project/.claude/settings.json", model: "sonnet", channel: null },
    { agent: "claude_code", source: "Project/.claude/settings.local.json", model: "haiku", channel: null },
  ]} />);
  expect(view).toContain("haiku</strong> · Project/.claude/settings.local.json");
  expect(view).toContain("Overrides sonnet from Project/.claude/settings.json");
  expect(view).toContain("Overrides opus from ~/.claude/settings.json");
  expect(view).toContain("stable</strong> · ~/.claude/settings.json");
});

test("folders are scoped to the client and distinguish standard from separate homes", () => {
  const view = renderToStaticMarkup(<ProviderFolders id="t3_code" providers={[
    { app: "t3_code", agent: "Claude Code", path: "~/.claude", standard: "~/.claude" },
    { app: "t3_code", agent: "Codex", path: "~/.work", standard: "~/.codex" },
    { app: "orca", agent: "Codex", path: "~/.other", standard: "~/.codex" },
  ]} />);
  expect(view).toContain("~/.claude (standard)");
  expect(view).toContain("~/.work (separate from ~/.codex)");
  expect(view).not.toContain("~/.other");
});

test("comparison uses resolved content, ignores off entries and preserves import order and uncertainty", () => {
  const loaded = { state: "loaded" };
  const off = { state: "off" };
  const scan = {
    skills: [{ cells: ["codex", "grok"].map((agent) => ({ agent, entries: [
      { path: agent, copy: agent, call_name: "test", automatic: true, load: loaded },
      { path: "off", load: off },
    ] })) }],
    copies: [{ id: "codex", hash: "same" }, { id: "grok", hash: "same" }],
    servers: [{ identity_hash: "abc", places: [
      { agent: "codex", name: "a", on: false }, { agent: "codex", name: "b", on: null },
    ] }],
  } as unknown as Scan;
  const instructions = { agents: [{ agent: "codex", files: [
    { path: "user", load: loaded, digest: "user" },
    { path: "shadowed", load: off },
    { path: "repo", load: loaded, digest: "repo", reach: "this_project", imported_by: "parent", on_demand: true },
  ] }] } as unknown as Instructions;
  const a = effective(scan, "codex", instructions);
  const b = effective(scan, "grok", instructions);
  expect(a.skills).toHaveLength(1);
  expect(a.skills[0]?.key).toEqual(b.skills[0]?.key);
  expect(a.files?.map((f) => f.path)).toEqual(["user", "repo"]);
  expect(a.files?.[1]?.label).toBe("Project · imported · on demand");
  expect(a.servers.map((s) => s.label)).toEqual(["b · unknown"]);
  expect(b.files).toBeUndefined();
});

test("reordered instructions and duplicate skill copies remain visible", () => {
  const a = { label: "a", path: "a", key: "a" };
  const b = { label: "b", path: "b", key: "b" };
  expect(differences([a, b], [b, a], true)).toEqual([true, true]);
  expect(differences([a, b], [b, a], false)).toEqual([false, false]);
  expect(differences([a, b, a], [b, a], false)).toEqual([false, false, true]);
});

test("the comparison labels project scope and separates read-only discoveries", () => {
  const scan = {
    agents: [{ id: "codex", name: "Codex" }, { id: "claude_code", name: "Claude Code" }],
    skills: [], servers: [], copies: [], problems: [],
  } as unknown as Scan;
  const folder = "/home/test/work";
  const view = renderToStaticMarkup(<AgentInspection scan={scan} home="/home/test" instructions={null} state={{
    local: true, busy: false, error: false, inspect: async () => {},
    result: {
      project: { folder, agents: [], project: [] },
      data: { folder, preferences: [], providers: [], skipped: [],
        extras: [{ name: "Gemini CLI", files: ["~/.gemini/settings.json"], binary: false }] },
    },
  }} />);
  expect(view).toContain("~/work");
  expect(view).toContain("Personal only");
  expect(view).toContain("Second agent");
  expect(view).toContain("Instructions in reading order unavailable");
  expect(view).toContain("Gemini CLI");
  expect(view).toContain("Read only");
  expect(view).not.toContain("Command found");
});
