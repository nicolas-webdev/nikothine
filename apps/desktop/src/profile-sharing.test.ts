import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { apiFor } from "./api";
import { canImport, exportSummary, setupProblem } from "./profile-sharing";
import { ImportedNotice } from "./screens/profile-sharing";
import type { Request } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: async (_command: string, { request }: { request: Request }) => {
    if (request.op !== "export_setup") throw new Error("Unexpected request");
    // The native machine clears the text when only the list of files was requested.
    return { text: request.preview ? "" : JSON.stringify(request.ids), included: [], left_out: [] };
  },
}));

test("the desktop share dialog requests usable text for the chosen profiles", async () => {
  const api = apiFor(1, () => {});
  const result = await api.previewExport(["selected"], false);
  expect(result.text).toBe('["selected"]');
});

test("partial and unrelated setup errors reveal none of the source", () => {
  for (const text of ['{"nikothine":1,"about":"private"', '{"private":true}', 'null',
    '{"nikothine":1,"profiles":{}}', '{"nikothine":1,"skills":[]}']) {
    const problem = setupProblem(text);
    expect(problem).toBeTruthy();
    expect(problem).not.toContain("private");
  }
  expect(setupProblem('{"nikothine":1,"profiles":[]}')).toBeNull();
  expect(setupProblem('{"nikothine":1,"skills":{}}')).toBeNull();
  expect(setupProblem("あ".repeat(7 * 1024 * 1024))).toContain("20 MB");
});

test("preview counts distinct exported names and UTF-8 bytes including the trailing newline", () => {
  const text = JSON.stringify({ profiles: [{ skills: ["é"] }, { skills: ["é", "two"] }], skills: { é: {}, two: {} } }) + "\n";
  expect(exportSummary(text)).toBe(`2 unique skills · ${Buffer.byteLength(text)} bytes`);
  expect(() => exportSummary('{"private"')).toThrow("The export is incomplete");
});

test("success links open the returned profile IDs, including replacements", () => {
  const profiles = ["dev", "old/id"].map((id) => ({ id, name: `Imported ${id}`, about: "", skills: [] }));
  const html = renderToStaticMarkup(createElement(ImportedNotice, { profiles, dismiss: () => {} }));
  expect(html).toContain("Imported 2 profiles");
  expect(html).toContain('href="#/profiles/dev"');
  expect(html).toContain('href="#/profiles/old%2Fid"');
  expect(html).toContain("Dismiss imported profiles");
});

test("replacing a profile needs approval for that exact preview, including after changing options", () => {
  const profile = { name: "Demo", skills: 0, missing: [], exists: true };
  const preview = { stamp: "before", profiles: [profile], skills: [], edits: [] };
  expect(canImport(preview, null)).toBe(false);
  expect(canImport(preview, "before")).toBe(true);
  expect(canImport({ ...preview, stamp: "after" }, "before")).toBe(false);
  expect(canImport({ ...preview, profiles: [{ ...profile, exists: false }] }, null)).toBe(true);
  expect(canImport({ ...preview, profiles: [] }, "before")).toBe(false);
});
