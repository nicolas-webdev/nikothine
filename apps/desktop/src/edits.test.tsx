import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Change } from "./edits";
import type { Edit } from "./types";

it("never shows a line that stays as added", () => {
  const edit = {
    path: "/home/me/a.md",
    what: { kind: "edit" },
    lines: [{ line: 1, lines: [
      { side: "both", text: "stays" },
      { side: "first", text: "goes" },
      { side: "second", text: "comes" },
    ] }],
  } as unknown as Edit;
  const html = renderToStaticMarkup(<Change edit={edit} home="/home/me" />);
  expect(html.match(/bg-added/g)).toHaveLength(1);
  expect(html.match(/bg-removed/g)).toHaveLength(1);
  expect(html).toContain("Added: </span>");
  expect(html.indexOf("stays")).toBeLessThan(html.indexOf("bg-removed"));
});
