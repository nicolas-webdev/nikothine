export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return named[e.toLowerCase()] ?? all;
  });
}

export function textOf(html) {
  return decodeEntities(
    html.replace(/<(script|style|svg)[\s\S]*?<\/\1>/g, " ").replace(/<\/(p|li|h\d|td|th|tr|pre|div)>|<br\s*\/?>/g, " ").replace(/<[^>]+>/g, ""),
  )
    .replace(/\s+/g, " ")
    .trim();
}

/** Same anchors GitHub makes, so `page.md#anchor` works in both places. */
export function slugify(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

export function truncate(text, max = 160) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  // Japanese has few spaces, so it also breaks after its punctuation.
  const at = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("。") + 1, cut.lastIndexOf("、") + 1);
  return cut.slice(0, Math.max(at, max * 0.6)).replace(/[,;:.、。\s]+$/, "") + "…";
}

export const list = (items) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

const local = (ref, base) => (/^\/(?!\/)/.test(ref) ? `${base}${ref}` : ref);

/**
 * Moves every root-relative address in a finished page under `base`.
 * Templates write `/docs`; the page served on GitHub Pages says `/nikothine/docs`.
 * Escaped code holds no tags, so its text is left alone.
 */
export function rebase(html, base) {
  if (!base) return html;
  return html.replace(/<[a-z][^>]*>/gi, (tag) =>
    tag.replace(/(\s)(href|src|poster|srcset|data-light|data-index)=(["'])([^"']*)\3/gi, (_, sp, attr, q, val) => {
      const out = /^(srcset|data-light)$/i.test(attr)
        ? val.split(",").map((c) => c.replace(/^(\s*)(.*)$/s, (__, lead, rest) => lead + local(rest, base))).join(",")
        : local(val, base);
      return `${sp}${attr}=${q}${out}${q}`;
    }),
  );
}
