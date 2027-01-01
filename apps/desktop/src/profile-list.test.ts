import { expect, test } from "vitest";
import { browseProfiles, compareSkills } from "./profile-list";

const profiles = [
  { id: "c", name: "Charlie", about: "", skills: [] },
  { id: "a", name: "Alpha", about: "Testing", skills: ["one", "two"] },
  { id: "b", name: "Bravo", about: "Testing", skills: ["one", "three", "four"] },
];
const browse = (filter: string) => browseProfiles(profiles, new Set(["one", "two"]), new Set(["two", "one"]), new URLSearchParams(filter));
const ids = (filter: string) => browse(filter).shown.map(({ profile }) => profile.id);

test("profile status counts respect search and differentiate exact matches, missing names and empty sets", () => {
  expect(browse("q=testing&status=missing").counts).toEqual({ all: 2, complete: 1, current: 1, empty: 0, missing: 1 });
  expect(ids("q=testing&status=missing")).toEqual(["b"]);
  expect(ids("status=current")).toEqual(["a"]);
  expect(ids("status=complete")).toEqual(["a"]);
  expect(ids("status=empty")).toEqual(["c"]);
  expect(ids("status=empty&q=one")).toEqual([]);
});

test("sorts are repeatable, tolerate invalid links and leave the original in place", () => {
  expect(ids("sort=reverse")).toEqual(["c", "b", "a"]);
  expect(ids("sort=most")).toEqual(["b", "a", "c"]);
  expect(ids("sort=least")).toEqual(["c", "a", "b"]);
  expect(ids("sort=missing")).toEqual(["b", "a", "c"]);
  expect(ids("sort=nope&status=constructor")).toEqual(["a", "b", "c"]);
  expect(profiles.map((p) => p.id)).toEqual(["c", "a", "b"]);
});

test("comparisons keep missing names and count shared skills once, including empty sets", () => {
  expect(compareSkills(["one", "two", "one"], ["three", "one"])).toEqual({
    left: ["two"], both: ["one"], right: ["three"],
  });
  expect(compareSkills([], [])).toEqual({ left: [], both: [], right: [] });
});
