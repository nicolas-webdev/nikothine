import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { MovedNotice } from "./moved";
import { currentNames, dateLocale } from "./words";

test("a moved agent folder is named with the folder nikothine uses", () => {
  expect(renderToStaticMarkup(createElement(MovedNotice, {}))).toBe("");
  const html = renderToStaticMarkup(createElement(MovedNotice, { moved: [{ agent: "codex", variable: "CODEX_HOME", standard: "~/.codex" }] }));
  expect(html).toContain("CODEX_HOME");
  expect(html).toContain("~/.codex");
  expect(html).toContain("Codex");
});

test("dates keep English words in the reader's region", () => {
  expect(dateLocale("en-US")).toBe("en-US");
  expect(dateLocale("de-DE")).toBe("en-DE");
  expect(dateLocale("not a locale")).toBe("en");
});

test("scans from older helpers use current agent names", () => {
  const scan = currentNames({ agents: [{ id: "grok" as const, name: "Grok" }], unsupported: [{ name: "Cursor" }, { name: "Kiro" }] });
  expect(scan).toEqual({ agents: [{ id: "grok", name: "Grok Build" }], unsupported: [{ name: "Kiro" }] });
});
