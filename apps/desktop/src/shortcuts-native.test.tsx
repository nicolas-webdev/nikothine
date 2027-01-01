// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { MachineContext, type Api } from "./api";
import type { Data } from "./app";
import { understand } from "./discover";
import { installLink, readInstallLink } from "./install-link";
import { Onboarding } from "./screens/onboarding";
import { NativeShortcuts, profileSummary, reviewPages } from "./shortcuts-native";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
const source = { repo: "example/skills", path: "skills/design", commit: "a".repeat(40) };
const url = installLink(source)!;

test("install links preserve the pinned source and cannot specify a command or target", () => {
  for (const path of ["", "skills/a b", "skills/design"]) {
    const item = { ...source, path };
    expect(readInstallLink(installLink(item)!)).toEqual(item);
  }
  expect(understand(url)).toMatchObject({ kind: "repo", ...source });
  for (const bad of [url + "&agent=codex", url + "&repo=else", url + "#hidden", url.slice(0, -1),
    url.replace("design", ".."), url.replace("example", "user@host"), "nikothine://install?command=anything"]) {
    expect(readInstallLink(bad)).toBeNull();
    expect(understand(bad).kind).toBe("wrong");
  }
});

test("long menu reviews show every switch before the final confirmation", () => {
  const names = Array.from({ length: 500 }, (_, i) => "skill-" + i);
  const pages = reviewPages(names.join(", "));
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.join("").replaceAll("\n", "")).toBe(names.join(", "));
});

test("a shared link waits for a click and the menu applies only the confirmed preview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let approved = false;
  let answer: (yes: boolean) => void = () => {};
  const profile = { id: "work", name: "Work", skills: ["design"], about: "" };
  const library = vi.fn().mockRejectedValue("fixture");
  const turn = vi.fn();
  const api = {
    profiles: async () => [profile], library, turn,
    previewTurn: async () => ({
      title: "Use only Work in Codex", turned_on: 1, turned_off: 0, skipped: [],
      plan: { steps: [{ do: "switch", skill: "design", agent: "codex", on: true }],
        refused: [], edits: [{ path: "/fixture/config.toml" }], stamp: "reviewed" },
    }),
  } as unknown as Api;
  const data = {
    cloud: { at: 1 },
    changes: { busy: false, perform: (f: () => Promise<void>) => f() },
    scan: { agents: [{ id: "codex", name: "Codex" }], skills: [
      { name: "design", cells: [{ agent: "codex", entries: [{ load: { state: "off" } }], switch: { state: "off" } }] },
    ] },
  } as unknown as Data;
  const render = (now: Data) => root.render(<MachineContext.Provider value={{ session: 1, destination: null, api }}><NativeShortcuts data={now} /></MachineContext.Provider>);
  invoke.mockImplementation(async command => {
    if (command === "take_install_link") return url;
    if (command === "review_profile") return approved ? new Promise<boolean>((done) => { answer = done; }) : false;
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const select = () => act(async () => { window.dispatchEvent(new CustomEvent("switch-profile", { detail: profile.id })); });
  try {
    await act(async () => {
      root.render(<MachineContext.Provider value={{ session: 1, destination: null, api }}><NativeShortcuts data={data} /></MachineContext.Provider>);
    });
    expect(host.textContent).toContain(source.repo);
    expect(library).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("set_profile_menu", { profiles: [["work", "Work"]] });
    await select();
    expect(invoke).toHaveBeenCalledWith("review_profile", { apply: true, more: false, message: expect.stringContaining("Codex on · design") });
    expect(turn).not.toHaveBeenCalled();
    approved = true;
    await select();
    // A rescan during the review does not cancel it.
    await act(async () => { render({ ...data, scan: structuredClone(data.scan) }); });
    await act(async () => { answer(true); });
    expect(turn).toHaveBeenCalledWith(profile, ["codex"], "only", "reviewed");
    await act(async () => { host.querySelector("button")!.click(); });
    expect(library).toHaveBeenCalledWith({ op: "fetch_pinned", ...source });
    expect(host.textContent).not.toContain("Copy install command");
  } finally {
    await act(async () => { root.unmount(); });
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("the menu dialog lists what was skipped", () => {
  const text = profileSummary({ title: "Use only Work", turned_on: 0, turned_off: 0, skipped: [{ why: "Missing", skills: ["design"] }],
    plan: { steps: [], refused: ["Read only"], edits: [], stamp: "" } });
  expect(text).toContain("Skipped · Missing: design");
  expect(text).toContain("Not possible · Read only");
  expect(text).not.toContain("below");
});

test.each(["#/discover/skills", "#/profiles/new?from=current", "#/machines"])("onboarding offers a read-only path to %s", async destination => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const finish = vi.fn();
  const scan = vi.fn().mockResolvedValue({ scan: { agents: [{ id: "codex", name: "Codex" }], problems: [] } });
  try {
    await act(async () => { root.render(<Onboarding scan={scan} onDone={finish} />); });
    const select = host.querySelector("select")!;
    await act(async () => {
      select.value = destination;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(finish).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll("button")].find(button => button.textContent === "Continue")!.click(); });
    expect(finish).toHaveBeenCalledWith(destination);
    expect(scan).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  }
});
