// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CHECK_EVERY, type Installed, LatestUpdate, type Rollback, type UpdateCheck, UpdateNotice, resetSelfUpdate, useSelfUpdating } from "./self-update";

const invoke = vi.hoisted(() => vi.fn());
const machine = vi.hoisted(() => ({ destination: null as null | { host: string; port: null } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("./api", () => ({ desktop: true, useMachine: () => machine }));

const version = "0.1.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600";
const log = "/Users/me/Library/Logs/nikothine/update.log";
const found: UpdateCheck = {
  state: "available", current: version, dirty: false, latest: "b".repeat(40),
  repository: "https://github.com/o/r", branch: "main", guards: [],
};
const installed: Installed = {
  commit: found.latest, version, app: "/Applications/nikothine.app", cli: "/cli",
  app_updated: true, cli_updated: true, restart: true, log,
};

const older = "0.1.0+git.cccccccccccc.built.2026-12-31.1798675200";
const swap: Rollback = {
  id: "swap-1", restart: true,
  parts: [
    { id: "app", path: "/Applications/nikothine.app", version, previous: older },
    { id: "linux-aarch64", path: "/helpers/nikothine", version, previous: older },
  ],
};

let host: HTMLElement;
let root: Root;
let answer: () => Promise<unknown>;
let installing: () => Promise<unknown>;
let stage: string | null;
let rollback: Rollback | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetSelfUpdate();
  machine.destination = null;
  stage = null;
  rollback = null;
  answer = async () => found;
  installing = async () => installed;
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "self_update_status") return { current: { version, dirty: false, log }, check: null, stage, rollback };
    if (command === "self_update_rollback") return { version: older, app: installed.app, app_changed: true, parts: swap.parts, restart: swap.restart };
    if (command === "self_update_restart") return null;
    if (command === "self_update_check") return answer();
    if (command === "self_update_install") return installing();
    throw new Error(command);
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetSelfUpdate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label);
const click = (label: string) => act(async () => {
  const target = button(label);
  if (!target || target.disabled) throw new Error(`Cannot click ${label}`);
  target.click();
});
const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name);

test("the sidebar stays quiet until an update is found", async () => {
  vi.useFakeTimers();
  answer = async () => { throw "offline"; };
  await render(<UpdateNotice />);
  expect(host.innerHTML).toBe("");
  expect(calls("self_update_check")).toHaveLength(1);
  answer = async () => found;
  await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_EVERY); });
  expect(host.textContent).toBe("Update available");
});

test("the sidebar installs only the confirmed commit", async () => {
  await render(<UpdateNotice />);
  await click("Update available");
  expect(host.querySelector("dialog")!.textContent).toContain("commit bbbbbbbbbbbb on main");
  expect(calls("self_update_install")).toEqual([]);
  await click("Update now");
  expect(calls("self_update_install")).toEqual([["self_update_install", { commit: found.latest, force: false }]]);
  expect(host.textContent).toContain("Reopening nikothine");
});

test("a dirty build needs an extra confirmation", async () => {
  answer = async () => ({ ...found, dirty: true, guards: ["The installed app was built with uncommitted changes."] });
  await render(<LatestUpdate />);
  await click("Update to latest");
  expect(host.textContent).toContain("built with uncommitted changes");
  expect(button("Replace and update")!.disabled).toBe(true);
  await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click("Replace and update");
  expect(calls("self_update_install")).toEqual([["self_update_install", { commit: found.latest, force: true }]]);
});

test("Settings shows the version, progress and errors with the log", async () => {
  vi.useFakeTimers();
  let fail!: (reason: string) => void;
  installing = () => new Promise((_, reject) => { fail = reject; });
  function ReloadGuard() {
    return <select id="reload" disabled={useSelfUpdating()} />;
  }
  const locked = () => host.querySelector<HTMLSelectElement>("#reload")!.disabled;
  await render(<><UpdateNotice /><LatestUpdate /><ReloadGuard /></>);
  expect(locked()).toBe(false);
  expect(calls("self_update_check")).toHaveLength(1);
  expect(host.textContent).toContain("commit aaaaaaaaaaaa");
  await click("Update to latest");
  await click("Update now");
  expect(host.querySelector("dialog")).toBeNull();
  stage = "build_app";
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(host.textContent).toContain("Building the app…");
  expect(host.textContent).toContain("Updating…");
  expect(button("Check for updates")!.disabled).toBe(true);
  expect(locked()).toBe(true);
  await act(async () => fail("Building the app failed."));
  expect(locked()).toBe(false);
  const alert = host.querySelector('[role="alert"]')!;
  expect(alert.textContent).toContain("Building the app failed.");
  expect(alert.textContent).toContain(log);
  expect(button("Update to latest")!.disabled).toBe(false);
});

test.each([["up_to_date", "latest commit on main"], ["ahead", "never downgrades"]] as const)("%s offers no update", async (state, words) => {
  answer = async () => ({ ...found, state });
  await render(<><UpdateNotice /><LatestUpdate /></>);
  expect(host.textContent).toContain(words);
  expect(button("Update available")).toBeUndefined();
  expect(button("Update to latest")!.disabled).toBe(true);
});

test("a failed check is shown in Settings and the menu checks again", async () => {
  answer = async () => { throw "Could not reach the repository."; };
  await render(<LatestUpdate />);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("Could not reach");
  answer = async () => found;
  await act(async () => { window.dispatchEvent(new Event("check-for-updates")); });
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await click("Check for updates");
  expect(calls("self_update_check")).toHaveLength(3);
});

test("rollback shows each part and swaps only after confirmation", async () => {
  rollback = swap;
  await render(<LatestUpdate />);
  await click("Roll back…");
  const dialog = host.querySelector("dialog")!.textContent;
  expect(dialog).toContain("This Mac app");
  expect(dialog).toContain("Linux aarch64 helper");
  expect(dialog).toContain("commit cccccccccccc");
  expect(dialog).toContain("Older build");
  await click("Cancel");
  expect(calls("self_update_rollback")).toEqual([]);
  await click("Roll back…");
  await click("Confirm rollback");
  expect(calls("self_update_rollback")).toEqual([["self_update_rollback", { id: "swap-1" }]]);
  expect(host.textContent).toContain("Rolled back. Reopening nikothine");
  expect(button("Check for updates")!.disabled).toBe(true);
});

test("rollback works offline and reports a failure", async () => {
  rollback = swap;
  answer = async () => { throw "offline"; };
  const usual = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string) => {
    if (command === "self_update_rollback") throw "The rollback failed.";
    return usual(command);
  });
  await render(<LatestUpdate />);
  await click("Roll back…");
  await click("Confirm rollback");
  expect(host.textContent).toContain("The rollback failed.");
  expect(button("Roll back…")!.disabled).toBe(false);
});

test("a commit rolled back from is not announced but can be installed", async () => {
  answer = async () => ({ ...found, skipped: true });
  await render(<><UpdateNotice /><LatestUpdate /></>);
  expect(host.textContent).not.toContain("Update available");
  expect(host.textContent).toContain("You rolled back from commit bbbbbbbbbbbb");
  await click("Install again…");
  await click("Install again");
  expect(calls("self_update_install")).toEqual([["self_update_install", { commit: found.latest, force: true }]]);
});

test("skipped helpers are explained before reopening", async () => {
  answer = async () => ({ ...found, helpers: ["linux-x86_64"] });
  installing = async () => ({ ...installed, helpers_skipped: "Linux helpers (x86_64) were skipped." });
  await render(<><UpdateNotice /><LatestUpdate /></>);
  await click("Update to latest");
  expect(host.querySelector("dialog")!.textContent).toContain("Linux x86_64 helper");
  await click("Update now");
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("were skipped");
  expect(button("Reopen to finish")).toBeDefined();
  await click("Reopen now");
  expect(calls("self_update_restart")).toHaveLength(1);
});

test("helpers left behind can catch up quietly", async () => {
  answer = async () => ({ ...found, state: "up_to_date", helpers: ["linux-aarch64"] });
  installing = async () => ({ ...installed, app_updated: false, cli_updated: false, restart: false, helpers_updated: ["/h"] });
  await render(<><UpdateNotice /><LatestUpdate /></>);
  expect(button("Update available")).toBeUndefined();
  await click("Update Linux helpers");
  await click("Update now");
  expect(host.textContent).toContain("Updated the Linux helpers.");
});

test("nothing is offered while another machine is selected", async () => {
  machine.destination = { host: "mini", port: null };
  await render(<><UpdateNotice /><LatestUpdate /></>);
  expect(host.innerHTML).toBe("");
  expect(invoke).not.toHaveBeenCalled();
});

const release = { version: "1.1.0", date: "2027-02-03T00:00:00Z", notes_url: "https://github.com/o/r/releases/tag/v1.1.0", size: 25_000_000, adds_cli: "/Users/me/.local/bin/nikothine" };
const signed: UpdateCheck = { ...found, current: "1.0.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600", branch: "", release };

test("a signed release shows its version, notes and download", async () => {
  answer = async () => signed;
  let finish!: (done: Installed) => void;
  installing = () => new Promise((resolve) => { finish = resolve; });
  const usual = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command: string, args?: unknown) => command === "self_update_notes" ? null
    : command === "self_update_status" ? { current: { version: signed.current, dirty: false, log, channel: "release" }, check: null, stage }
    : usual(command, args));
  await render(<><UpdateNotice /><LatestUpdate /></>);
  expect(host.textContent).toContain("Version 1.0.0");
  expect(host.textContent).toContain("nikothine 1.1.0 is available.");
  expect(host.textContent).not.toContain("commit");
  const notes = host.querySelector("a")!;
  expect(notes.getAttribute("href")).toBe(release.notes_url);
  await act(async () => notes.click());
  expect(calls("self_update_notes")).toHaveLength(1);
  await click("Update to 1.1.0");
  const dialog = host.querySelector("dialog")!.textContent;
  expect(dialog).toContain("25.0 MB");
  expect(dialog).toContain(".local/bin/nikothine");
  expect(dialog).not.toContain("commit");
  await click("Update now");
  expect(host.textContent).toContain("Downloading nikothine 1.1.0…");
  expect(host.textContent).toContain("Step 1 of 3");
  await act(async () => finish({ ...installed, version: "1.1.0+git.bbbbbbbbbbbb.built.2027-02-03.1801526400", restart: false }));
  expect(host.textContent).toContain("Now on version 1.1.0.");
});

test.each([
  [{ state: "up_to_date" }, "This is the latest version."],
  [{ state: "ahead" }, "newer than the latest release (1.1.0)"],
  [{ skipped: true }, "You rolled back from 1.1.0."],
] as const)("a signed release check %o reads plainly", async (change, words) => {
  answer = async () => ({ ...signed, ...change });
  await render(<LatestUpdate />);
  expect(host.textContent).toContain(words);
});
