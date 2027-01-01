// @vitest-environment happy-dom
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AppUpdatesCard, UpdateStatus, useAppUpdates } from "./app-updates";
import { MachineContext, type Api } from "./api";
import type { Data } from "./app";
import { MANAGED, RECENT } from "./machines";
import { Machines } from "./screens/machines";
import { SharedSources } from "./screens/shared-sources";
import { SkillPage } from "./screens/skill";
import type { Destination, Local, Updated } from "./types";
import { Title } from "./ui";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

const local: Local = {
  installed: "before", available: "after", version: "0.1.0", available_version: "0.2.0",
  built: 42, path: "/fixture/nikothine.app", helpers: [], cli: null, restart: false,
};
const remote: Updated = {
  host: "mini", port: null, os: "Darwin", arch: "arm64", path: "~/Applications/nikothine.app",
  installed: "old-remote", available: local.available, version: "0.1.0", other_copy: false, backup: null,
};
const mini = { host: "mini", port: null };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  history.replaceState(null, "", "#/");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  invoke.mockReset().mockImplementation(async (command) => {
    if (command === "inspect_machine") return remote;
    if (command === "deploy_machine") return { ...remote, installed: remote.available };
    if (command === "deploy_local") return { ...local, installed: local.available };
    return local;
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const show = (node: ReactNode, api: object = {}, destination: Destination | null = null) =>
  act(async () => root.render(<MachineContext.Provider value={{ session: 0, api: api as Api, destination }}>{node}</MachineContext.Provider>));
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());

test("a heading keeps its count apart from its name", async () => {
  await show(<Title count="5">Profiles</Title>);
  expect(host.querySelector("h1")!.textContent).toBe("Profiles 5");
});

test("the jump link to shared rules works after Settings is open", async () => {
  const scrolled = vi.fn();
  Element.prototype.scrollIntoView = scrolled;
  history.replaceState(null, "", "#/settings");
  await show(<SharedSources />);
  const details = host.querySelector("details")!;
  expect(details.open).toBe(false);
  await act(async () => {
    history.replaceState(null, "", "#/settings/sources");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  expect(details.open).toBe(true);
  expect(scrolled).toHaveBeenCalled();
});

test("a managed machine connects from its row and reports a failure", async () => {
  localStorage.setItem(MANAGED, JSON.stringify([mini]));
  const select = vi.fn().mockRejectedValueOnce("refused").mockResolvedValue(undefined);
  await show(<Machines select={select} />);
  expect(button("Update this Mac")).toBeDefined();
  expect(button("Update all instances")).toBeUndefined();
  await click("Connect");
  expect(host.textContent).toContain("Could not connect to mini: refused");
  await click("Connect");
  expect(select).toHaveBeenLastCalledWith(mini);
  expect(JSON.parse(localStorage.getItem(RECENT)!)).toEqual([mini]);
});

test("a combined update keeps the result of the other machines", async () => {
  function Card() {
    const u = useAppUpdates([mini]);
    return <>
      <AppUpdatesCard local={u.local} localError={u.localError} reports={u.reports} listCount={1} locked={false} onUpdate={u.setPlan} />
      <UpdateStatus busy={u.busy} checking={u.checking} error={u.error} result={u.result} />
      <button onClick={() => void u.confirmPlan()}>Go</button>
    </>;
  }
  await show(<Card />);
  await click("Review updates");
  await click("Go");
  expect(host.textContent).toContain("Verified on mini. Updated /fixture/nikothine.app.");
});

test("a broken link offers nothing to give or share, and missing history is unknown", async () => {
  const entry = { call_name: "a", path: "/f/.codex/skills/a", copy: null, scope: { kind: "user" }, automatic: true, findings: [], locked: null,
    load: { state: "off", reason: { kind: "broken_link", target: "/gone" } } };
  const data = {
    home: "/f", changes: { busy: false },
    usage: { unread: [], agents: [{ agent: "codex", label: "inferred", skills: {} }] },
    scan: { agents: [], copies: [], problems: [], skills: [{ name: "a", cells: [
      { agent: "codex", colour: "gray", entries: [entry], switch: { state: "none", why: "" } },
      { agent: "grok", colour: "gray", entries: [], switch: { state: "none", why: "" } },
    ] }] },
  } as unknown as Data;
  await show(<SkillPage {...data} name="a" />, { audit: async () => [] });
  const text = host.textContent!;
  expect(text).toContain("nothing to check");
  expect(text).toContain("uses unknown");
  expect(text).not.toMatch(/come with an agent|Share in a profile|Add…|0 uses/);
});
