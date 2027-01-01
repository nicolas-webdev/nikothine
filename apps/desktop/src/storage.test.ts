// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { activityKey, readActivity, recordOutcome } from "./activity";
import { setupsKey } from "./environments";
import { remember } from "./insights";
import { keptStore, skillChoices } from "./kept";
import { preference, savePreference } from "./library";
import { MANAGED, RECENT, managed } from "./machines";
import { setStorageKey } from "./server-sets";
import { type Backend, type Request, closeStorage, dismissStorage, durable, openStorage, storage, storageProblem, takeStored } from "./storage";
import { StorageBlocked, StorageNotice } from "./storage-notice";

/** Behaves like crates/core/src/app_data.rs. */
function disk() {
  const file = { entries: {} as Record<string, string>, revision: 0, migrated: false, broken: "" };
  const stamp = () => String(file.revision);
  const backend = (async (request: Request) => {
    if (file.broken) throw file.broken;
    if (request.op === "open") {
      if (!file.migrated) {
        file.entries = { ...request.legacy, ...file.entries };
        file.migrated = true;
        file.revision++;
      }
      return { stamp: stamp(), entries: { ...file.entries } };
    }
    if (request.op === "take") {
      if (file.entries[request.key] !== request.expected) return false;
      delete file.entries[request.key];
      file.revision++;
      return true;
    }
    if (request.op === "read") return request.stamp === stamp() ? null : { stamp: stamp(), entries: { ...file.entries } };
    let others = request.stamp !== stamp();
    const conflicts: string[] = [];
    for (const { key, expected, value } of request.changes) {
      const now = file.entries[key] ?? null;
      if (now === value) continue;
      if (now !== expected) { conflicts.push(key); others = true; continue; }
      if (value === null) delete file.entries[key];
      else file.entries[key] = value;
      file.revision++;
    }
    return { stamp: stamp(), conflicts, entries: others ? { ...file.entries } : null };
  }) as Backend;
  const elsewhere = (key: string, value: string) => { file.entries[key] = value; file.revision++; };
  return { file, backend, elsewhere };
}

afterEach(() => { closeStorage(); localStorage.clear(); });

const place = { item: { kind: "skill" as const, name: "notes" }, agent: "codex" as const };
const excluded = { mode: "excluded" as const, reason: "Mine", date: "2027-01-01" };

test("moves every durable value out of localStorage once", async () => {
  savePreference("This Mac", place, excluded);
  const kept: Record<string, string> = {
    [setupsKey]: "[]",
    [setStorageKey("/h", null)]: "[]",
    [MANAGED]: JSON.stringify([{ host: "work", port: null }]),
    [RECENT]: "[]",
    [keptStore("This Mac")]: "[]",
    [activityKey("/h", null)]: "[]",
    [activityKey("/h", null) + ":last"]: "{}",
    [activityKey("/h", null) + ":seen"]: "5",
    [JSON.stringify(["instruction-budget", "This Mac", "codex"])]: "4000",
    [JSON.stringify(["setup-v1", null, "/h"])]: "[]",
    "monitor-enabled": "yes",
    "monitor-approval": "{}",
    "machine-checks-v1": "[]",
    "last-sync": "not json",
    "nikothine.sharedRepository": "me/skills",
    "ignored-problems": "[]",
    "onboarding-dismissed": "yes",
    "some-unknown-key": "",
  };
  for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
  for (const key of ["theme", "sidebar-hidden", "ask-agent:work"]) localStorage.setItem(key, "x");

  const { file, backend } = disk();
  const mirror = await openStorage(backend);
  expect(file.entries).toMatchObject(kept);
  expect(Object.keys(file.entries)).toHaveLength(Object.keys(kept).length + 1);
  expect(storage.getItem("theme")).toBeNull();
  expect(localStorage.getItem(setupsKey)).toBe("[]");

  storage.removeItem(RECENT);
  await mirror.flush();
  closeStorage();
  await openStorage(backend);
  expect(storage.getItem(RECENT)).toBeNull();

  // A reset webview loses nothing.
  closeStorage();
  localStorage.clear();
  await openStorage(backend);
  expect(managed()).toEqual([{ host: "work", port: null }]);
  expect(preference("This Mac", place)).toEqual(excluded);
  expect(skillChoices("This Mac").notes?.excluded).toEqual(["codex"]);
});

test("writes through and survives a restart", async () => {
  const { file, backend } = disk();
  const mirror = await openStorage(backend);
  const key = activityKey("/h", null);
  storage.setItem("a", "1");
  storage.setItem("a", "2");
  storage.setItem("b", "1");
  storage.removeItem("b");
  recordOutcome(key, "Saved", "completed");
  recordOutcome(key, "Again", "completed");
  remember("history", { at: 1, items: {} });
  await mirror.flush();
  expect(storageProblem()).toBeNull();
  expect(file.entries.a).toBe("2");
  expect(file.entries.b).toBeUndefined();
  expect(localStorage.length).toBe(0);
  closeStorage();
  await openStorage(backend);
  expect(readActivity(key).map((row) => row.title)).toEqual(["Again", "Saved"]);
  expect(storage.getItem("history")).not.toBeNull();
});

test("a failed start opens nothing", async () => {
  const { file, backend } = disk();
  file.broken = "app-data.json is damaged";
  await expect(openStorage(backend)).rejects.toBe("app-data.json is damaged");
  file.broken = "";
  const unreadable = { ...storage, get length(): number { throw new Error("denied"); } };
  await expect(openStorage(backend, unreadable)).rejects.toThrow("denied");
  expect(file.migrated).toBe(false);
  expect(renderToStaticMarkup(createElement(StorageBlocked, { reason: "damaged", retry() {} }))).toContain("damaged");
});

test("shows failed writes and retries them", async () => {
  const { file, backend } = disk();
  const mirror = await openStorage(backend);
  file.broken = "disk full";
  storage.setItem("a", "1");
  await mirror.flush();
  expect(storage.getItem("a")).toBe("1");
  expect(storageProblem()).toEqual({ kind: "failed", reason: "disk full" });
  expect(renderToStaticMarkup(createElement(StorageNotice))).toContain("disk full");
  dismissStorage();
  expect(storageProblem()).not.toBeNull();
  file.broken = "";
  await mirror.refresh();
  expect(file.entries.a).toBe("1");
  expect(storageProblem()).toBeNull();
});

test("follows other processes and reports conflicts", async () => {
  const { file, backend, elsewhere } = disk();
  const mirror = await openStorage(backend);
  const heard = vi.fn();
  window.addEventListener("storage", heard);
  elsewhere("a", "theirs");
  await mirror.refresh();
  expect(storage.getItem("a")).toBe("theirs");
  expect(heard).toHaveBeenCalledTimes(1);

  elsewhere("a", "newer");
  storage.setItem("a", "mine");
  storage.setItem("a", "mine again");
  storage.setItem("b", "mine");
  await mirror.flush();
  window.removeEventListener("storage", heard);
  expect(file.entries).toEqual({ a: "newer", b: "mine" });
  expect(storage.getItem("a")).toBe("newer");
  expect(storageProblem()).toEqual({ kind: "conflict" });
  dismissStorage();
  expect(storageProblem()).toBeNull();
});

test("a one-time value is used only after it left the disk", async () => {
  const { file, backend, elsewhere } = disk();
  const mirror = await openStorage(backend);
  storage.setItem("once", "1");
  file.broken = "disk full";
  expect(await takeStored("once", "1")).toBe(false);
  file.broken = "";
  expect(await takeStored("once", "1")).toBe(true);
  expect(file.entries.once).toBeUndefined();
  expect(await takeStored("once", "1")).toBe(false);
  storage.setItem("once", "2");
  await mirror.flush();
  elsewhere("once", "3");
  expect(await takeStored("once", "2")).toBe(false);
  expect(storage.getItem("once")).toBe("3");
});

test("falls back to localStorage outside the desktop app", () => {
  storage.setItem("a", "1");
  expect(localStorage.getItem("a")).toBe("1");
  expect(durable("theme")).toBe(false);
});

test("only view preferences use localStorage directly", () => {
  const root = join(import.meta.dirname);
  const allowed = ["storage.ts", "theme.ts", "stored.ts", "ask.tsx", "install.tsx", "open-agent.tsx",
    "screens/compare.tsx", "screens/machine.tsx", "screens/skills.tsx"];
  const found = (readdirSync(root, { recursive: true }) as string[])
    .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test.") && !allowed.includes(name))
    .flatMap((name) => readFileSync(join(root, name), "utf8").split("\n")
      .filter((line) => line.includes("localStorage") && !(name === "app.tsx" && line.includes("HIDDEN")))
      .map((line) => `${name}: ${line.trim()}`));
  expect(found, "use `storage` from storage.ts for durable data").toEqual([]);
});
