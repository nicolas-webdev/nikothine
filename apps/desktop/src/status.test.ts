import { expect, test } from "vitest";
import type { Issue } from "./issues";
import { statusOf } from "./status";

const issue = (effect: "limits" | "blocks") => ({ effect }) as Issue;
const at = new Date(2026, 11, 27, 14, 40);

test("the menu bar shows the worst problem and the number of open ones", () => {
  expect(statusOf([issue("limits"), issue("limits")], true, at)).toMatchObject({ mark: "warn", count: "2", problems: "2 open problems" });
  expect(statusOf([issue("limits"), issue("blocks")], true, at).mark).toBe("bad");
  expect(statusOf([], true, at)).toMatchObject({ mark: "ok", count: null });
});

test("it never says that all is well when something was not read", () => {
  expect(statusOf(null, true, null).mark).toBe("unread");
  expect(statusOf([], false, at).mark).toBe("unread");
});

test("warnings for skill authors are not counted", () => {
  const warning = { effect: "blocks", sourceOnly: true } as Issue;
  expect(statusOf([warning], true, at)).toMatchObject({ mark: "ok", count: null });
  expect(statusOf([warning, issue("limits")], true, at)).toMatchObject({ mark: "warn", count: "1" });
});
