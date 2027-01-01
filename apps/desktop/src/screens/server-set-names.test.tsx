// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { readServerSets, setStorageKey } from "../server-sets";
import { ImportSetup } from "./profile-sharing";
import { ServerSets } from "./server-sets";

const identity = "a".repeat(64);
const key = setStorageKey("/f", null);
const set = (name: string, on = true) => ({ name, choices: [{ agent: "claude_code", name: "docs", identity, on }] });
const scan = { agents: [], problems: [], servers: [{ name: "docs", target: "", identity_hash: identity, places: [{ agent: "claude_code", name: "docs", on: true, editable: true, path: "/p" }] }] };
const data = { home: "/f", scan, batchChanges: true, cloud: {}, changes: { busy: false, perform: (f: () => unknown) => f() } } as unknown as Data;
const importSetup = vi.fn(async () => ({ profiles: [], receipt: null }));
const api = {
  openSetup: async () => JSON.stringify({ nikothine: 1, profiles: [], server_sets: [set("Work")] }),
  previewImport: async () => ({ profiles: [{ name: "P", skills: 1, missing: [], exists: false }], skills: [], edits: [], stamp: "s" }),
  importSetup,
} as unknown as Api;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const show = (node: React.ReactNode) => act(async () => { root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}>{node}</MachineContext.Provider>); });
const button = (name: string) => [...host.querySelectorAll("button")].find(b => b.textContent === name)!;
const click = (el: HTMLElement) => act(async () => { el.click(); });
const type = (value: string) => act(async () => {
  const input = host.querySelector("dialog input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const openImport = async () => {
  await show(<ImportSetup {...data} imported={() => {}} close={() => {}} />);
  await click(button("Choose a file…"));
};
beforeEach(() => { vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); localStorage.clear(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

test("a name that cannot be shared is refused, while an older set keeps working", async () => {
  localStorage.setItem(key, JSON.stringify([set("old:set", false)]));
  await show(<ServerSets data={data} />);
  await click(button("Save as…"));
  await type("new:set");
  expect(button("Save set").disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("can be shared");
  await type("new set");
  expect(button("Save set").disabled).toBe(false);
  await click(button("Cancel"));
  const select = host.querySelector("select")!;
  await act(async () => { select.value = "old:set"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await click(button("On"));
  await click(button("Update…"));
  await click(button("Update set"));
  expect(readServerSets(localStorage.getItem(key))).toEqual([set("old:set")]);
});

test("import waits until attached sets are saved or knowingly left out", async () => {
  await openImport();
  expect(host.textContent).toContain("docs · Claude Code · On");
  expect(host.textContent).not.toContain("claude_code");
  expect(button("Import 1 profile").disabled).toBe(true);
  expect(host.querySelector("footer")?.textContent).toContain("Save or leave out 1 attached server set first.");
  await click(host.querySelector<HTMLElement>("input[type=checkbox]")!);
  await click(button("Import 1 profile without sets"));
  expect(importSetup).toHaveBeenCalledOnce();
  expect(localStorage.getItem(key)).toBeNull();
});

test("saving attached sets frees the import", async () => {
  await openImport();
  await click(button("Save 1 new set"));
  expect(readServerSets(localStorage.getItem(key))).toEqual([set("Work")]);
  expect(button("Import 1 profile").disabled).toBe(false);
});
