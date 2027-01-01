// @vitest-environment happy-dom
import { expect, test } from "vitest";
import type { Data } from "../app";
import { nextStep } from "./home";

type Input = Parameters<typeof nextStep>[0];
function input(o: { issues?: number; waiting?: number; changed?: number; unread?: boolean; checking?: boolean } = {}): Input {
  return {
    issues: Array.from({ length: o.issues ?? 0 }, () => ({ fix: {} })),
    scan: { problems: o.unread ? ["unreadable"] : [] },
    cloud: { waiting: o.waiting ?? 0, connection: o.checking ? null : { repo: null }, error: null, busy: false, plan: null },
    intent: { comparison: { changed: o.changed ?? 0, skillChanges: [] } },
  } as unknown as Data;
}

test("problems come first, then GitHub, then changed differences", () => {
  expect(nextStep(input({ issues: 3, waiting: 2, changed: 1 }), false)).toMatchObject({ title: "3 problems to fix", action: { href: "#/repair" } });
  expect(nextStep(input({ issues: 1 }), false).title).toBe("1 problem to fix");
  expect(nextStep(input({ waiting: 2, changed: 1 }), false).action?.href).toBe("#/sync/github");
  expect(nextStep(input({ changed: 1 }), false)).toMatchObject({ title: "1 kept difference changed", action: { href: "#/sync?view=servers" } });
});

test("problems without a repair are to look at, and warnings for authors are not counted", () => {
  const with_ = (issues: object[]) => nextStep({ ...input(), issues } as unknown as Input, false);
  expect(with_([{ fix: null }]).title).toBe("1 problem to look at");
  expect(with_([{ fix: { error: "no" } }]).title).toBe("1 problem to look at");
  expect(with_([{ fix: null }, { fix: {} }]).title).toBe("2 problems to fix");
  expect(with_([{ fix: null, sourceOnly: true }])).toEqual({ title: "Everything looks good", note: "Nothing urgent right now." });
  expect(with_([{ fix: {} }, { fix: null, sourceOnly: true }]).title).toBe("1 problem to fix");
});

test("without anything urgent there is no action", () => {
  expect(nextStep(input(), false)).toEqual({ title: "Everything looks good", note: "Nothing urgent right now." });
  expect(nextStep(input({ checking: true }), false).note).toBe("Checking GitHub sync…");
  expect(nextStep(input({ checking: true }), true).note).toBe("Nothing urgent right now.");
  expect(nextStep(input({ unread: true }), false).title).toBe("Some settings could not be read");
});
