// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { parse } from "../route";
import { InstructionsScreen } from "./instructions";
import type { Scan, Usage } from "../types";
import { SkillMaintenance } from "./skill-maintenance";
import { Skills } from "./skills";

const host = document.createElement("div");
const root = createRoot(host);
const library = vi.fn(async () => [
  { item: { kind: "skill", name: "alpha" }, changed: true, error: null },
  { item: { kind: "skill", name: "beta" }, changed: false, error: "unavailable" },
]);
const api = { library } as unknown as Api;
const data = {
  scan: { skills: [], copies: [], agents: [] }, home: "/fixture", usage: null,
  instructions: {
    agents: [{ agent: "codex", tokens: 500, findings: [], files: [
      { path: "/fixture/AGENTS.md", target: "/fixture/AGENTS.md", load: { state: "loaded" }, tokens: 500,
        findings: [], owner: { kind: "unknown" }, reach: "every_project" },
    ] }],
    project: [],
  },
} as unknown as Data;

afterEach(() => {
  act(() => root.render(null));
  localStorage.clear();
  vi.unstubAllGlobals();
});
const click = (label: string) => act(async () => {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label);
  expect(button, label).toBeDefined();
  button!.click();
});

test("budget warnings persist per machine and can be cleared", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const show = (remote: boolean) => act(() => {
    root.render(
      <MachineContext.Provider value={{ session: 0, api, destination: remote ? { host: "peer", port: null } : null }}>
        <InstructionsScreen {...data} route={parse("#/instructions")} />
      </MachineContext.Provider>,
    );
  });
  const edit = (value: string) => act(() => {
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Codex token budget"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  show(false);
  await click("Set budget");
  edit("300");
  await click("Save");
  expect(host.textContent).toContain("200 over budget");
  expect(host.querySelector('[role="status"]')?.textContent).toContain("AGENTS.md");
  show(true);
  expect(host.textContent).not.toContain("over budget");
  show(false);
  expect(host.textContent).toContain("200 over budget");
  await click("Edit budget");
  edit("");
  await click("Clear");
  expect(host.textContent).not.toContain("over budget");
});

test("maintenance checks GitHub on demand and distinguishes failed checks from updates", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  act(() => {
    root.render(
      <MachineContext.Provider value={{ session: 0, api, destination: null }}>
        <Skills {...data} route={parse("#/skills?maintenance=1")} />
      </MachineContext.Provider>,
    );
  });
  expect(library).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Usage logs are unavailable");
  await click("Check for updates");
  expect(library).toHaveBeenCalledExactlyOnceWith({ op: "updates" });
  expect(host.textContent).toContain("alpha · New version available");
  expect(host.textContent).toContain("beta · Check failed");
  expect(host.querySelector("a")?.getAttribute("href")).toBe("#/library?item=skill%3Aalpha");
});

test("maintenance says when usage is unknown instead of calling skills unused", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const scan = { copies: [], agents: [], skills: [{ name: "notes", cells: ["codex", "grok"].map(agent => ({ agent, entries: [{ copy: null, load: { state: "loaded" } }] })) }] } as unknown as Scan;
  const show = (usage: Usage) => act(() => {
    root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}><SkillMaintenance scan={scan} usage={usage} back="#/skills" /></MachineContext.Provider>);
  });
  const grok = { agent: "grok" as const, label: "exact" as const, skills: {} };
  show({ agents: [{ agent: "codex", label: "exact", skills: {} }, grok], unread: [] });
  expect(host.textContent).toContain("Usage is unknown. No agent has recorded any skill use yet");
  expect(host.textContent).not.toContain("No recorded calls");
  show({ agents: [{ agent: "codex", label: "exact", skills: { other: { uses: 2, typed: 0, last_used: 1 } } }, grok], unread: [] });
  expect(host.textContent).toContain("Usage is unknown for Grok Build");
  expect(host.textContent?.match(/No recorded calls/g)).toHaveLength(1);
});
