import { expect, test } from "vitest";
import {
  buildStatus,
  canUpdateLocal,
  confirmLabel,
  helperLabel,
  direction, remoteVersion, versionLabel,
  localState,
  localUpdates,
  partOutdated,
  planFor,
  remoteUpdate,
} from "./updates";
import type { Local, Part, Updated } from "./types";

const local = (over: Partial<Local> = {}): Local => ({
  path: "/Applications/nikothine.app",
  installed: "old",
  version: "0.1.0",
  available: "new",
  available_version: "0.1.0",
  built: 1,
  cli: null,
  helpers: [],
  restart: true,
  ...over,
});

const current = (over: Partial<Local> = {}): Local => local({ installed: "new", available: "new", ...over });

const part = (over: Partial<Part> = {}): Part => ({
  id: "cli",
  path: "/usr/local/bin/nikothine",
  installed: "old",
  version: "0.1.0",
  available: "new",
  available_version: "0.2.0",
  built: 2,
  ...over,
});

const remote = (over: Partial<Updated> = {}): Updated => ({
  host: "mini",
  port: null,
  os: "Darwin",
  arch: "arm64",
  path: "~/Applications/nikothine.app",
  installed: "old",
  version: "0.1.0",
  available: "new",
  backup: null,
  other_copy: false,
  ...over,
});

test("a newer local build is an available update and the same build is current", () => {
  expect(localState(local())).toEqual({ text: "Update available", tone: "limited" });
  expect(localState(local({ available: "old" }))).toEqual({ text: "Up to date", tone: "loaded" });
  expect(localState(local({ installed: null }))).toEqual({ text: "Update available", tone: "limited" });
  expect(canUpdateLocal(local())).toBe(true);
  expect(canUpdateLocal(local({ available: "old" }))).toBe(false);
  expect(canUpdateLocal(null)).toBe(false);
});

test("a part is outdated when an available build differs from the installed one", () => {
  expect(partOutdated(part())).toBe(true);
  expect(partOutdated(part({ available: null }))).toBe(false);
  expect(partOutdated(part({ installed: null }))).toBe(true);
  expect(partOutdated(part({ installed: "old", available: "old" }))).toBe(false);
  expect(partOutdated(part({ installed: "new", available: "new" }))).toBe(false);
});

test("local update state includes the CLI and helpers", () => {
  const cliOutdated = current({ cli: part() });
  expect(canUpdateLocal(cliOutdated)).toBe(true);
  expect(localState(cliOutdated)).toEqual({ text: "Update available", tone: "limited" });

  const helperOutdated = current({
    helpers: [part({ id: "linux-aarch64", path: "/usr/local/lib/nikothine/linux-aarch64" })],
  });
  expect(canUpdateLocal(helperOutdated)).toBe(true);
  expect(localState(helperOutdated)).toEqual({ text: "Update available", tone: "limited" });

  const cliWithoutAppBuild = current({ available: null, cli: part() });
  expect(canUpdateLocal(cliWithoutAppBuild)).toBe(true);
  expect(localState(cliWithoutAppBuild)).toEqual({ text: "Update available", tone: "limited" });

  const upToDate = current({
    cli: part({ installed: "new", available: "new" }),
    helpers: [part({ id: "linux-x86_64", path: "/usr/local/lib/nikothine/linux-x86_64", installed: "new", available: "new" })],
  });
  expect(canUpdateLocal(upToDate)).toBe(false);
  expect(localState(upToDate)).toEqual({ text: "Up to date", tone: "loaded" });

  const noBuild = current({ available: null });
  expect(canUpdateLocal(noBuild)).toBe(false);
  expect(localState(noBuild)).toEqual({ text: "No local build", tone: "neutral" });
});

test("local updates list the app, CLI and outdated helpers in order", () => {
  const fixture = local({
    path: "/Applications/nikothine.app",
    installed: "app-old",
    available: "app-new",
    cli: part({ id: "cli", path: "/usr/local/bin/nikothine", installed: "cli-old", available: "cli-new" }),
    helpers: [
      part({ id: "linux-aarch64", path: "/usr/local/lib/nikothine/linux-aarch64", installed: "arm-old", available: "arm-new" }),
      part({ id: "linux-x86_64", path: "/usr/local/lib/nikothine/linux-x86_64", installed: "same", available: "same" }),
    ],
  });
  expect(localUpdates(fixture)).toMatchObject([
    { id: "app", label: "This Mac app", path: "/Applications/nikothine.app", installed: "app-old", available: "app-new" },
    { id: "cli", label: "This Mac CLI", path: "/usr/local/bin/nikothine", installed: "cli-old", available: "cli-new" },
    { id: "linux-aarch64", label: "Linux aarch64 helper", path: "/usr/local/lib/nikothine/linux-aarch64", installed: "arm-old", available: "arm-new" },
  ]);
  expect(localUpdates(current({
    cli: part({ installed: "old", available: "new" }),
    helpers: [part({ id: "linux-x86_64", path: "/helper", installed: null, available: "fresh" })],
  }))).toMatchObject([
    { id: "cli", label: "This Mac CLI", path: "/usr/local/bin/nikothine", installed: "old", available: "new" },
    { id: "linux-x86_64", label: "Linux x86_64 helper", path: "/helper", installed: null, available: "fresh" },
  ]);
  expect(helperLabel("linux-aarch64")).toBe("Linux aarch64 helper");
  expect(helperLabel("linux-x86_64")).toBe("Linux x86_64 helper");
  expect(helperLabel("other")).toBe("other");
});

test("remote updates skip missing installs and ambiguous copies", () => {
  expect(remoteUpdate(remote())).toBe(true);
  expect(remoteUpdate(remote({ installed: null }))).toBe(false);
  expect(remoteUpdate(remote({ available: "old" }))).toBe(false);
  expect(remoteUpdate(remote({ other_copy: true }))).toBe(false);
});

test("build metadata is independent of file timestamps and legacy versions remain readable", () => {
  const older = "0.1.0+git.aaaaaaaaaaaa.built.2026-12-31.1798675200";
  const newer = "0.1.0+git.bbbbbbbbbbbb.built.2027-01-01.1798761600";
  expect(versionLabel(newer)).toBe("0.1.0 · commit bbbbbbbbbbbb · built 2027-01-01 UTC");
  expect(versionLabel("0.1.0")).toBe("0.1.0");
  expect(direction(older, newer)).toBe("Newer build");
  expect(direction(newer, older)).toBe("Older build");
  expect(direction("0.2.0", "0.10.0")).toBe("Upgrade");
  expect(direction("1.0.0", newer)).toBe("Downgrade");
  expect(direction("0.1.0", newer)).toBe("Unknown direction");
  expect(direction(null, newer)).toBe("Unknown direction");
  expect(direction("0.2.0-beta", "0.1.0")).toBe("Unknown direction");
  expect(remoteVersion(local(), remote())).toBe("0.1.0");
  expect(remoteVersion(local(), remote({ available: "other" }))).toBeNull();
});

test("the update plan covers This Mac, managed machines, or both", () => {
  const ready = remote();
  expect(planFor(local(), [ready])).toMatchObject({ kind: "all", targets: [ready] });
  expect(planFor(local(), [])).toMatchObject({ kind: "local" });
  expect(planFor(local({ available: "old" }), [ready])).toMatchObject({ kind: "machines", action: "install", targets: [ready] });
  expect(planFor(local({ available: "old" }), [])).toBeNull();
  expect(buildStatus(ready)).toEqual({ text: "Update available", tone: "limited" });
  expect(buildStatus(remote({ installed: "new" }))).toEqual({ text: "Up to date", tone: "loaded" });
});

test("the update plan includes CLI and helper updates alongside managed machines", () => {
  const ready = remote();
  const cliOutdated = current({ cli: part() });
  expect(planFor(cliOutdated, [ready])).toEqual({ kind: "all", report: cliOutdated, targets: [ready] });
  expect(planFor(cliOutdated, [])).toEqual({ kind: "local", report: cliOutdated });
  expect(planFor(cliOutdated, [remote({ other_copy: true })])).toEqual({ kind: "local", report: cliOutdated });

  const helperOutdated = current({
    helpers: [part({ id: "linux-aarch64", path: "/usr/local/lib/nikothine/linux-aarch64" })],
  });
  expect(planFor(helperOutdated, [])).toEqual({ kind: "local", report: helperOutdated });

  const upToDate = current();
  expect(planFor(upToDate, [ready])).toMatchObject({ kind: "machines", action: "install", targets: [ready] });
  expect(planFor(upToDate, [])).toBeNull();
});

test("confirm labels name the whole update for This Mac and remote actions", () => {
  expect(confirmLabel({ kind: "local", report: local() })).toBe("Confirm update");
  expect(confirmLabel({ kind: "all", report: local(), targets: [remote()] })).toBe("Confirm update");
  expect(confirmLabel({ kind: "machines", action: "install", targets: [remote()] })).toBe("Confirm update");
  expect(confirmLabel({ kind: "machines", action: "rollback", targets: [remote()] })).toBe("Confirm rollback");
  expect(confirmLabel({ kind: "machines", action: "uninstall", targets: [remote()] })).toBe("Confirm uninstall");
});

test("releases read as plain versions", async () => {
  const { helperNote, megabytes, releaseLabel, releaseNumber } = await import("./updates");
  const stamped = "1.2.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600";
  expect(releaseNumber(stamped)).toBe("1.2.0");
  expect(releaseLabel(stamped)).toBe("Version 1.2.0 · 2027-01-01");
  expect(releaseLabel(null)).toBe("Version unknown");
  expect(megabytes(12_340_000)).toBe("12.3 MB");
  const helper = { id: "linux-aarch64", path: "/Applications/nikothine.app/Contents/Resources/helpers/linux-aarch64/nikothine" } as Part;
  expect(helperNote(null)).toBeNull();
  expect(helperNote({ helpers: [helper] } as unknown as Local)).toContain("come with the app");
  expect(helperNote({ helpers: [] } as unknown as Local)).toContain("nikothine update <host>");
});

test("a Mac with the other chip gets its app from the release", async () => {
  const { build, chipNote, setReleaseChannel } = await import("./updates");
  const next = "1.2.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600";
  const intel = remote({ arch: "x86_64", available: `release:${next}` });
  expect(build(intel.available)).toBe("v1.2.0");
  expect(remoteVersion(local(), intel)).toBe(next);
  expect(remoteUpdate(intel)).toBe(true);
  expect(chipNote(intel)).toContain("Intel app for mini is downloaded");
  expect(chipNote(remote({ arch: "x86_64", available: null }))).toContain("no Intel build for mini");
  expect(chipNote(remote({ os: "Linux", arch: "x86_64", available: null }))).toBeNull();
  const kept = remote({ arch: "x86_64", available: "kept" });
  const here = local({ available_version: next });
  expect(remoteVersion(here, kept)).toBeNull();
  setReleaseChannel(true);
  try {
    expect(remoteVersion(here, kept)).toBe(next);
    expect(chipNote(kept)).toBeNull();
  } finally {
    setReleaseChannel(false);
  }
});
