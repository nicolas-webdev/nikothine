import { expect, test, vi } from "vitest";
import type { Api } from "./api";
import { reviewUpdates, previewAssignments } from "./library-batch";
import type { Document, Edition, Placement } from "./types";

const edition = (name: string): Edition => ({
  item: { kind: "skill", name }, digest: "old",
  upstream: { repo: "a/b", path: name, commit: "start" },
});
const doc = (name: string): Document => ({
  ...edition(name), files: { "SKILL.md": name }, programs: [],
});

test("group review isolates renamed and failed sources, keeping each original digest", async () => {
  const library = vi.fn(async request => {
    if (request.op === "diff") return { "SKILL.md": { lines: [] } };
    if (request.path === "offline") throw new Error("offline");
    return doc(request.path === "renamed" ? "other" : request.path);
  });
  const result = await reviewUpdates({ library } as unknown as Api, ["a", "renamed", "offline", "b"].map(edition));
  expect(result.reviews.map(r => [r.document.item, r.previous])).toEqual([[edition("a").item, "old"], [edition("b").item, "old"]]);
  expect(result.errors).toHaveLength(2);
  expect(library.mock.calls.filter(([r]) => r.op === "save")).toEqual([]);
});

test("preview only assigned missing or behind destinations and isolate a failed preview", async () => {
  const item = edition("a").item;
  const places: Placement[] = (["codex", "grok", "claude_code", "fx", "open_code", "antigravity"] as const).map(agent => ({ item, agent }));
  const previewLibrary = vi.fn(async delivery => {
    if (delivery.agent === "codex") throw new Error("now edited");
    return { stamp: "verified" };
  });
  const api = {
    checkLibrary: async () => [
      { state: "missing" }, { state: "present", digest: "old" }, { state: "present", digest: "mine" },
      { state: "blocked", reason: "installer" }, { state: "present", digest: "new" },
    ],
    library: async () => doc("a"), previewLibrary,
  };
  const result = await previewAssignments(api as unknown as Api, places.map(place => ({ place, baseline: "old", digest: "new" })));
  expect(previewLibrary.mock.calls.map(([delivery]) => delivery.agent)).toEqual(["codex", "grok"]);
  expect(result.plans).toMatchObject([{ delivery: { agent: "grok", baseline: "old" }, digest: "new", preview: { stamp: "verified" }, write: "update" }]);
  expect(result.skipped).toHaveLength(4);
});

test("a copy restored by Undo is previewed from its earlier baseline", async () => {
  const place: Placement = { item: edition("a").item, agent: "codex" };
  const api = { checkLibrary: async () => [{ state: "present", digest: "old" }], library: async () => doc("a"), previewLibrary: async () => ({ stamp: "s" }) };
  const { plans } = await previewAssignments(api as unknown as Api, [{ place, baseline: "new", earlier: ["old"], digest: "new" }]);
  expect(plans).toMatchObject([{ delivery: { baseline: "old" }, saved: "new", write: "update" }]);
});
