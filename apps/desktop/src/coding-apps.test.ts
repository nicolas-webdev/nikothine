import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { CodingApps } from "./coding-apps";
import type { Agent, AgentId, Scan } from "./types";

const mode = vi.hoisted(() => ({ remote: false }));
vi.mock("./api", () => ({
  desktop: true,
  useMachine: () => ({ api: {}, destination: mode.remote ? { host: "other", port: null } : null }),
}));

const agent = (id: AgentId): Agent => ({
  id, name: id, version: null, binary: null, roots: [], note: null, answers: false,
});
const scan: Scan = {
  agents: [agent("codex"), agent("fx")], unsupported: [], skills: [], copies: [], problems: [], servers: [],
};
const clients: Scan["clients"] = [{ id: "t3_code", installed: true }, { id: "orca", installed: false }];
const render = (props: { scan: Scan; all?: boolean }) => renderToStaticMarkup(createElement(CodingApps, props));

test("only apps found on this machine are shown unasked", () => {
  expect(render({ scan })).toBe("");
  const one = render({ scan: { ...scan, clients: [{ id: "orca", installed: true }] } });
  expect(one).toContain("Orca");
  expect(one).not.toContain("T3 Code");
  expect(one).not.toContain('href="#/agents/fx"');
  expect(one).not.toContain('alt="" width');
});

test("the full apps guide opens on request and avoids treating apps as agents", () => {
  const guide = render({ scan, all: true });
  expect(guide).toContain("T3 Code");
  expect(guide).toContain("Orca");
  expect(guide).toContain('href="#/agents/codex"');
  expect(guide).toContain('href="#/agents/fx"');
  expect(guide).toContain("· T3 Code");
  expect(guide).not.toContain("Open T3 Code");
  expect(render({ scan: { ...scan, agents: [] }, all: true })).toContain("No supported agent configuration");
});

test("only a verified local app gets an Open action, even if the other app left data", () => {
  const local = render({ scan: { ...scan, clients } });
  expect(local).toContain("Open T3 Code");
  expect(local).toContain("Data folder found");
  expect(local).not.toContain("Open Orca");
  mode.remote = true;
  try {
    expect(render({ scan: { ...scan, clients } })).not.toContain("Open T3 Code");
  } finally {
    mode.remote = false;
  }
});
