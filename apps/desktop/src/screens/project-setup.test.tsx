// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import { ProjectSetup } from "./project-setup";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke,
}));
vi.mock("../api", async original => ({
  ...await original<typeof import("../api")>(), desktop: true,
}));

test("the active local checkout and current choices require an explicit preview before apply", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const path = "/fixture/project/CLAUDE.local.md";
  const selection = { path, current: { plan: false, tests: true } };
  const preview = { stamp: "reviewed", notes: [], edits: [{ path, what: { kind: "edit" }, lines: [] }] };
  invoke.mockResolvedValueOnce(selection).mockResolvedValueOnce(preview).mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ id: "receipt" });
  const repair = vi.fn((apply: () => Promise<unknown>) => apply());
  const data = { home: "/fixture", changes: { repair, forget: vi.fn() } } as unknown as Data;
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent === label);
  try {
    await act(() => root.render(
      <MachineContext.Provider value={{ session: 4, destination: null, api: {} as Api }}>
        <ProjectSetup data={data} />
      </MachineContext.Provider>,
    ));
    expect(invoke).not.toHaveBeenCalled();
    await act(() => button("Choose a project…")!.click());
    expect(invoke).toHaveBeenCalledWith("choose_project", { session: 4 });
    expect(host.textContent).toContain(path);
    expect(button("Preview changes")!.disabled).toBe(true);
    const boxes = host.querySelectorAll("input");
    expect(boxes[1]!.checked).toBe(true);
    await act(() => boxes[0]!.click());
    await act(() => button("Preview changes")!.click());
    expect(button("Apply to this project")).toBeTruthy();
    await act(() => boxes[1]!.click());
    expect(button("Apply to this project")).toBeUndefined();
    expect(repair).not.toHaveBeenCalled();
    await act(() => button("Preview changes")!.click());
    await act(() => button("Apply to this project")!.click());
    expect(repair).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenLastCalledWith("apply_project", {
      session: 4, wanted: { plan: true, tests: false }, stamp: "reviewed",
    });
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
