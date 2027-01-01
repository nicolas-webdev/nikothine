import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { closedResponse, createApp } from "../src/app";
import { CATALOG } from "../src/catalog";
import { configProblems } from "../src/config";
import { acceptedLanguages, locale, messages, resolveLocale, rich, setLocale } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ja } from "../src/i18n/ja";
import { clientHelp, connectCommands, howItConnects } from "../src/ui/commands";
import { ago } from "../src/ui/dom";
import { applyLanguage, savedChoice } from "../src/ui/language";
import { ORIGIN, setup } from "./helpers";

const browse = (path: string, language?: string) => new Request(ORIGIN + path, { headers: { accept: "text/html", ...(language ? { "accept-language": language } : {}) } });

afterEach(() => {
  setLocale("en");
  vi.unstubAllGlobals();
});

/** Every leaf of a catalog, with functions kept as functions. */
function leaves(o: object, path = ""): [string, unknown][] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? leaves(v, `${path}${k}.`) : [[`${path}${k}`, v]]));
}
const slots = (s: string) => (s.match(/\{[a-z]+\}/g) ?? []).sort();

describe("choosing a language", () => {
  it("prefers an explicit choice, then the browser's first supported language, then English", () => {
    expect(resolveLocale("ja", ["en-US"])).toBe("ja");
    expect(resolveLocale("en", ["ja-JP"])).toBe("en");
    expect(resolveLocale(null, ["ja-JP", "en"])).toBe("ja");
    expect(resolveLocale("system", ["fr-FR", "en-GB", "ja"])).toBe("en");
    expect(resolveLocale("de", ["fr", "ja_JP"])).toBe("ja");
    expect(resolveLocale(null, ["fr", "de"])).toBe("en");
    expect(resolveLocale(null)).toBe("en");
    expect(resolveLocale("toString", ["constructor"])).toBe("en");
  });

  it("reads Accept-Language by weight", () => {
    expect(acceptedLanguages("en;q=0.5, ja-JP, fr;q=0")).toEqual(["ja-JP", "en"]);
    expect(acceptedLanguages(null)).toEqual([]);
  });
});

describe("the dashboard's saved language", () => {
  it("applies a stored choice over the browser's and ignores anything else", () => {
    const store = new Map<string, string>();
    const page = { documentElement: { lang: "en" }, title: "" };
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null });
    vi.stubGlobal("navigator", { languages: ["en-US"] });
    vi.stubGlobal("document", page);
    store.set("language", "ja");
    applyLanguage();
    expect([savedChoice(), locale, page.documentElement.lang, page.title]).toEqual(["ja", "ja", "ja", "nikothine ゲートウェイ"]);
    store.set("language", "<script>");
    applyLanguage();
    expect([savedChoice(), locale, page.documentElement.lang]).toEqual(["system", "en", "en"]);
    store.clear();
    vi.stubGlobal("navigator", { languages: ["ja-JP"] });
    applyLanguage();
    expect(page.documentElement.lang).toBe("ja");
  });

  it("falls back to the browser when storage is blocked", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(savedChoice()).toBe("system");
  });
});

describe("catalogs", () => {
  it("have the same shape and slots", () => {
    const english = leaves({ ...en, catalog: {} });
    const japanese = new Map(leaves({ ...ja, catalog: {} }));
    expect([...japanese.keys()].sort()).toEqual(english.map(([k]) => k).sort());
    for (const [k, v] of english) {
      const other = japanese.get(k);
      expect(typeof other, k).toBe(typeof v);
      if (typeof v === "string") expect(slots(other as string), k).toEqual(slots(v));
    }
  });

  it("translate every note and scope label the built-in catalog sends", () => {
    const sent = CATALOG.flatMap((e) => [
      e.oauth?.note, e.builtin?.note, e.builtin?.own?.note,
      ...Object.values(e.builtin?.scopes ?? {}).flat().map((s) => s.label),
    ]).filter((s): s is string => !!s);
    expect(sent.length).toBeGreaterThan(10);
    for (const s of sent) expect(ja.catalog[s], s).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  });

  it("keeps the product name lowercase and Japanese free of em-dashes", () => {
    const text = readFileSync(new URL("../src/i18n/ja.ts", import.meta.url), "utf8");
    expect(text).not.toContain("—");
    expect(text).not.toMatch(/Nikothine/);
  });

  it("fills slots once, leaving what it inserts alone", () => {
    expect(rich("{b} then {a}", { a: "{b}", b: "x" })).toEqual(["", "x", " then ", "{b}", ""]);
  });
});

describe("dashboard text", () => {
  it("follows the chosen language without touching commands or identifiers", () => {
    const english = clientHelp(ORIGIN);
    const commands = connectCommands(CATALOG[0]!, { project: "p", team: "t" });
    setLocale("ja");
    const japanese = clientHelp(ORIGIN);
    expect(japanese.map((x) => [x.id, x.name, x.code, x.link?.href])).toEqual(english.map((x) => [x.id, x.name, x.code, x.link?.href]));
    for (const x of japanese) expect(x.steps).not.toBe(english.find((y) => y.id === x.id)!.steps);
    expect(connectCommands(CATALOG[0]!, { project: "p", team: "t" })).toBe(commands);
    expect(howItConnects(CATALOG[0]!)).toBe("自分の OAuth アプリ");
    const at = (seconds: number) => ago(new Date(Date.now() - seconds * 1000).toISOString());
    expect([at(5), at(300), at(7200), at(-590)]).toEqual(["たった今", "5 分前", "2 時間前", "残り 10 分"]);
    setLocale("en");
    expect([at(5), at(300), at(7200), at(-590)]).toEqual(["just now", "5 min ago", "2 h ago", "10 min left"]);
  });
});

describe("server-rendered pages", () => {
  it("marks the page's language for the browser and leaves the API alone", async () => {
    const t = await setup();
    const { handle } = createApp(t.opts);
    for (const path of ["/", "/oauth/authorize", "/oauth/callback"]) {
      const body = await (await handle(browse(path, "ja-JP,ja;q=0.9,en;q=0.8"))).text();
      expect(body).toContain('<html lang="ja">');
      expect(body).toContain("<title>nikothine ゲートウェイ</title>");
      expect(body).toContain(messages("ja").noscript);
    }
    for (const language of [undefined, "fr-FR", '"><script>']) {
      const body = await (await handle(browse("/", language))).text();
      expect(body).toContain('<html lang="en">');
      expect(body).not.toContain("<script>");
    }
    const wrong = await handle(new Request(`${ORIGIN}/api/admin/session`, { headers: { "accept-language": "ja" } }));
    expect(await wrong.json()).toEqual({ error: "unauthorized", message: "Sign in to continue." });
  });

  it("explains setup and its problems in Japanese, with variable names and commands as written", async () => {
    const problems = configProblems({ VERCEL_URL: "x.vercel.app" });
    const body = await closedResponse(browse("/", "ja"), problems).text();
    expect(body).toContain('<html lang="ja" class="auto">');
    expect(body).toContain("ゲートウェイのセットアップを完了してください");
    expect(body).toContain("次の 2 件");
    expect(body).toContain("パスワードが設定されていません。サインインには GATEWAY_PASSWORD");
    expect(body).toContain("<strong>Vercel Blob ストア</strong>");
    expect(body).toContain("<strong>GATEWAY_PASSWORD</strong>");
    expect(body).not.toContain('lang="en"');
    expect(body).not.toContain("No password is set.");
    const english = await closedResponse(browse("/"), problems).text();
    expect(english).toContain("stays closed until these are fixed.");
    expect(english).toContain('<ul class="card problems">');
    const preview = await closedResponse(browse("/", "ja"), [], undefined, { production: "https://gw.example.com" }).text();
    expect(preview).toContain("これはプレビューデプロイです");
    expect(preview).toContain('href="https://gw.example.com/"');
  });
});
