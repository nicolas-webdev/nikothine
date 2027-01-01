import { expect, test } from "vitest";
import type { Origin, Owner } from "./types";
import { originOf } from "./words";

const none: Origin = { repo: null, claimed: false, marketplace: null, maker: null };
const from = (owner: Owner, origin: Partial<Origin> = {}) => originOf({ id: "/me/.codex/skills/a", owner, origin: { ...none, ...origin } });

test("a repository comes first, and a claim of the plugin itself is marked", () => {
  const owner: Owner = { kind: "plugin", name: "vercel" };
  const market = { repo: "vercel/vercel-plugin", marketplace: "official" };
  expect(from(owner, market)).toEqual({ from: "vercel/vercel-plugin", how: "Plugin vercel from the marketplace official" });
  expect(from(owner, { ...market, claimed: true }).how).toContain("The plugin itself names the repository");
  expect(from(owner, { marketplace: "official" }).from).toBe("official");
});

test("without a record it says so, and names nobody as the author", () => {
  expect(from({ kind: "unknown" })).toEqual({
    from: "Added by hand",
    how: "No installer or repository is on record. You or an app put it there",
  });
  expect(from({ kind: "account" }).from).toBe("Your claude.ai account");
  expect(from({ kind: "account" }, { maker: "anthropic-example" }).from).toBe("Anthropic");
  const trashed = { id: "/me/.claude/skills/.trash/1/a", owner: { kind: "unknown" } as Owner, origin: none };
  expect(originOf(trashed).from).toBe("Old copy");
});

test("a skill installed with nikothine names its repository", () => {
  expect(from({ kind: "unknown" }, { installed_from: "a/skills" })).toEqual({ from: "a/skills", how: "Installed from GitHub with nikothine" });
});
