import { expect, test } from "vitest";
import { editorSkills, filterEditorSkills, profileChanges, profileConflict } from "./profile-edit";
import type { Profile } from "./types";

const saved: Profile = { id: "writing", name: "Writing", about: "Drafts", skills: ["missing", "writing"] };
const sources = new Map([
  ["writing", ["Team"]],
  ["review", ["Team"]],
  ["off", []],
]);
const loaded = new Set(["writing", "review"]);

test("adding another profile keeps both sets of unavailable names visible and existing skills unique", () => {
  const chosen = new Set([...saved.skills, "writing", "new-missing", "review"]);
  const names = editorSkills(saved.skills, sources, chosen);
  expect(names).toEqual(["missing", "writing", "new-missing", "off", "review"]);
  expect(filterEditorSkills(names, sources, loaded, chosen, "chosen", "missing", "")).toEqual(["missing", "new-missing"]);
});

test("selection and availability filters combine with name and source, and distinguish off from missing", () => {
  const chosen = new Set(saved.skills);
  const names = editorSkills(saved.skills, sources, chosen);
  expect(filterEditorSkills(names, sources, loaded, chosen, "unchosen", "loaded", " RE Team ")).toEqual(["review"]);
  expect(filterEditorSkills(names, sources, loaded, chosen, "all", "off", "")).toEqual(["off"]);
  expect(filterEditorSkills(names, sources, loaded, chosen, "chosen", "off", "")).toEqual([]);
  expect(filterEditorSkills(names, sources, loaded, chosen, "all", "any", "TEAM")).toEqual(["writing", "review"]);
});

test("the review includes equal-count substitutions, additions and removals hidden by a filter", () => {
  expect(profileChanges(saved, saved.name, saved.about, new Set(["writing", "review"]))).toEqual({
    dirty: true, added: ["review"], removed: ["missing"],
  });
  expect(profileChanges(saved, saved.name, saved.about, new Set()).removed).toEqual(saved.skills);
});

test("only changes that would be saved make a draft dirty", () => {
  const same = new Set(["writing", "missing"]);
  expect(profileChanges(saved, " Writing", "Drafts ", same).dirty).toBe(false);
  expect(profileChanges(saved, "New name", "Drafts", same).dirty).toBe(true);
  expect(profileChanges(saved, "Writing", "", same).dirty).toBe(true);
});

test("fresh reads catch a rename, a description or membership change, or deletion of the same id", () => {
  expect(profileConflict(saved, [{ ...saved, name: "Other" }])).toBe("changed");
  expect(profileConflict(saved, [{ ...saved, about: "Changed" }])).toBe("changed");
  expect(profileConflict(saved, [{ ...saved, skills: ["writing", "review"] }])).toBe("changed");
  expect(profileConflict(saved, [{ ...saved, id: "other" }])).toBe("deleted");
  expect(profileConflict(saved, [{ ...saved, skills: ["writing", "missing"] }])).toBeNull();
  expect(profileConflict({ ...saved, id: "" }, [])).toBeNull();
});
