/**
 * A skill or server has no picture of its own, so nikothine draws one from its
 * name. The same name always looks the same, and names of one family
 * (`audit-docs`, `audit-react`) share a colour, so that they group by eye.
 */

/** Hues far enough apart to tell at 20px. Red and amber mean trouble, so they are left out. */
const HUES = [275, 182, 212, 245, 152, 305, 340];

function hash(text: string): number {
  let sum = 2166136261;
  for (const letter of text) sum = Math.imul(sum ^ letter.codePointAt(0)!, 16777619);
  sum ^= sum >>> 15;
  return Math.imul(sum, 2246822519) >>> 9;
}

const words = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

export function hueOf(name: string): number {
  return HUES[hash(words(name)[0] ?? name) % HUES.length]!;
}

/** What a name is about, when one of its words says so. The last such word wins: `deploy-docs` is about docs. */
const GLYPHS = {
  shield: ["security", "audit", "auth", "secure", "vulnerability", "permissions"],
  pen: ["design", "ui", "ux", "draft", "writing", "write", "writer", "editor", "copywriting"],
  page: ["docs", "doc", "documentation", "document", "documents", "notes", "note", "markdown", "changelog", "pdf", "docx", "readme", "release", "guidelines"],
  code: ["code", "typescript", "react", "rust", "python", "swift", "javascript", "api", "sdk", "refactor", "frontend", "component", "components"],
  rocket: ["deploy", "ship", "launch", "incident", "incidents", "onboarding"],
  data: ["database", "databases", "sql", "postgres", "data", "migrate", "migration", "storage", "supabase"],
  chart: ["metrics", "analytics", "seo", "chart", "charts", "spreadsheet", "spreadsheets", "xlsx", "report", "logging", "monitoring"],
  flask: ["test", "testing", "tests", "qa", "eval", "experiment", "debug", "debugging"],
  globe: ["web", "research", "browser", "landing", "website", "playwright", "scrape", "search"],
  branch: ["git", "github", "gitlab", "pull", "merge", "commit", "pr", "review"],
  mail: ["email", "emails", "mail", "gmail", "newsletter", "slack", "chat"],
  box: ["docker", "kubernetes", "package", "build", "sandbox", "container"],
  slides: ["slides", "deck", "pptx", "presentation"],
  people: ["accessibility", "team", "meeting", "customer", "interview"],
  plan: ["plan", "planning", "calendar", "todo", "tasks", "roadmap", "travel"],
  card: ["payment", "payments", "billing", "stripe", "invoice"],
  image: ["image", "images", "photo", "video", "canvas", "art", "theme"],
} as const;

export type Glyph = keyof typeof GLYPHS;

const ABOUT = new Map<string, Glyph>(
  (Object.entries(GLYPHS) as [Glyph, readonly string[]][]).flatMap(([glyph, all]) => all.map((word) => [word, glyph] as const)),
);

export function glyphOf(name: string): Glyph | null {
  for (const word of words(name).reverse()) {
    const glyph = ABOUT.get(word);
    if (glyph) return glyph;
  }
  return null;
}

/** One or two letters for a name without a glyph. */
export function lettersOf(name: string): string {
  const [first = "?", second] = words(name);
  const letters = second ? first[0]! + second[0]! : [...first].slice(0, 2).join("");
  return letters[0]!.toUpperCase() + letters.slice(1);
}
