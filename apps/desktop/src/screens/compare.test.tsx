// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MachineContext, type Api, peer } from "../api";
import type { Data } from "../app";
import { MANAGED } from "../machines";
import type { FileInfo, Inventory, Registration } from "../types";
import { CompareMachines } from "./compare";
import { SyncScreen } from "./sync";

const remote = vi.hoisted(() => ({ inventory: vi.fn(), share: vi.fn(), shareFiles: vi.fn() }));
vi.mock("../api", async importOriginal => ({
  ...await importOriginal<typeof import("../api")>(), desktop: true, peer: vi.fn(() => remote),
}));

const skill: FileInfo = {
  file: { kind: "skill", name: "draft" }, owner: { kind: "unknown" }, digest: "private-hash",
  states: [["codex", "green"]], main: null, protected: null, loaded: ["codex"], switchable: [],
};
const server: Registration = {
  name: "draft", agent: "codex", public: null, identity: "private-target", on: true, editable: true,
};
const reference: Inventory = {
  batch_changes: true, incomplete: false,
  files: [skill, { ...skill, file: { kind: "instruction", name: ".codex/AGENTS.md" }, states: [] }],
  servers: [server, { ...server, name: "figma", public: "figma" }],
};
const local: Inventory = {
  batch_changes: true, incomplete: false, servers: [],
  files: [{ ...skill, file: { kind: "skill", name: "local-only" } }],
};
const inventory = vi.fn(async () => local);
const workspace = { destination: null, session: 1, api: { inventory } as unknown as Api };
const data = {
  comparison: true, batchChanges: true, issues: [], changes: {}, asks: {}, scan: { servers: [] },
  cloud: {}, intent: { comparison: { status: "Ready" } },
} as unknown as Data;
const props = { data, select: vi.fn(), choose: vi.fn() };
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const show = async (node: React.ReactNode) => {
  await act(async () => { root.render(<MachineContext.Provider value={workspace}>{node}</MachineContext.Provider>); });
};
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.includes(name))!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  localStorage.setItem(MANAGED, JSON.stringify([{ host: "work", port: null }, { host: "lab", port: 222 }]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  remote.inventory.mockResolvedValue(reference);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

test("new machine setup reads the selected reference only and separates manual steps from transfers", async () => {
  location.hash = "#/sync/machines";
  await show(<SyncScreen {...props} />);
  expect(remote.inventory).not.toHaveBeenCalled();
  expect(inventory).not.toHaveBeenCalled();
  const select = host.querySelector("select")!;
  act(() => { select.value = "lab:222"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  act(() => { button("Review missing items").click(); });
  expect(location.hash).toBe("#/compare?from=lab%3A222&setup=1");
  await show(<CompareMachines {...props} from="lab:222" />);
  expect(peer).toHaveBeenCalledWith(1, { host: "lab", port: 222 });
  expect(remote.inventory).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain("4 items missing on This Mac");
  expect(host.textContent).toContain("Register in the agent and check credentials");
  expect(host.textContent).toContain("1 public MCP server to add");
  expect(host.textContent).not.toContain("local-only");
  expect(button("Choose 2 missing items").disabled).toBe(false);
  act(() => { button("See all differences").click(); });
  expect(host.textContent).toContain("local-only");
  expect(remote.share).not.toHaveBeenCalled();
  expect(remote.shareFiles).not.toHaveBeenCalled();
});

test("fleet inventory is explicit, searches locally by name across types and distinguishes unavailability", async () => {
  location.hash = "#/compare";
  await show(<CompareMachines {...props} from={null} />);
  expect(remote.inventory).not.toHaveBeenCalled();
  remote.inventory.mockResolvedValueOnce(reference).mockRejectedValueOnce(new Error("offline"));
  await act(async () => { button("Search all machines").click(); });
  const table = host.querySelector("table")!;
  expect(table.textContent).toContain("Unavailable");
  expect(table.textContent).toContain("Unknown");
  expect(table.textContent).toContain(".codex/AGENTS.md");
  expect(table.textContent).not.toMatch(/private-hash|private-target/);
  const input = host.querySelector<HTMLInputElement>('[aria-label="Search machine inventories"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "DrAfT");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(table.textContent).toContain("MCP servers");
  expect(table.textContent).toContain("Skills");
  expect(table.textContent).not.toContain("AGENTS.md");
  expect(remote.inventory).toHaveBeenCalledTimes(2);
  expect(inventory).toHaveBeenCalledTimes(1);
  const type = host.querySelector<HTMLSelectElement>('[aria-label="Inventory type"]')!;
  act(() => { type.value = "mcp"; type.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(table.textContent).toContain("draft · Codex");
  expect(remote.inventory).toHaveBeenCalledTimes(2);
  remote.inventory.mockResolvedValueOnce({ ...reference, incomplete: true, servers: [server, server] });
  await act(async () => { button("Refresh").click(); });
  expect(table.textContent).toContain("Multiple registrations");
  expect(table.textContent).toContain("Incomplete");
  expect(remote.inventory).toHaveBeenCalledTimes(4);
  expect(localStorage.getItem("machine-checks-v1")).toBeNull();
});

test("an unknown source never silently reads the first saved machine and an incomplete check disables copying", async () => {
  location.hash = "#/compare?from=forgotten&setup=1";
  await show(<CompareMachines {...props} from="forgotten" />);
  expect(remote.inventory).not.toHaveBeenCalled();
  remote.inventory.mockResolvedValueOnce({ ...reference, incomplete: true });
  await act(async () => { button("Compare").click(); });
  expect(host.textContent).toContain("Comparison incomplete");
  expect(host.querySelector('[aria-label="Setup checklist"]')).toBeNull();
  expect(button("Choose 2 missing items").disabled).toBe(true);
});

test("setup previews only selected files and reads them again before a confirmed batch copy", async () => {
  location.hash = "#/compare?from=work&setup=1";
  const previewMissing = vi.fn(async () => ({ title: "Preview", edits: [], notes: ["Fixture preview"], stamp: "reviewed" }));
  const receiveMissing = vi.fn(async () => null);
  const perform = vi.fn(async (change: () => Promise<unknown>) => { await change(); });
  const api = { inventory, previewMissing, receiveMissing } as unknown as Api;
  const model = { ...data, changes: { ...data.changes, perform } };
  const selected = [{ file: skill.file, digest: skill.digest }];
  const incoming = selected.map(source => ({ source, text: "fixture" }));
  remote.shareFiles.mockResolvedValue(incoming);
  await act(async () => {
    root.render(<MachineContext.Provider value={{ ...workspace, api }}>
      <CompareMachines {...props} data={model} from="work" />
    </MachineContext.Provider>);
  });
  act(() => { button("Choose 2 missing items").click(); });
  const labels = [...host.querySelectorAll("dialog label")];
  act(() => { labels.find(label => label.textContent?.includes("AGENTS.md"))!.querySelector("input")!.click(); });
  expect(remote.shareFiles).not.toHaveBeenCalled();
  vi.useFakeTimers();
  try {
    act(() => { button("Preview 1 item").click(); });
    expect(button("Copy 1 item").disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(remote.shareFiles).toHaveBeenCalledWith(selected);
    expect(previewMissing).toHaveBeenCalledWith(incoming);
    expect(perform).not.toHaveBeenCalled();
    expect(receiveMissing).not.toHaveBeenCalled();
    await act(async () => { button("Copy 1 item").click(); });
    expect(remote.shareFiles).toHaveBeenCalledTimes(2);
    expect(perform).toHaveBeenCalledTimes(1);
    expect(receiveMissing).toHaveBeenCalledWith(incoming, "reviewed");
  } finally {
    vi.useRealTimers();
  }
});

test("matching registrations are still listed for a separate access check on the destination", async () => {
  const place = { ...server, name: "figma", public: "figma" as const };
  const both = { ...local, servers: [place] };
  inventory.mockResolvedValueOnce(both);
  remote.inventory.mockResolvedValueOnce(both);
  const scan = { servers: [{ remote: true, places: [place] }] } as unknown as Data["scan"];
  location.hash = "#/compare?from=work&setup=1";
  await show(<CompareMachines {...props} data={{ ...data, scan }} from="work" />);
  expect(host.textContent).toContain("No missing items");
  expect(host.textContent).toContain("Check sign-ins on This Mac · 1 MCP server");
  expect(host.querySelector('a[href="#/mcp/codex?q=figma"]')?.textContent).toBe("Review access");
});

test("another saved machine can be set up from here, in the chosen direction", async () => {
  location.hash = "#/sync/machines";
  const comparison = { status: "Ready", skills: [], servers: [], skillChanges: [], serverChanges: [], skillKept: [], serverKept: [] };
  await show(<SyncScreen {...props} data={{ ...data, scan: { ...data.scan, agents: [] }, intent: { comparison } } as unknown as Data} />);
  const [from, into] = [...host.querySelectorAll("select")] as [HTMLSelectElement, HTMLSelectElement];
  const pick = (select: HTMLSelectElement, value: string) => act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect([from.value, into.value]).toEqual(["work", "This Mac"]);
  pick(into, "work");
  expect([from.value, into.value]).toEqual(["This Mac", "work"]);
  expect(host.textContent).toContain("Copies go from This Mac to work. Nothing changes on This Mac. This window switches to work");
  pick(from, "lab:222");
  props.select.mockRejectedValueOnce("offline");
  await act(async () => { button("Review missing items").click(); });
  expect(props.select).toHaveBeenLastCalledWith({ host: "work", port: null }, "lab:222");
  expect(location.hash).toBe("#/sync/machines");
  expect(host.textContent).toContain("offline");
  pick(from, "This Mac");
  await act(async () => { button("Review missing items").click(); });
  expect(props.select).toHaveBeenLastCalledWith({ host: "work", port: null }, "This Mac");
  expect(location.hash).toBe("#/compare?from=This+Mac&setup=1");
});

test("switch actions name the machine without doubling on", async () => {
  inventory.mockResolvedValueOnce({ ...local, files: [], servers: [{ ...server, on: false }, { ...server, name: "b" }] });
  remote.inventory.mockResolvedValueOnce({ ...local, files: [], servers: [server, { ...server, name: "b", on: false }] });
  location.hash = "#/compare?from=work";
  await show(<CompareMachines {...props} from="work" />);
  expect(button("Enable on This Mac…")).toBeDefined();
  expect(button("Disable on This Mac…")).toBeDefined();
  expect(host.textContent).not.toContain("on on");
});
