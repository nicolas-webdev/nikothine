import { expect, test } from "vitest";
import { screenKey } from "./shortcuts";

const key = (key: string, code: string, more: Partial<KeyboardEvent> = {}) =>
  screenKey({ metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key, code, ...more });

test("⌘1 to ⌘5 open the five sections in the order of the sidebar", () => {
  expect([1, 2, 3, 4, 5].map((n) => key(String(n), `Digit${n}`))).toEqual(["#/", "#/agents", "#/profiles", "#/sync", "#/activity"]);
  expect(key("6", "Digit6")).toBeNull();
  expect(key("9", "Digit9")).toBeNull();
});

test("⌘5 opens the problems while there are any", () => {
  const event = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, key: "5", code: "Digit5" };
  expect(screenKey(event, 2)).toBe("#/repair");
});

test("the place of the key counts, also where the digits need Shift", () => {
  expect(key("&", "Digit1")).toBe("#/");
});

test("⌘[ and ⌘] go back and forward", () => {
  expect(key("[", "BracketLeft")).toBe("back");
  expect(key("]", "BracketRight")).toBe("forward");
});

test("other keys and other modifiers do nothing", () => {
  expect(key("0", "Digit0")).toBeNull();
  expect(key("k", "KeyK")).toBeNull();
  expect(key("1", "Digit1", { metaKey: false })).toBeNull();
  expect(key("1", "Digit1", { shiftKey: true })).toBeNull();
  expect(key("1", "Digit1", { altKey: true })).toBeNull();
});
