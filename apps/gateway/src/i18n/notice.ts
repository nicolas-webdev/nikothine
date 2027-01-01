// Display only. The server keeps answering in English; this puts its sentences into the reader's
// language at the moment they are shown. Anything not recognized is returned exactly as received.
import { en } from "./en";
import { m, rich, type Messages } from "./index";

type Key = keyof Messages["notices"];

const NUMBERS = new Set(["min", "max", "status"]);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The most specific sentence is tried first. */
const patterns = (Object.entries(en.notices) as [Key, string][])
  .map(([key, template]) => {
    const parts = template.split(/\{([a-z]+)\}/g);
    const names = parts.filter((_, i) => i % 2);
    const source = parts.map((p, i) => (i % 2 ? (NUMBERS.has(p) ? "(\\d+)" : "([\\s\\S]+?)") : escape(p))).join("");
    return { key, names, exact: new RegExp(`^${source}$`), weight: parts.filter((_, i) => !(i % 2)).join("").length };
  })
  .sort((a, b) => b.weight - a.weight);

const fieldKeys = new Map((Object.entries(en.fields) as [keyof Messages["fields"], string][]).map(([k, v]) => [v, k]));

/** What a slot reads as, or null when the sentence can't be the one this pattern stands for. */
function slot(name: string, value: string, to: Messages, depth: number): string | null {
  const field = (v: string) => {
    const key = fieldKeys.get(v);
    return key === undefined ? null : to.fields[key];
  };
  if (name === "field") return field(value);
  if (name === "methods") {
    const all = value.split(" or ").map(field);
    return all.includes(null) ? null : all.join(to.common.or);
  }
  // A sentence of ours inside another one. Everything else (names, codes, a provider's words) is quoted.
  return name === "reason" ? notice(value, to, depth + 1) : value;
}

export function notice(text: string, to: Messages = m, depth = 0): string {
  if (to === en || depth > 4) return text;
  next: for (const { key, names, exact } of patterns) {
    const found = exact.exec(text);
    if (!found) continue;
    const slots: Record<string, string> = {};
    for (const [i, name] of names.entries()) {
      const value = slot(name, found[i + 1]!, to, depth);
      if (value === null) continue next;
      slots[name] = value;
    }
    return rich(to.notices[key], slots).join("");
  }
  return text;
}
