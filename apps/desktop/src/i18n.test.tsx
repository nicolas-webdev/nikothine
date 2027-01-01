// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { slot } from "./engine-messages";
import type { Scan } from "./types";
import { engine, messages } from "./locales/ja";
import { durable, saveLanguage } from "./storage";

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke: vi.fn() }));

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("an explicit language wins over macOS, unknown preferences fall back in order", async () => {
  const { resolveLanguage, savedLanguage, isLanguage } = await import("./i18n");
  expect(resolveLanguage("en", ["ja-JP"])).toBe("en");
  expect(resolveLanguage("ja", ["en"])).toBe("ja");
  expect(resolveLanguage("system", ["fr-FR", "JA_jp", "en-GB"])).toBe("ja");
  expect(resolveLanguage("system", ["en-GB", "ja"])).toBe("en");
  expect(resolveLanguage("system", ["fr-FR"])).toBe("en");
  expect(resolveLanguage("system", [])).toBe("en");
  for (const value of ["en-US", "toString", "__proto__", "unknown"]) {
    localStorage.setItem("language", value);
    expect(isLanguage(value)).toBe(false);
    expect(savedLanguage()).toBe("system");
  }
  saveLanguage("ja");
  expect(savedLanguage()).toBe("ja");
  expect(durable("language")).toBe(false);
  saveLanguage("system");
  expect(localStorage.getItem("language")).toBeNull();
});

test("choosing Japanese on first launch and switching back rebuilds labels", async () => {
  vi.stubGlobal("navigator", { languages: ["ja-JP"], language: "ja-JP" });
  const { LanguagePicker } = await import("./language");
  const picker = renderToStaticMarkup(<LanguagePicker />);
  expect(picker).toContain("表示言語");
  expect(picker).toContain("macOS に合わせる");
  expect(picker).toContain("日本語");
  expect((await import("./nav")).SECTIONS[0]?.title).toBe("ホーム");
  saveLanguage("en");
  vi.resetModules();
  expect((await import("./nav")).SECTIONS[0]?.title).toBe("Home");
  expect((await import("./i18n")).backendText("1 skill links to a folder that is gone")).toBe("1 skill links to a folder that is gone");
});

test("arguments are data and can change position, including React elements", async () => {
  saveLanguage("ja");
  const { t, rich, label } = await import("./i18n");
  const name = "Settings {agents} $& <em>";
  expect(t("Use only {name} in {agents}", { name, agents: "Codex" })).toBe(`Codex で「${name}」だけをオンにする`);
  const message = rich("Use only {name} in {agents}", { name: <strong>{name}</strong>, agents: "Codex" });
  expect(renderToStaticMarkup(<p>{message}</p>)).toBe("<p>Codex で「<strong>Settings {agents} $&amp; &lt;em&gt;</strong>」だけをオンにする</p>");
  expect(label("constructor")).toBe("constructor");
  expect(label("Unknown extension label")).toBe("Unknown extension label");
});

test("catalogs can supply more than two plural forms", async () => {
  const { countForm } = await import("./i18n");
  const rules = new Intl.PluralRules("pl");
  const forms = { one: "{count} plik", few: "{count} pliki", many: "{count} plików", other: "{count} pliku" };
  expect([1, 2, 5, 1.5].map(n => countForm(forms, n, rules))).toEqual([forms.one, forms.few, forms.many, forms.other]);
  expect(countForm({ other: "{count} 件" }, 2, rules)).toBe("{count} 件");
});

test("Japanese counters, dates, history and alert identities use the right language", async () => {
  saveLanguage("ja");
  const { plural, dateLocale, day, list } = await import("./words");
  expect(plural(0, "skill")).toBe("スキル 0 件");
  expect(plural(1234, "machine")).toBe("1,234 台");
  expect(list(["a", "b", "c"])).toBe("a、b、c");
  expect(dateLocale("en-US")).toBe("ja-US");
  expect(day(1_800_000_000)).toContain("年");
  const { eventTitle, differenceText } = await import("./activity");
  expect(eventTitle("Apply snapshot · This Mac")).toContain("この Mac");
  expect(eventTitle("Apply snapshot · Settings")).toContain("Settings");
  expect(differenceText("Added · Skill · Settings")).toBe("追加 · スキル · Settings");
  const { report } = await import("./monitor");
  const result = report({ findings: [], copies: [{ state: "missing" }], incomplete: false },
    [{ place: { agent: "codex", item: { kind: "instructions" } }, digest: "new", baseline: "old" }]);
  expect(result.keys).toEqual(["Codex · Shared instructions · Missing"]);
  expect(result.details[0]).toContain("未検出");
});

test("search in either language resolves the same routes and keeps names intact", async () => {
  saveLanguage("ja");
  const { search, SCREENS, ACTIONS } = await import("./search");
  const scan = { skills: [{ name: "Settings", cells: [] }], agents: [], servers: [] } as unknown as Scan;
  for (const [query, href] of [
    ["表示言語", "#/settings/appearance"], ["Language", "#/settings/appearance"],
    ["設定", "#/settings"], ["修復", "#/repair"], ["ゲートウェイ", "#/gateway"],
    ["ＭＣＰ", "#/mcp"], ["ｽｷﾙ", "#/skills"], ["History", "#/activity"],
  ] as const) {
    const hits = search(query, scan, []);
    expect(hits.some((hit) => hit.href === href), query).toBe(true);
  }
  expect(search("Settings", scan, []).find((hit) => hit.kind === "skill")?.text).toBe("Settings");
  for (const item of [...SCREENS, ...ACTIONS]) {
    expect(item.text, item.href).toMatch(/[ぁ-んァ-ヶ一-龠]/);
    expect(item.sub, item.href).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  }
});

test("native requests and file contents stay unchanged in Japanese", async () => {
  saveLanguage("ja");
  const { apiFor } = await import("./api");
  const api = apiFor(7, vi.fn());
  await api.repairs();
  expect(invoke).toHaveBeenCalledWith("ask_machine", { session: 7, request: { op: "repairs" } });
  const contents = "# Settings\nTurn on {name} in Codex\n";
  vi.mocked(invoke).mockResolvedValueOnce(contents);
  expect(await api.instructionText(null, "Settings", "digest")).toBe(contents);
  expect(invoke).toHaveBeenLastCalledWith("ask_machine", {
    session: 7, request: { op: "instruction_text", folder: null, path: "Settings", digest: "digest" },
  });
});

test("engine messages translate complete sentences, preserve data and keep external errors", async () => {
  saveLanguage("ja");
  const { backendText } = await import("./i18n");
  const { failureOf } = await import("./activity");
  const stale = new Error("The assignment or the master copy changed. Preview again");
  expect(failureOf(stale)).toBe("stale");
  expect(backendText(stale.message)).toContain("もう一度プレビュー");
  for (const reason of [
    "Your choices changed. Review again.",
    "An assignment or Library version has changed. Review again.",
    "A skill is now kept separate. Review again.",
  ]) {
    expect(failureOf(new Error(reason))).toBe("stale");
    expect(backendText(reason)).toContain("もう一度確認してください");
  }
  expect(backendText("Grok Build loads 1 skill from the trash")).toBe("Grok Build がゴミ箱からスキル 1 件を読み込んでいます");
  expect(backendText("Turn on review in Codex")).toBe("Codex で review をオンにする");
  expect(backendText("3 skills cannot work in Claude Code and Codex")).toContain("Claude Code、Codex");
  expect(backendText("reading demo.md: invalid JSON at line 2 column 3")).toContain("JSON が無効です（2 行 3 列）");
  const app = "The installed app was built with uncommitted changes.";
  const cli = "The installed command-line tool was built from commit abc123, which is not part of stable/1.2.";
  expect(backendText(`${app} ${cli} Confirm that you want to replace it.`))
    .toBe(`${backendText(app)}${backendText(cli)}置き換えてよいか確認してください。`);
  const external = "tool: sample {name} $& 折り返し";
  expect(backendText(external)).toBe(external);
  expect(backendText("__proto__")).toBe("__proto__");
  expect(backendText("many skills cannot work in Claude Code")).toBe("many skills cannot work in Claude Code");
});

test("each complete engine template matches its own example including every named value", async () => {
  saveLanguage("ja");
  const { backendText } = await import("./i18n");
  const fill = (text: string) => text.replace(slot, (_, key) => key === "count" ? "17" : `sample_${key}`);
  const mismatches = Object.entries(engine).filter(([source, translated]) => backendText(fill(source)) !== fill(translated));
  expect(mismatches.map(([key]) => key)).toEqual([]);
  for (const [k, v] of Object.entries(messages)) expect(v.trim().length || k.trim() === "", k).toBeTruthy();
});

test("only generated sync subjects are localized, including multi-item changes", async () => {
  saveLanguage("ja");
  const { versionTitle } = await import("./sync");
  expect(versionTitle("Add skill Settings, change profile A, B, delete MCP server demo, 2 more, update ignored problems"))
    .toBe("スキル「Settings」を追加、プロファイル「A, B」を変更、MCP サーバー「demo」を削除、ほか 2 件、無視する問題を更新");
  expect(versionTitle("Go back to version 123abcd")).toBe("バージョン 123abcd に戻す");
  for (const subject of ["Settings", "Sync my data", "Change how the CLI works", ""]) expect(versionTitle(subject)).toBe(subject);
});

test("scanner titles stay in the source language in receipts and translate on display", async () => {
  saveLanguage("ja");
  const { skillProblem, instructionProblem } = await import("./words");
  const { eventTitle } = await import("./activity");
  const { problems } = await import("./summary");
  const scan = { agents: [], skills: [], problems: [{ path: "settings.json", message: "bad format" }] } as unknown as Scan;
  const titles = [skillProblem("no-description", 2), instructionProblem("import-ignored", ["codex"]), problems(scan, null)[0]!.title];
  expect(titles).toEqual(["2 skills have no description", "Codex ignores an import line", "A settings file cannot be read"]);
  for (const title of titles) expect(eventTitle(title)).toMatch(/[ぁ-んァ-ヶ一-龠]/);
  saveLanguage("en");
  vi.resetModules();
  const english = await import("./activity");
  for (const title of titles) expect(english.eventTitle(title)).toBe(title);
});
