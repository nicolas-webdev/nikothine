import { expect, test } from "vitest";
import { candidateOf, fits, readOnly, sorted, stateText, statesOf } from "./mcp-list";
import type { AgentId, Server, ServerPlace } from "./types";

const place = (agent: AgentId, on: boolean | null, more: Partial<ServerPlace> = {}): ServerPlace => ({
  agent, name: "linear", path: "/x", from: { kind: "settings" }, on, editable: true, login: null, ...more,
});

const server = (more: Partial<Server>): Server => ({
  name: "linear", target: "https://mcp.linear.app/mcp", remote: true, needs: [], places: [], add: [], share: null, zapier: false, identity_hash: "test", ...more,
});

const all: AgentId[] = ["claude_code", "codex", "grok", "fx"];

test("the state of each agent reads as one line", () => {
  const linear = server({ places: [place("claude_code", true), place("codex", false), place("grok", null)] });
  expect(stateText(statesOf(linear, all))).toBe("On in Claude Code · off in Codex · unknown in Grok Build");
  expect(stateText(statesOf(server({ places: [place("codex", false)] }), all))).toBe("Off in Codex");
  expect(stateText(statesOf(server({}), all))).toBe("In no agent");
});

test("search looks at names, addresses and agents, and the filters narrow it", () => {
  const linear = server({ places: [place("codex", false)] });
  const brave = server({ name: "brave", target: "npx", remote: false, needs: ["BRAVE_API_KEY"], places: [place("grok", true)] });
  expect(fits(linear, "LINEAR.app", "all")).toBe(true);
  expect(fits(linear, "codex", "all")).toBe(true);
  expect(fits(brave, "codex", "all")).toBe(false);
  expect([linear, brave].filter((s) => fits(s, "", "off")).map((s) => s.name)).toEqual(["linear"]);
  expect([linear, brave].filter((s) => fits(s, "", "key")).map((s) => s.name)).toEqual(["brave"]);
});

test("servers sort by name, or by how many agents have them", () => {
  const a = server({ name: "a", places: [place("codex", true)] });
  const b = server({ name: "b", places: [place("codex", true), place("grok", true), place("grok", false)] });
  expect(sorted([b, a], "name").map((s) => s.name)).toEqual(["a", "b"]);
  expect(sorted([a, b], "agents").map((s) => s.name)).toEqual(["b", "a"]);
});

test("the shared setup becomes something to add, and an entry that may hold a key does not", () => {
  const share = JSON.stringify({ mcpServers: { context7: { command: "npx", args: ["-y", "@upstash/context7-mcp"] } } });
  expect(candidateOf(server({ name: "context7", share }))).toEqual({
    name: "context7", target: { kind: "program", command: ["npx", "-y", "@upstash/context7-mcp"] }, needs: [],
  });
  expect(candidateOf(server({ share: null }))).toBeNull();
});

test("a read-only entry says where to change it", () => {
  expect(readOnly(place("claude_code", true, { from: { kind: "plugin", name: "tools" } }))).toContain("plugin tools");
  expect(readOnly(place("grok", true, { from: { kind: "other_app" } }))).toContain("another app");
  expect(readOnly(place("grok", null))).toContain("do not say");
});
