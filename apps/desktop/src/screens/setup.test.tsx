// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { savePreference } from "../library";
import { Setup } from "./setup";

const host = document.createElement("div");
const root = createRoot(host);
const item = { kind: "instructions" } as const;
let masters: object[] = [];
const api = {
  profiles: async () => [], library: async () => masters, checkLibrary: async () => [{ state: "missing" }],
} as unknown as Api;
const data = {
  home: "/fixture", changes: { busy: false },
  scan: { agents: [{ id: "codex", name: "Codex" }, { id: "grok", name: "Grok Build" }], skills: [], servers: [], copies: [], problems: [] },
} as unknown as Data;
const show = async (hash: string) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  location.hash = hash;
  await act(async () => { root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}><Setup data={data} /></MachineContext.Provider>); });
};
const buttons = () => [...host.querySelectorAll("button")].map(b => b.textContent);
afterEach(() => { act(() => root.render(null)); localStorage.clear(); masters = []; vi.unstubAllGlobals(); });

test("Snapshots says what it keeps and offers a choice instead of an empty review", async () => {
  await show("#/setup");
  expect(host.querySelector("h1")?.textContent).toBe("Snapshots");
  expect(host.textContent).toContain("not a backup of your files");
  expect(host.textContent).not.toMatch(/Setups|Review sync|Set up a machine/);
  expect(host.querySelector('a[href="#/sync/machines"]')?.textContent).toBe("Copy files between machines…");
  expect(host.textContent).toContain("Choose an agent to match instead.");
  expect(buttons()).not.toContain("Review changes");
  const select = host.querySelector("select")!;
  await act(async () => { select.value = "acodex"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(buttons()).toContain("Review changes");
});

test("a missing Library copy can still be reviewed from the current switches", async () => {
  masters = [{ item, digest: "1", upstream: null }];
  savePreference("This Mac", { item, agent: "codex" }, { mode: "assigned", baseline: null });
  await show("#/setup");
  expect(buttons()).toContain("Review changes");
});

test("#/setup?save=1 opens the name field", async () => {
  await show("#/setup?save=1");
  expect(host.querySelector('input[aria-label="Snapshot name"]')).not.toBeNull();
});

test("a snapshot offers agents that this machine does not have", async () => {
  localStorage.setItem("named-setups-v1", JSON.stringify([{ name: "Remote", source: "mini", at: 5, masters: [], servers: [],
    skills: [{ agent: "open_code", skill: "notes", on: true }] }]));
  await show("#/setup");
  expect(host.textContent).not.toContain("OpenCode");
  const select = host.querySelector("select")!;
  await act(async () => { select.value = "s5"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.textContent).toContain("OpenCode not on This Mac");
  expect(host.textContent).toContain("1 skill switch");
});
