// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { FileProtection } from "./file-protection";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../api", () => ({ useMachine: () => ({ session: 19 }) }));

test("file protection previews changes and saves only a confirmed selection against the reviewed state", async () => {
  const settings = ".claude/settings.json", rules = ".claude/CLAUDE.md";
  const original = { settings: [settings], instructions: [rules], protected: [rules] };
  invoke.mockResolvedValueOnce(original).mockResolvedValueOnce({ ...original, protected: [settings] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const choose = (name: string) => host.querySelector<HTMLInputElement>(`[aria-label="Protect ~/${name}"]`)!;
  const save = () => [...host.querySelectorAll("button")].find(b => b.textContent === "Save protection")!;
  try {
    await act(() => root.render(<FileProtection />));
    expect(invoke).toHaveBeenCalledExactlyOnceWith("file_protection", { session: 19, update: null });
    expect(choose(rules).checked).toBe(true);
    expect(choose(settings).checked).toBe(false);
    expect(save().disabled).toBe(true);
    await act(() => { choose(settings).click(); choose(rules).click(); });
    expect(host.textContent).toContain("Protect ~/.claude/settings.json");
    expect(host.textContent).toContain("Allow changes to ~/.claude/CLAUDE.md");
    expect(invoke).toHaveBeenCalledTimes(1);
    const reread = vi.fn();
    window.addEventListener("read-again", reread, { once: true });
    await act(() => save().click());
    expect(reread).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenLastCalledWith("file_protection", {
      session: 19, update: { expected: [rules], next: [settings] },
    });
    expect(save().disabled).toBe(true);
    expect(host.textContent).toContain("File protection saved.");
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
