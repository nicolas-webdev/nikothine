// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { App } from "./app";
import type { Agent, HomeScan } from "./types";

const invoke = vi.hoisted(() => vi.fn().mockResolvedValue(1));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

const agent = (id: Agent["id"], name: string): Agent => ({
  id, name, binary: null, version: null, roots: [], note: null, answers: false,
});
const found: HomeScan = {
  home: "/fixture", environments: true, comparison: false, installs: true, batch_changes: true,
  scan: {
    agents: [agent("claude_code", "Claude Code"), agent("codex", "Codex")],
    skills: [], copies: [], servers: [], unsupported: [], problems: [],
  },
};

let root: Root;
let host: HTMLDivElement;

function mount() {
  root = createRoot(host);
  return act(async () => { root.render(<App />); });
}

function button(label: string) {
  const control = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!control) throw new Error(`Missing button: ${label}`);
  return control;
}

function expectHome() {
  expect(location.hash).toBe("#/");
  expect(document.title).toBe("Home · nikothine");
  expect(host.querySelector("main h1")?.textContent).toBe("Everything looks good");
  expect(host.textContent).not.toContain("Welcome to nikothine");
}

describe("first-run onboarding:", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    localStorage.clear();
    history.replaceState(null, "", "#/");
    host = document.createElement("div");
    document.body.append(host);
    invoke.mockReset();
    invoke.mockImplementation(async (command, args) => {
      if (command === "watch_machines" || command === "show_status") return;
      if (command === "ask_machine") {
        switch (args.request.op) {
          case "scan": return found;
          case "instructions": return { folder: null, agents: [], project: [] };
          case "repairs": return { fixes: [], history: [] };
          case "usage": return { agents: [], unread: [] };
          case "ignored": return [];
          case "cloud_connection": return { repo: null };
          case "resources": return null;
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

  test("first launch shows onboarding", async () => {
    await mount();
    expect(host.querySelector("h1")?.textContent).toBe("Welcome to nikothine");
    expect(host.textContent).toContain("read-only");
    expect(button("Skip").disabled).toBe(false);
    expect(button("Continue").disabled).toBe(false);
  });

  test("detected agents appear", async () => {
    await mount();
    const names = [...host.querySelectorAll("section li")].map((item) => item.textContent);
    expect(names).toEqual(["Claude Code", "Codex"]);
  });

  test.each(["Continue", "Skip"])("finishing and skipping both open Home (%s)", async (label) => {
    await mount();
    await act(async () => { button(label).click(); });
    expectHome();
  });

  test("skipping keeps a requested link", async () => {
    history.replaceState(null, "", "#/activity?from=link");
    await mount();
    await act(async () => { button("Skip").click(); });
    expect(location.hash).toBe("#/activity?from=link");
    expect(document.title).toBe("History · nikothine");
  });

  test("finishing with Home leaves a requested link", async () => {
    history.replaceState(null, "", "#/settings");
    await mount();
    await act(async () => { button("Continue").click(); });
    expectHome();
  });

  test("the next steps open their own pages", async () => {
    await mount();
    const select = host.querySelector("select")!;
    expect([...select.options].map((o) => [o.textContent, o.value])).toEqual([
      ["See an overview of this Mac", "#/"],
      ["Add a skill", "#/discover/skills"],
      ["Save current skills as a profile", "#/profiles/new?from=current"],
      ["Connect another machine", "#/machines"],
    ]);
    await act(async () => {
      select.value = "#/machines";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => { button("Continue").click(); });
    expect(location.hash).toBe("#/machines");
  });

  test.each(["Continue", "Skip"])("onboarding does not reopen after choosing %s", async (label) => {
    await mount();
    await act(async () => { button(label).click(); });
    await act(async () => { root.unmount(); });
    await mount();
    expectHome();
  });

  test("opening onboarding does not install, change agent files, or sign in", async () => {
    localStorage.setItem("monitor-enabled", "yes");
    localStorage.setItem("monitor-approval", '{"id":"repair","stamp":"approved"}');
    await mount();
    expect(invoke.mock.calls).toEqual([["ask_machine", { session: 1, request: { op: "scan" } }]]);
    expect(localStorage.length).toBe(2);
    expect(localStorage.getItem("monitor-enabled")).toBe("yes");
    expect(localStorage.getItem("monitor-approval")).toBe('{"id":"repair","stamp":"approved"}');
  });

  test("skip works while the scan is pending", async () => {
    invoke.mockImplementationOnce(() => new Promise(() => {}));
    await mount();
    expect(host.textContent).toContain("Scanning this Mac…");
    expect(button("Continue").disabled).toBe(true);
    await act(async () => { button("Skip").click(); });
    expectHome();
  });

  test("an empty or failed scan still lets you finish", async () => {
    invoke.mockResolvedValueOnce({ ...found, scan: { ...found.scan, agents: [] } });
    await mount();
    expect(host.textContent).toContain("No agents detected.");
    expect([...host.querySelectorAll<HTMLOptionElement>('select[aria-describedby="start-about"] option')].map((o) => o.value)).toEqual(["#/", "#/machines"]);
    await act(async () => { root.unmount(); });
    invoke.mockRejectedValueOnce(new Error("No home folder"));
    await mount();
    expect(host.textContent).toContain("Could not scan this Mac.");
    await act(async () => { button("Continue").click(); });
    expectHome();
  });
});
