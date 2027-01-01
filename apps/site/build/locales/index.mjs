import { esc } from "../html.mjs";
import en from "./en.mjs";
import ja from "./ja.mjs";

export { en, ja };
export const locales = [en, ja];

/** The public path of a language-independent route, such as "/docs/sync". */
export const localRoute = (t, route) => `${t.prefix}${route}`;

/**
 * Pairs each English heading anchor of a page with the anchor of the same
 * heading in the translation. Headings correspond by position, so the map is
 * empty when the two pages are not structured alike.
 */
export function anchorMap(from, to) {
  const alike = from.length === to.length && from.every((h, i) => h.depth === to[i].depth);
  return new Map(alike ? from.map((h, i) => [h.id, to[i].id]) : []);
}

/** Include one destination per language on each translated heading. */
export function linkHeadings(variants) {
  for (const [lang, page] of variants) {
    const attrs = new Map();
    for (const [target, translation] of variants) {
      if (target === lang) continue;
      for (const [id, other] of anchorMap(page.headings, translation.headings)) {
        const key = esc(id);
        const attr = ` data-alt-${target.toLowerCase()}="${esc(other)}"`;
        attrs.set(key, (attrs.get(key) ?? "") + attr);
      }
    }
    page.html = page.html.replace(/<h[2-6] id="([^"]+)"/g, (start, id) => start + (attrs.get(id) ?? ""));
  }
}
