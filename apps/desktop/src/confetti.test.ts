import { expect, test } from "vitest";
import { reachedZero } from "./confetti";

const one = { scan: "first", open: 1, whole: true };
const none = { scan: "second", open: 0, whole: true };

test("confetti is for a new scan that shows the last problem gone", () => {
  expect(reachedZero(one, none)).toBe(true);
});

test("there is none for a Mac that had no problem, for ignoring, or for a scan with a gap", () => {
  expect(reachedZero(null, none)).toBe(false);
  expect(reachedZero({ ...one, open: 0 }, none)).toBe(false);
  expect(reachedZero(one, { ...none, open: 1 })).toBe(false);
  expect(reachedZero(one, { ...none, scan: one.scan })).toBe(false);
  expect(reachedZero(one, { ...none, whole: false })).toBe(false);
});
