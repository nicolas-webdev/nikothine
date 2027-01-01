const squash = (s) => s.replace(/[\s-]+/g, "");
const words = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** Ranks entries: every word must appear; titles and headings weigh more. */
export function search(index, query, limit = 12) {
  const terms = words(query);
  if (!terms.length) return [];
  const hits = [];
  for (const e of index) {
    const t = e.t.toLowerCase();
    const s = e.s.toLowerCase();
    const x = e.x.toLowerCase();
    // "rollback" also finds "roll back" and "sign-in" finds "sign in".
    const has = (text, w) => text.includes(w) || (squash(w).length > 3 && squash(text).includes(squash(w)));
    let score = 0;
    for (const w of terms) {
      let n = 0;
      if (has(t, w)) n += s ? 3 : 12;
      if (has(s, w)) n += squash(s).startsWith(squash(w)) ? 10 : 8;
      if (has(x, w)) n += 2 + Math.min(x.split(w).length - 1, 4) * 0.5;
      if (!n) {
        score = 0;
        break;
      }
      score += n;
    }
    if (score) hits.push({ e, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map((h) => h.e);
}

export function snippet(text, query, len = 140) {
  const lower = text.toLowerCase();
  const at = Math.min(...words(query).map((w) => lower.indexOf(w)).filter((i) => i >= 0), Infinity);
  const start = at === Infinity || at < 50 ? 0 : at - 40;
  const cut = text.slice(start, start + len);
  return (start ? "…" : "") + cut + (start + len < text.length ? "…" : "");
}
