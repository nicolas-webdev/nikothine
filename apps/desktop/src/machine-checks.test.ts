// @vitest-environment happy-dom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { checkAge, comparisonResult, comparisonWords, machineStatus, observeMachine, recordComparison, useMachineChecks } from "./machine-checks";
import type { Inventory } from "./types";

const known: Inventory = {
  incomplete: false, files: [], batch_changes: true,
  servers: [{ agent: "codex", name: "work", identity: "service", on: true, editable: true, public: null }],
};
const none = { ...known, servers: [] };

test("a machine summary separates unknown switches, empty and incomplete scans from matches", () => {
  const partial = comparisonResult(known, { ...known, incomplete: true });
  const unknown = comparisonResult(known, { ...known, servers: [{ ...known.servers[0]!, on: null }] });
  expect(comparisonWords(partial)).toBe("Incomplete scan");
  expect(comparisonWords(unknown)).toBe("1 unverified");
  expect(comparisonWords(comparisonResult(none, none))).toBe("Nothing to compare");
  expect(comparisonWords(comparisonResult(known, known))).toBe("Items matched");
  expect(machineStatus([partial, unknown, undefined])?.status).toBe("2 to review · 1 unchecked");
  expect(machineStatus([comparisonResult(known, known), undefined])?.status).toBe("1 of 2 checked");
  expect(machineStatus([undefined])).toBeNull();
});

test("pair results follow the two endpoints across swaps and remember a failed check without file names", () => {
  const other = { host: "lab", port: 222 };
  const Row = () => {
    const [one, two] = useMachineChecks(other, [null, { host: "lab", port: null }]);
    return JSON.stringify([one, two]);
  };
  const output = () => renderToStaticMarkup(createElement(Row));
  recordComparison("This Mac", "lab:222", comparisonResult(none, known));
  expect(output()).toContain("differences&quot;:1");
  expect(output()).toContain(",null]");
  expect(output()).not.toContain("work");
  recordComparison("lab:222", "This Mac", null);
  expect(output()).toContain("failed");
});

test("a stale result never reassures Home that machines still match", () => {
  const old = { ...comparisonResult(known, known), at: new Date(Date.now() - 86_400_000) };
  expect(machineStatus([old])?.status).toContain("1 stale");
  expect(machineStatus([old])?.about).not.toContain("matched");
});

test("a scan change invalidates a recent match without waiting for it to expire", () => {
  const at = new Date(Date.now() - 3_600_000);
  expect(checkAge(at)).toBe("1 hr ago");
  recordComparison("This Mac", "studio", { ...comparisonResult(known, known), at }, "0000000000000001");
  const summary = (stamp: string) => {
    const Row = () => machineStatus(useMachineChecks(null, [{ host: "studio", port: null }], stamp))?.status;
    return renderToStaticMarkup(createElement(Row));
  };
  expect(summary("0000000000000001")).toBe("1 of 1 checked");
  expect(summary("0000000000000002")).toBe("1 stale");
});

test("a result recorded from the other side also goes stale after a local change", () => {
  const summary = (host: string, stamp: string) => {
    const Row = () => machineStatus(useMachineChecks(null, [{ host, port: null }], stamp))?.status;
    return renderToStaticMarkup(createElement(Row));
  };
  recordComparison("early", "This Mac", comparisonResult(known, known), "000000000000000a");
  expect(summary("early", "0000000000000001")).toBe("1 of 1 checked");
  observeMachine(null, "0000000000000001");
  recordComparison("late", "This Mac", comparisonResult(known, known), "000000000000000a");
  for (const host of ["early", "late"]) {
    expect(summary(host, "0000000000000001")).toBe("1 of 1 checked");
    expect(summary(host, "0000000000000002")).toBe("1 stale");
  }
});

test("only a bounded, redacted summary survives reload and corrupt rows are ignored", async () => {
  for (let i = 0; i < 130; i++) recordComparison("This Mac", "private-host" + i, null);
  recordComparison("user@private-host", "This Mac", comparisonResult(known, none));
  const stored = localStorage.getItem("machine-checks-v1")!;
  expect(JSON.parse(stored)).toHaveLength(128);
  expect(stored).not.toMatch(/private-host|user@|This Mac|work|service/);
  const reload = async () => {
    vi.resetModules();
    const { useMachineChecks: restored } = await import("./machine-checks");
    const Row = () => restored(null, [{ host: "user@private-host", port: null }])[0]?.differences ?? "empty";
    return renderToStaticMarkup(createElement(Row));
  };
  expect(await reload()).toBe("1");
  localStorage.setItem("machine-checks-v1", stored.replaceAll('"differences":1', '"differences":-1'));
  expect(await reload()).toBe("empty");
});
