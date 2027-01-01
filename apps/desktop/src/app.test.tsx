// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App, type Data } from "./app";
import type { Agent, Fix, Receipt } from "./types";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(1));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("./self-update", () => ({ UpdateNotice: () => <p id="update">Update ready</p> }));
vi.mock("./screens/settings", () => ({ SettingsScreen: () => <h1>Settings stand-in</h1> }));
vi.mock("./screens/agents", () => ({
  Agents: () => <h1>Agents stand-in</h1>,
  AgentPage: ({ changes }: Data) => (
    <>
      <button onClick={() => void changes.perform(async () => receipt("r9", "mcp-server"))}>Change</button>
      <button onClick={() => void changes.perform(async () => { throw new Error("refused"); })}>Fail</button>
    </>
  ),
}));

const agent: Agent = { id: "codex", name: "Codex", binary: "/bin/codex", version: null, roots: [], note: null, answers: false };
const fix = (id: string, mode: Fix["mode"] = "review"): Fix => ({
  id, effect: "limits", title: `Problem ${id}`, why: "Because.", agents: ["codex"], skills: ["notes"], tokens: null,
  action: "Mend it", note: null, mode, command: null, edits: [], stamp: "s", error: null,
});
const receipt = (id: string, of: string): Receipt => ({ id, fix: of, skill: null, title: `Did ${of}`, at: 100, undone: false, files: [] });

let world: { agents: Agent[]; fixes: Fix[]; history: Receipt[]; restored: Fix[]; managed?: boolean };
const managed = {
  copies: [{ id: "/plugin/m", owner: { kind: "plugin", name: "docs" } }],
  skills: [{ name: "m", cells: [{ agent: "codex", colour: "amber", entries: [{ path: "/plugin/m", copy: "/plugin/m", scope: { kind: "user" }, load: { state: "loaded" },
    findings: [{ rule: "long-text", effect: "limits", line: null, message: "Too long" }] }] }] }],
};
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem("onboarding-dismissed", "yes");
  world = { agents: [agent], fixes: [], history: [], restored: [] };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  invoke.mockReset();
  invoke.mockImplementation(async (command, args) => {
    if (command === "watch_machines" || command === "show_status") return;
    if (command === "ask_machine") {
      switch (args.request.op) {
        case "scan": return { home: "/fixture", comparison: false, batch_changes: true, scan: { agents: world.agents, skills: [], copies: [], servers: [], unsupported: [], problems: [], ...(world.managed ? managed : {}) } };
        case "instructions": return { folder: null, agents: [], project: [] };
        case "repairs": return { fixes: world.fixes, history: world.history };
        case "usage": return { agents: [], unread: [] };
        case "ignored": return [];
        case "cloud_connection": return { repo: null };
        case "resources": return null;
        case "undo": {
          const done = { ...world.history.find((r) => r.id === args.request.id)!, undone: true };
          world.history = [done];
          world.fixes = world.restored;
          return done;
        }
      }
    }
    throw new Error(`Unexpected command: ${command}`);
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { await vi.dynamicImportSettled(); await new Promise((r) => setTimeout(r, 10)); });
async function open(hash: string) {
  history.replaceState(null, "", hash);
  await act(async () => { root.render(<App />); });
  await settle();
  await settle();
}
const titles = () => [...host.querySelectorAll("main h1")].map((h) => h.textContent);
const sidebar = () => host.querySelector('nav[aria-label="Sidebar"]')!;
const tabs = () => host.querySelector("[data-section-tabs]");
const current = (scope: Element | null) => scope?.querySelector('[aria-current="page"]')?.getAttribute("href");
async function click(label: string) {
  const control = [...host.querySelectorAll("button")].find((b) => b.textContent === label);
  expect(control, label).toBeDefined();
  await act(async () => { control!.click(); });
  await settle();
}

test("the sidebar has five sections, the update notice and Settings", async () => {
  await open("#/");
  const links = [...sidebar().querySelectorAll("a")].map((a) => a.getAttribute("href"));
  expect(links.slice(0, 5)).toEqual(["#/", "#/agents", "#/profiles", "#/sync", "#/activity"]);
  expect(links.at(-1)).toBe("#/settings");
  expect(links).not.toContain("#/agents/codex");
  expect(sidebar().querySelector("#update")!.parentElement!.nextElementSibling!.tagName).toBe("FOOTER");
  expect(tabs()).toBeNull();
  expect(titles()).toEqual(["Everything looks good"]);
});

test("Home shows at most three problems and one main action", async () => {
  world.fixes = ["a", "b", "c", "d", "e"].map((id) => fix(id));
  await open("#/");
  expect(titles()).toEqual(["5 problems to fix"]);
  const main = host.querySelector("main")!;
  expect(main.querySelectorAll('a[href^="#/repair/"]')).toHaveLength(3);
  expect([...main.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Review problems"]);
  expect(main.textContent).toContain("2 more");
  expect([...main.querySelectorAll('nav[aria-label="Common tasks"] a')].map((a) => a.textContent))
    .toEqual(["Add a skill", "Connect an MCP server", "Save current as Profile"]);
  expect(main.textContent).not.toMatch(/Fix with|Library|Recently fixed|Review sync/);
  const activity = sidebar().querySelector('a[href="#/repair"]')!;
  expect(activity.textContent).toContain("5 open problems");
});

test("warnings only authors can solve stay out of the counts", async () => {
  world.managed = true;
  await open("#/");
  expect(titles()).toEqual(["Everything looks good"]);
  const activity = sidebar().querySelector('a[href="#/activity"]')!;
  expect(activity.textContent).toBe("Activity");
  expect(host.querySelector('main a[href="#/repair"]')!.textContent).toBe("1 warning for skill authors");
  expect(host.querySelector('main a[href^="#/repair/"]')).toBeNull();
  expect(host.querySelector('section[aria-label="Agents"]')!.textContent).toContain("No open problems");
  expect(invoke.mock.calls.filter(([c]) => c === "show_status").at(-1)![1]).toMatchObject({ mark: "ok", count: null });
  await act(async () => { location.hash = "#/repair"; });
  await settle();
  await settle();
  const main = host.querySelector("main")!.textContent;
  expect(main).toContain("There is nothing to repair");
  expect(main).toContain("Warnings for skill authors");
  expect(main).not.toContain("1 open problem");
});

test("returning to the window reads again and updates the menu bar", async () => {
  await open("#/");
  const scans = () => invoke.mock.calls.filter(([, a]) => a?.request?.op === "scan").length;
  const first = scans();
  const focus = async () => { await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle(); };
  world.fixes = [fix("a")];
  await focus();
  expect(scans()).toBe(first);
  const clock = vi.spyOn(Date, "now");
  const start = Date.now();
  try {
    clock.mockReturnValue(start + 60_000);
    await focus();
    expect(scans()).toBe(first + 1);
    expect(titles()).toEqual(["1 problem to fix"]);
    expect(invoke.mock.calls.filter(([c]) => c === "show_status").at(-1)![1]).toMatchObject({ count: "1" });
    world.fixes = [fix("a"), fix("b")];
    clock.mockReturnValue(start + 400_000);
    await act(async () => { window.dispatchEvent(new Event("refresh-tick")); });
    await settle();
    expect(titles()).toEqual(["2 problems to fix"]);
  } finally { clock.mockRestore(); }
});

test("Project setup stands alone under its tab", async () => {
  await open("#/project");
  expect(titles()).toEqual(["Project setup"]);
  expect(current(sidebar())).toBe("#/profiles");
  expect(current(tabs())).toBe("#/setup");
  expect(host.querySelector("main")!.contains(tabs())).toBe(false);
});

test("Settings opens without an agent", async () => {
  world.agents = [];
  await open("#/settings");
  expect(titles()).toEqual(["Settings stand-in"]);
});

test("an agent page reports changes and errors", async () => {
  await open("#/agents/codex");
  await click("Change");
  expect(host.textContent).toContain("Did mcp-server");
  expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Undo")).toBe(true);
  await click("Fail");
  expect(host.textContent).toContain("Nothing was changed: Error: refused.");
});

test("undoing a change that repaired nothing returns to History", async () => {
  world.history = [receipt("r1", "cloud")];
  await open("#/repair/r1");
  await click("Undo");
  expect(location.hash).toBe("#/activity");
  expect(host.textContent).not.toContain("This problem is gone");
});

test("undoing a repair returns to its problem", async () => {
  world.history = [receipt("r1", "a")];
  world.restored = [fix("a")];
  await open("#/repair/r1");
  await click("Undo");
  expect(location.hash).toBe("#/repair/a");
});

test("the problem list holds the shared prompt and flagged plugins", async () => {
  world.fixes = [fix("older-plugin-x"), fix("b")];
  await open("#/repair");
  expect(titles()).toEqual(["Problems"]);
  expect(host.querySelector("main")!.textContent).toContain("Fix with Codex");
  expect(host.querySelector("main")!.textContent).toContain("Flagged plugins");
});

test("one problem leads back, forward and to the map", async () => {
  world.fixes = [fix("a", "automatic"), fix("b"), fix("c")];
  await open("#/repair/b");
  const steps = host.querySelector('nav[aria-label="Problem navigation"]')!;
  expect(steps.querySelector("a")!.getAttribute("href")).toBe("#/repair");
  expect(steps.textContent).toContain("2 of 3");
  expect(host.textContent).toContain("Apply 1 safe repair");
  expect(host.textContent).not.toContain("Apply all 1");
  expect(host.querySelector('a[href="#/skills?problem=b&view=map"]')).not.toBeNull();
  await click("Previous");
  expect(location.hash).toBe("#/repair/a");
  await click("Next");
  expect(location.hash).toBe("#/repair/b");
});
