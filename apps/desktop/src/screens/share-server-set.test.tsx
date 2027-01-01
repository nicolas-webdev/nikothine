// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { ShareServerSet } from "./share-server-set";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../api", () => ({ desktop: true, useMachine: () => ({ session: 13, destination: null }) }));

test("GitHub exchange requires an explicit check and binds one reviewed upload to its version", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const done = vi.fn();
  const save = vi.fn();
  const repository = "me/nikothine-settings";
  const choice = { agent: "codex" as const, name: "docs", identity: "a".repeat(64), on: true };
  const set = { name: "Writing", choices: [choice] };
  const saved = { name: "Writing", choices: [{ ...choice, on: false, identity: "b".repeat(64) }] };
  invoke.mockResolvedValueOnce({ version: "abc", sets: [saved] }).mockResolvedValueOnce(null);
  const button = (name: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === name)!;
  try {
    await act(() => root.render(<ShareServerSet sets={[set]} selected={set.name} slots={[]} repository={repository}
      save={save} done={done} close={() => {}} />));
    const mode = host.querySelector("select")!;
    await act(() => {
      mode.value = "upload";
      mode.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(button("Upload set").disabled).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
    await act(() => button("Check GitHub").click());
    expect(invoke).toHaveBeenCalledWith("exchange_server_sets", {session: 13, repository, upload: null});
    expect(host.textContent).toContain("Target fingerprint changed");
    expect(host.textContent).toContain("Off → On");
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(() => button("Replace saved set").click());
    expect(invoke).toHaveBeenLastCalledWith("exchange_server_sets", {session: 13, repository, upload: {version: "abc", set}});
    expect(save).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
