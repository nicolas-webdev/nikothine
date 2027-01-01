// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { About } from "./about";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

test("About shows the version and opens links by name", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    invoke.mockResolvedValue(undefined);
    await act(async () => root.render(<About />));
    expect(host.textContent).toMatch(/Version \d+\.\d+\.\d+/);
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Website", "Documentation", "Changelog", "Report an issue", "License"]);
    for (const button of buttons) await act(async () => button.click());
    expect(invoke.mock.calls).toEqual(["website", "docs", "changelog", "issue", "license"].map((page) => ["open_about_link", { page }]));
    invoke.mockRejectedValue("Could not open the page.");
    await act(async () => buttons[0]!.click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Could not open the page.");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
