import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { brandOf } from "./brands";
import { COLLECTIONS, SERVERS } from "./popular";
import { BrandTile, NameTile } from "./tile";

test("featured collections and servers use bundled artwork or a neutral tile", () => {
  const neutral = ["DeepWiki", "Stripe"];
  for (const { title } of [...COLLECTIONS, ...SERVERS]) {
    const mark = brandOf(title);
    if (neutral.includes(title)) {
      expect(mark, title).toBeUndefined();
      continue;
    }
    expect(mark, title).toBeDefined();
    expect(mark?.src, title).not.toMatch(/^https?:|^\/\//);
  }
  for (const { title, name } of SERVERS) expect(brandOf(name), name).toBe(brandOf(title));
});

test("MCP registration spellings match whole names without branding unrelated servers", () => {
  for (const [label, service] of [
    ["node_repl", "Node.js"], ["mcp-server-notion", "Notion"], ["Notion MCP Server", "Notion"],
    ["google_drive", "GDrive"], ["Upstash Context7 MCP", "Context7"], ["Chrome DevTools MCP", "chrome-devtools"],
  ] as const) {
    expect(brandOf(label), label).toBeDefined();
    expect(brandOf(label), label).toBe(brandOf(service));
  }
  for (const label of ["Notion clone", "evil-github", "../../notion", "constructor", "https://github.com"])
    expect(brandOf(label)).toBeUndefined();
});

test("fallback initials and brand artwork have the same footprint and remain decorative", () => {
  const branded = renderToStaticMarkup(createElement(BrandTile, { name: "Notion", size: "lg" }));
  const profile = renderToStaticMarkup(createElement(NameTile, { name: "Notion", size: "lg" }));
  const unknown = renderToStaticMarkup(createElement(BrandTile, { name: "Local test", size: "lg" }));
  for (const html of [branded, profile, unknown]) {
    expect(html).toContain("size-11");
    expect(html).toContain("aria-hidden");
  }
  expect(branded).toContain('alt=""');
  expect(profile).not.toContain("<img");
  expect(unknown).not.toContain("<img");
});
