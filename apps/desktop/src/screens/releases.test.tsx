// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { Updates } from "./releases";

const runInTerminal = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("../api", () => ({
  desktop: true,
  useMachine: () => ({ destination: null, api: { runInTerminal } }),
}));

test("switching channels requires a fresh selection and never includes Claude", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const installed = { binary: "/fixture", version: null, roots: [], note: null, answers: false };
  try {
    await act(() => root.render(<Updates agents={[
      { ...installed, id: "claude_code", name: "Claude Code" },
      { ...installed, id: "grok", name: "Grok Build" },
    ]} />));
    const action = host.querySelector("select")!;
    const run = host.querySelector("button")!;
    const include = (name: string) => host.querySelector<HTMLInputElement>(`[aria-label="Include ${name}"]`);
    await act(() => include("Claude Code")!.click());
    await act(() => run.click());
    expect(runInTerminal).toHaveBeenCalledWith("grok update");

    for (const [mode, flag] of [["Stable", "--stable"], ["Prerelease", "--alpha"]] as const) {
      await act(() => {
        action.value = mode;
        action.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(include("Claude Code")).toBeNull();
      expect(run.disabled).toBe(true);
      await act(() => include("Grok Build")!.click());
      await act(() => run.click());
      expect(runInTerminal).toHaveBeenLastCalledWith(`grok update ${flag}`);
    }
    expect(runInTerminal).toHaveBeenCalledTimes(3);
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
