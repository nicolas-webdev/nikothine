const squash = (s) => s.replace(/[\s-]+/g, "");
// NFKC makes full-width letters and half-width kana match their usual forms.
const normal = (s) => s.normalize("NFKC").toLowerCase();
const JAPANESE = /[\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}]/u;
const segmenter = globalThis.Intl?.Segmenter && new Intl.Segmenter("ja", { granularity: "word" });

/**
 * The words a query asks for. Japanese is written without spaces, so a phrase
 * is split into its words, leaving out short hiragana particles and endings.
 */
export function terms(query) {
  return normal(query)
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word) => {
      if (!segmenter || !JAPANESE.test(word)) return [word];
      const parts = [...segmenter.segment(word)].filter((p) => p.isWordLike && !/^\p{sc=Hiragana}{1,3}$/u.test(p.segment)).map((p) => p.segment);
      return parts.length ? parts : [word];
    });
}

/** Ranks entries: every word must appear; titles and headings weigh more. */
export function search(index, query, limit = 12) {
  const words = terms(query);
  if (!words.length) return [];
  const phrase = JAPANESE.test(query) ? normal(query).trim() : "";
  const hits = [];
  for (const e of index) {
    const t = normal(e.t);
    const s = normal(e.s);
    const x = normal(e.x);
    // "rollback" also finds "roll back" and "sign-in" finds "sign in".
    const has = (text, w) => text.includes(w) || (squash(w).length > 3 && squash(text).includes(squash(w)));
    let score = 0;
    for (const w of words) {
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
    // The phrase as typed counts for more than its words apart.
    if (score && phrase) score += (s.includes(phrase) ? 10 : 0) + (t.includes(phrase) ? 6 : 0) + (x.includes(phrase) ? 3 : 0);
    if (score) hits.push({ e, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map((h) => h.e);
}

export function snippet(text, query, len = 140) {
  const lower = text.toLowerCase();
  const at = Math.min(...terms(query).map((w) => lower.indexOf(w)).filter((i) => i >= 0), Infinity);
  const start = at === Infinity || at < 50 ? 0 : at - 40;
  const cut = text.slice(start, start + len);
  return (start ? "…" : "") + cut + (start + len < text.length ? "…" : "");
}
