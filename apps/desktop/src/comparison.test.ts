import { test, expect } from "vitest";
import { checkedFiles, compareMachines } from "./comparison";
import type { FileInfo, Inventory, Registration } from "./types";

const skill: FileInfo = {
  file: { kind: "skill", name: "draft" }, owner: { kind: "unknown" },
  states: [["codex", "green"]], digest: "folder", main: "main", protected: null, loaded: ["codex"], switchable: ["codex"],
};
const server: Registration = {
  name: "figma", agent: "codex", public: "figma", identity: "target", on: true, editable: true,
};
const inventory = (files: FileInfo[] = [], servers: Registration[] = []): Inventory => ({ files, servers, incomplete: false, batch_changes: true });

test("direction is explicit and copying never deletes an item unique to the destination", () => {
  const source = inventory([skill]);
  const target = inventory([{ ...skill, file: { kind: "instruction", name: ".codex/AGENTS.md" } }]);
  for (const [a, b] of [[source, target], [target, source]] as const) {
    const [add, keep] = compareMachines(a, b);
    expect(add?.match).toEqual({ kind: "file", source: a.files[0] });
    expect(keep?.state).toBe("Destination only");
    expect(keep?.match).toBeUndefined();
  }
});

test("a changed script matters, and matching managed skills can still sync a supported switch", () => {
  const source = inventory([skill]);
  const changed = { ...skill, digest: "changed" };
  expect(compareMachines(source, inventory([changed]))[0]?.state).toBe("Different content");
  const managed = { ...skill, digest: null, protected: "managed" };
  expect(compareMachines(source, inventory([{ ...managed, main: "other" }]))[0]?.match).toBeUndefined();
  expect(compareMachines(source, inventory([{ ...managed, loaded: [] }]))[0]?.match)
    .toEqual({ kind: "switch", name: "draft", agent: "codex", on: true });
  expect(compareMachines(source, inventory([{ ...managed, loaded: [], switchable: [] }]))[0]?.match).toBeUndefined();
});

test("matching only SKILL.md never counts as a verified folder match", () => {
  const managed = { ...skill, digest: null, protected: "managed" };
  const row = compareMachines(inventory([managed]), inventory([managed]))[0]!;
  expect(row.state).toBe("Partial match");
  expect(row.reason).toContain("Other files");
  expect(row.match).toBeUndefined();
  const rule = { ...managed, file: { kind: "instruction" as const, name: ".codex/AGENTS.md" } };
  expect(compareMachines(inventory([rule]), inventory([rule]))[0]?.state).toBe("Same");
});

test("a peer can only send back the selected items at their compared versions", () => {
  const one = { file: skill.file, digest: "one" };
  const two = { file: { kind: "instruction" as const, name: ".codex/AGENTS.md" }, digest: "two" };
  const files = [one, two].map(source => ({ source, text: "" }));
  expect(checkedFiles([one, two], files)).toBe(files);
  for (const wrong of [[], [one], [two, one], [one, { ...two, digest: "three" }], [one, { ...one, digest: two.digest }]])
    expect(() => checkedFiles(wrong, files)).toThrow(/Compare again/);
});

test("only match a switch on the same unambiguous target, and add only public services", () => {
  const compare = (from: Registration, ...to: Registration[]) =>
    compareMachines(inventory([], [from]), inventory([], to))[0];
  expect(compare(server)?.match?.kind).toBe("register");
  expect(compare({ ...server, public: null })?.match).toBeUndefined();
  const off = { ...server, on: false };
  expect(compare(server, off)?.match?.kind).toBe("server");
  expect(compare(server, { ...off, identity: "other" })?.state).toBe("Different target");
  expect(compare(server, { ...off, editable: false })?.match).toBeUndefined();
  expect(compare(server, off, server)?.match).toBeUndefined();
  expect(compare(server, { ...server, on: null })?.state).toBe("Unknown");
});
