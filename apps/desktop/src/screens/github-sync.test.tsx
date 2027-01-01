// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { GitHubSync } from "./github-sync";

test("Compare again refreshes the versions, and restoring says what applies at once", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const version = (id: string) => ({ id, about: `Version ${id}`, at: "2026-12-27T05:46:46Z" });
  const versions = vi.fn().mockRejectedValueOnce("offline").mockResolvedValueOnce([version("one")]).mockResolvedValue([version("two"), version("one")]);
  const api = { versions } as unknown as Api;
  const plan = { up: [], down: [], conflicts: [], left_out: [], edits: [], instructions: {}, mcp: {}, quiet: true, stamp: "s" };
  const cloud = { connection: { repo: "me/s", skills: false, instructions: false, inventory: null, last: 5, gh: true }, plan, error: null, busy: false, at: 0, waiting: 0, check: vi.fn(async () => {}), set: vi.fn() };
  const show = (next: object) => act(async () => {
    const data = { cloud: { ...cloud, ...next }, changes: {}, home: "/f", scan: { servers: [], problems: [], agents: [] } } as unknown as Data;
    root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}><GitHubSync {...data} /></MachineContext.Provider>);
  });
  const click = (label: string) => act(async () => { [...host.querySelectorAll("button")].find(b => b.textContent === label)!.click(); });
  try {
    await show({});
    expect(host.textContent).toContain("offline");
    await click("Compare again");
    expect(cloud.check).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("Version one");
    expect(host.textContent).not.toContain("offline");
    await show({ plan: { ...plan } });
    expect(host.textContent).toContain("Version two");
    await click("Go back to this");
    expect(host.textContent).toContain("Profiles and ignored problems on this Mac can change at once");
    expect(host.textContent).not.toContain("changes only after you review");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

test("without the GitHub CLI, sync explains how to get it and can check again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const cloud = { connection: { repo: null, gh: false }, plan: null, error: null, busy: false, at: 0, waiting: 0, check: vi.fn(async () => {}), set: vi.fn() };
  const data = { cloud, changes: {}, home: "/f", scan: { servers: [], problems: [], agents: [] } } as unknown as Data;
  try {
    await act(async () => root.render(<MachineContext.Provider value={{ session: 0, api: {} as Api, destination: null }}><GitHubSync {...data} /></MachineContext.Provider>));
    expect(host.textContent).toContain("Sync needs the GitHub CLI");
    expect(host.textContent).toContain("cli.github.com");
    const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label)!;
    expect(button("Turn on sync").disabled).toBe(true);
    await act(async () => button("Check again").click());
    expect(cloud.check).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
