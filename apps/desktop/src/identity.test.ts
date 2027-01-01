import { describe, expect, it } from "vitest";
import { glyphOf, hueOf, lettersOf } from "./identity";

describe("the picture of a name", () => {
  it("is always the same, and shares its colour within a family", () => {
    expect(hueOf("audit-docs")).toBe(hueOf("audit-react"));
    expect(hueOf("Audit docs")).toBe(hueOf("audit-react"));
  });
  it("never looks like a warning", () => {
    for (let i = 0; i < 500; i++) {
      const hue = hueOf(`name${i}`);
      expect(hue).toBeGreaterThanOrEqual(150);
      expect(hue).toBeLessThanOrEqual(340);
    }
  });
  it("uses most colours for ordinary names", () => {
    const names = ["audit", "deploy", "draft", "fix", "plan", "review", "write", "test", "react", "git", "sql", "pdf", "web", "notes", "email", "design"];
    expect(new Set(names.map(hueOf)).size).toBeGreaterThan(4);
  });
  it("takes the last word that says what it is about", () => {
    expect(glyphOf("deploy-docs")).toBe("page");
    expect(glyphOf("audit-security")).toBe("shield");
    expect(glyphOf("zebra")).toBeNull();
  });
  it("falls back on letters, also for names without latin ones", () => {
    expect(lettersOf("zebra-lion")).toHaveLength(2);
    expect(lettersOf("日本語")).not.toBe("");
    expect(lettersOf("---")).not.toBe("");
    expect(hueOf("")).toBeGreaterThan(0);
  });
});
