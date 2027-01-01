// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { preference, savePreference } from "../library";
import type { Edition, LibraryCommand, Placement } from "../types";
import { Library } from "./library";

test("grouped review saves only opted-in sources, previews assigned copies and guards each applied stamp", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let entries: Edition[] = ["one", "two", "three"].map(name => ({
    item: { kind: "skill", name }, digest: "old", upstream: { repo: "a/b", path: name, commit: "before" },
  }));
  const assigned: Placement = { item: entries[0]!.item, agent: "codex" };
  savePreference("This Mac", assigned, { mode: "assigned", baseline: "old" });
  const library = vi.fn(async (request: LibraryCommand) => {
    switch (request.op) {
      case "list": return entries;
      case "updates": return entries.map(({ item }) => ({ item, changed: true, error: null }));
      case "fetch":
      case "read": {
        const name = request.op === "fetch" ? request.path : "one";
        return { item: { kind: "skill", name }, files: { "SKILL.md": name }, programs: [], upstream: { repo: "a/b", path: name, commit: "after" } };
      }
      case "diff": return { "SKILL.md": { lines: [{ line: 1, lines: [{ side: "second", text: "incoming" }] }] } };
      case "save":
        if (request.document.upstream?.path === "two") throw new Error("source changed");
        entries = entries.map(e => e.upstream?.path === request.document.upstream?.path ? { ...e, digest: "new" } : e);
        return entries;
      default: throw new Error("unexpected request");
    }
  });
  const previewLibrary = vi.fn(async () => ({ stamp: "reviewed", notes: ["preview here"], edits: [] }));
  const applyLibrary = vi.fn(async () => ({ id: "undo" }));
  const api = {
    library, previewLibrary, applyLibrary,
    checkLibrary: async (places: Placement[]) => places.map(() => ({ state: "present", digest: "old" })),
  } as unknown as Api;
  const perform = vi.fn(async (change: () => Promise<unknown>) => change().catch(error => error.message));
  const data = { scan: {}, changes: { busy: false, perform }, home: "/fixture" } as unknown as Data;
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(b => b.textContent === label || b.getAttribute("aria-label") === label);
    expect(button, label).toBeDefined();
    await act(async () => { button!.click(); });
  };
  try {
    await act(async () => {
      root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}>
        <Library data={data} />
      </MachineContext.Provider>);
    });
    await click("Check for updates");
    await click("Review 3 updates…");
    expect(host.querySelectorAll("dialog input")).toHaveLength(3);
    expect(host.querySelector("dialog")?.textContent).toContain("incoming");
    expect(previewLibrary).not.toHaveBeenCalled();
    await act(async () => { for (const box of [...host.querySelectorAll<HTMLInputElement>("dialog input")].slice(0, 2)) box.click(); });
    await click("Save selected (2)");
    expect(library.mock.calls.filter(([r]) => r.op === "save")).toHaveLength(2);
    expect(host.textContent).toContain("1 of 2 saved");
    expect(previewLibrary).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("preview here");
    expect(applyLibrary).not.toHaveBeenCalled();
    savePreference("This Mac", assigned, null);
    await click("Update one in Codex");
    expect(applyLibrary).not.toHaveBeenCalled();
    savePreference("This Mac", assigned, { mode: "assigned", baseline: "old" });
    await click("Update one in Codex");
    expect(applyLibrary).toHaveBeenCalledWith(expect.objectContaining({ agent: "codex", baseline: "old" }), "reviewed");
    expect(preference("This Mac", assigned)).toEqual({ mode: "assigned", baseline: "new", earlier: ["old"] });
    expect(await perform.mock.results.at(-1)?.value).toEqual({ id: "undo" });
  } finally {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

test("after Undo the restored copy offers the update again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const entry: Edition = { item: { kind: "skill", name: "one" }, digest: "new", upstream: null };
  const place: Placement = { item: entry.item, agent: "codex" };
  savePreference("This Mac", place, { mode: "assigned", baseline: "old" });
  savePreference("This Mac", place, { mode: "assigned", baseline: "new" });
  const applyLibrary = vi.fn(async () => ({ id: "undo" }));
  const api = {
    library: async (r: LibraryCommand) => r.op === "list" ? [entry] : { item: entry.item, files: { "SKILL.md": "one" }, programs: [], upstream: null },
    checkLibrary: async (places: Placement[]) => places.map(() => ({ state: "present", digest: "old" })),
    previewLibrary: async () => ({ stamp: "again", notes: [], edits: [] }), applyLibrary,
  } as unknown as Api;
  const data = { scan: {}, changes: { busy: false, perform: (change: () => Promise<unknown>) => change() }, home: "/fixture" } as unknown as Data;
  const press = (el: HTMLElement | null | undefined) => act(async () => { el!.click(); });
  try {
    await act(async () => {
      root.render(<MachineContext.Provider value={{ session: 0, api, destination: null }}><Library data={data} /></MachineContext.Provider>);
    });
    const closed = host.querySelector<HTMLElement>("button[aria-expanded=false]");
    if (closed) await press(closed);
    expect(host.textContent).toContain("Update available");
    expect(host.textContent).not.toContain("Local edits");
    await press(host.querySelector<HTMLElement>("[title='Preview update']"));
    await press([...host.querySelectorAll<HTMLElement>("dialog button")].find(b => b.textContent === "Update"));
    expect(applyLibrary).toHaveBeenCalledWith(expect.objectContaining({ agent: "codex", baseline: "old" }), "again");
  } finally {
    act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
