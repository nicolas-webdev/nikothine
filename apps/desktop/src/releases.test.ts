import { expect, test } from "vitest";
import { channel, releases } from "./releases";

test("identifies explicit prerelease markers without guessing stable or latest", () => {
  for (const label of ["nightly", "canary", "alpha", "dev", "rc", "beta"]) {
    expect(channel("1.2.3-" + label + ".42")).toBe(label);
  }
  expect(channel("0.180.0")).toBeUndefined();
  expect(channel(null)).toBeUndefined();
  expect(channel("1.2.3-device")).toBeUndefined();
});

test("updates all six tools and only selects supported channels", () => {
  expect(Object.keys(releases["Update all"])).toHaveLength(6);
  expect(releases.Prerelease).toEqual({ grok: "grok update --alpha", fx: "fx upgrade --channel dev" });
  expect(releases.Stable.codex).toBeUndefined();
});

test("Claude updates always follow Claude Code’s own channel", () => {
  expect(Object.values(releases).flatMap(commands => commands.claude_code ?? [])).toEqual(["claude update"]);
});
