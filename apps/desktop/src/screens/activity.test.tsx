// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import type { useMonitor } from "../use-monitor";
import { activityKey, recordOutcome } from "../activity";
import { Activity } from "./activity";

test("pending work, restart reminder, retry and reviewed undo use the active account", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const check = vi.fn().mockResolvedValue(undefined);
  const undo = vi.fn();
  const data = {
    home: "/fixture",
    changes: { busy: false, undo },
    cloud: { error: "private-error", waiting: 0, check },
    history: [{ id: "change", at: 50, title: "Turned on", undone: false, files: [{ path: "/fixture/file" }] }],
  } as unknown as Data;
  const monitor = { enabled: true, approval: { id: "fix", stamp: "stamp" } } as ReturnType<typeof useMonitor>;
  const button = (label: string) => [...host.querySelectorAll("button")].find(button => button.textContent === label)!;
  try {
    await act(() => root.render(
      <MachineContext.Provider value={{ destination: null, session: 0, api: {} as Api }}>
        <Activity data={data} monitor={monitor} />
      </MachineContext.Provider>,
    ));
    expect(check).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("private-error");
    expect(host.querySelector('a[href="#/monitoring"]')).toBeTruthy();
    expect(host.querySelector('a[href="#/repair/change"]')).toBeTruthy();
    expect(host.textContent).toContain("~/file");
    expect(host.textContent).toContain("Open sessions");
    await act(() => button("Dismiss").click());
    expect(host.textContent).not.toContain("Open sessions");
    await act(() => button("Retry sync").click());
    expect(check).toHaveBeenCalledOnce();
    await act(() => recordOutcome(activityKey(data.home, null), "Restore", "skipped"));
    await act(() => button("Failed or skipped").click());
    expect(host.textContent).toContain("Restore");
    expect(host.querySelector('a[href="#/setup"]')).toBeTruthy();
    expect(host.querySelector('a[href="#/repair/change"]')).toBeNull();
    await act(() => recordOutcome(activityKey(data.home, null), "Repair", "failed", "repair", "protected"));
    expect(host.textContent).toContain("A file is protected");
  } finally {
    await act(() => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
