// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { Data } from "./app";
import { SettingsScreen } from "./screens/settings";
import { MANAGED } from "./machines";
import type { Local, Updated } from "./types";

const protection = { protected: [], settings: [], instructions: [] };
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("./api", () => ({ desktop: true, useMachine: () => ({ destination: null }) }));

test.each([false, true])("Settings can cancel and only deploys the reviewed plan after confirmation (managed host %s)", async managed => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const report: Local = {
    installed: "before", available: "after", version: "0.1.0", available_version: "0.2.0",
    built: 42, path: "/fixture/nikothine.app", helpers: [], cli: null, restart: false,
  };
  const remote: Updated = {
    host: "mini", port: null, os: "Darwin", arch: "arm64", path: "~/Applications/nikothine.app",
    installed: "old-remote", available: report.available, version: "0.1.0", other_copy: false, backup: null,
  };
  let finish!: () => void;
  const installing = new Promise<void>(resolve => { finish = resolve; });
  if (managed) localStorage.setItem(MANAGED, JSON.stringify([{ host: remote.host, port: null }]));
  invoke.mockReset().mockImplementation(async command => {
    if (command === "file_protection") return protection;
    if (command === "inspect_machine") return remote;
    if (command === (managed ? "deploy_machine" : "deploy_local")) await installing;
    if (command === "deploy_machine") return { ...remote, installed: remote.available };
    if (command === "deploy_local") return { ...report, installed: report.available };
    return report;
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  const click = (label: string) => act(async () => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent === label && !b.disabled);
    if (!button) throw new Error(`Missing ${label}`);
    button.click();
  });
  const deployments = () => invoke.mock.calls.filter(([name]) => name.startsWith("deploy_"));
  try {
    const props = { cloud: {}, scan: { agents: [] } } as unknown as Data;
    await act(async () => root.render(<SettingsScreen {...props} />));
    await click("Update all instances");
    expect(deployments()).toEqual([]);
    expect(host.textContent).toContain("Nothing changes until you confirm.");
    expect(host.textContent).toContain(report.path);
    if (managed) expect(host.textContent).toContain("Update on mini");
    await click("Cancel");
    expect(deployments()).toEqual([]);
    expect(host.querySelector('[aria-label="Installation preview"]')).toBeNull();
    await click("Update all instances");
    const language = () => host.querySelector<HTMLSelectElement>("#language")!;
    expect(language().disabled).toBe(false);
    await click("Confirm update");
    expect(language().disabled).toBe(true);
    // Leaving the screen and returning must not allow a reload between hosts.
    if (managed) await act(async () => root.render(<SettingsScreen key="again" {...props} />));
    expect(language().disabled).toBe(true);
    await act(async () => { finish(); });
    expect(language().disabled).toBe(false);
    expect(deployments()).toEqual([
      ...(managed ? [["deploy_machine", { action: "install", preview: remote }]] : []),
      ["deploy_local", { preview: report }],
    ]);
  } finally {
    await act(async () => { finish(); });
    localStorage.removeItem(MANAGED);
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

test.each([
  ["0.3.0", "Downgrade", true],
  [null, "Unknown direction", false],
] as const)("Settings guards an installed version of %s", async (version, expected, blocked) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const report: Local = {
    installed: "before", available: "after", version, available_version: "0.2.0",
    built: 42, path: "/fixture/nikothine.app", helpers: [], cli: null, restart: false,
  };
  invoke.mockReset().mockImplementation(async command => command === "file_protection" ? protection : report);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const props = { cloud: {}, scan: { agents: [] } } as unknown as Data;
    await act(async () => root.render(<SettingsScreen {...props} />));
    await act(async () => {
      [...host.querySelectorAll("button")].find(b => b.textContent === "Update all instances")!.click();
    });
    const preview = host.querySelector('[aria-label="Installation preview"]')!;
    expect(preview.textContent).toContain(expected);
    expect(preview.querySelector('[role="alert"]')?.textContent).toContain("older build");
    const confirm = [...preview.querySelectorAll("button")].find(b => b.textContent?.startsWith("Confirm"))!;
    expect(confirm.disabled).toBe(blocked);
    if (!blocked) expect(confirm.textContent).toBe("Confirm replacement");
    expect(invoke.mock.calls.some(([name]) => name.startsWith("deploy_"))).toBe(false);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
