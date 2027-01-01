// Shared by the server and the dashboard. Nothing here touches the DOM.
import { en, type Messages } from "./en";
import { ja } from "./ja";

export type { Messages };
export type Locale = "en" | "ja";
export type LanguageChoice = "system" | Locale;

/** Each language is named in itself. */
export const LANGUAGES: Record<Locale, string> = { en: "English", ja: "日本語" };
/** Where the browser keeps an explicit choice. Absent means the browser's language. */
export const LANGUAGE_KEY = "language";

const catalogs: Record<Locale, Messages> = { en, ja };

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && Object.hasOwn(LANGUAGES, v);

/** An explicit choice wins, then the first preferred language that has a catalog. */
export function resolveLocale(choice: string | null | undefined, preferred: readonly string[] = []): Locale {
  if (isLocale(choice)) return choice;
  for (const tag of preferred) {
    const base = tag.trim().toLowerCase().split(/[-_]/, 1)[0];
    if (isLocale(base)) return base;
  }
  return "en";
}

/** The tags of an Accept-Language header, most wanted first. */
export function acceptedLanguages(header: string | null): string[] {
  return (header ?? "").slice(0, 1000).split(",")
    .map((part) => {
      const [tag = "", ...params] = part.split(";").map((x) => x.trim());
      const q = params.find((p) => p.startsWith("q="));
      return { tag, q: q ? Number(q.slice(2)) : 1 };
    })
    .filter((x) => x.tag && x.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((x) => x.tag);
}

export const messages = (locale: Locale): Messages => catalogs[locale];

/** The dashboard's language. The server never sets these; it passes a catalog per request. */
export let locale: Locale = "en";
export let m: Messages = en;
export function setLocale(next: Locale) {
  locale = next;
  m = catalogs[next];
}

/** Fills `{slot}`s once, so a translation can reorder links and names. Values are never re-read as templates. */
export function rich<T>(template: string, slots: Record<string, T>): (string | T)[] {
  return template.split(/\{([a-z]+)\}/g).map((part, i) => (i % 2 ? slots[part]! : part));
}
