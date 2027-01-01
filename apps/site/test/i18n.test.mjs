// The translated site: copy, links, search and screenshots. Needs no build.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { site, upstream, docSlugs, contributorSlugs, docGroups, downloads, releaseFiles, languages, repoRoot } from "../build/config.mjs";
import { en, ja, locales, anchorMap, linkHeadings } from "../build/locales/index.mjs";
import { rewriteLink, localize } from "../build/links.mjs";
import { renderMarkdown, searchEntries } from "../build/markdown.mjs";
import { Assets } from "../build/assets.mjs";
import { cleanChangelog } from "../build/docs.mjs";
import { truncate } from "../build/html.mjs";
import { messages, messagesFor } from "../src/i18n.js";
import { search, snippet, terms } from "../src/search.js";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "nikothine-i18n-"));
const put = (root, file, text = "") => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};

/** Keys, array lengths and function arity, without the words. */
function shape(value, at = "") {
  if (Array.isArray(value)) return value.flatMap((v, i) => shape(v, `${at}[${i}]`));
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((k) => shape(value[k], `${at}.${k}`));
  return [`${at}:${typeof value}${typeof value === "function" ? value.length : ""}`];
}

test("every language has the same copy", () => {
  // Sidebar labels are the one table English takes from config.mjs.
  const without = (t) => ({ ...t, docs: { ...t.docs, labels: null } });
  for (const t of locales) {
    assert.deepEqual(shape(without(t)), shape(without(en)), t.code);
    assert.equal(t.code, t.lang);
    assert.equal(t.prefix, languages[t.code].prefix);
    const href = (route) => route;
    assert.equal(t.landing.faq(href).length, en.landing.faq(href).length);
    assert.equal(messagesFor(t.lang), messages[t.lang]);
    assert.deepEqual(shape(messages[t.lang]), shape(messages.en));
  }
  assert.equal(messagesFor("ja-JP"), messages.ja);
  assert.equal(messagesFor("fr"), messages.en);
  assert.equal(messagesFor("constructor"), messages.en);
});

test("the Japanese copy covers every page and download", () => {
  assert.deepEqual(Object.keys(ja.docs.labels), docSlugs);
  assert.deepEqual(Object.keys(ja.docs.groups).sort(), [...docGroups.map((g) => g.id), "contributors"].sort());
  for (const d of downloads) {
    assert.notEqual(ja.download.platform(d).needs, undefined);
    assert.notEqual(ja.download.platform(d), d, d.id);
    // Linux file names need no translation.
    if (d.id !== "linux") for (const f of d.files) assert.notEqual(ja.download.file(f).label, f.label, f.asset);
  }
  for (const f of releaseFiles) assert.notEqual(ja.download.releaseNote(f), f.note, f.asset);
});

test("check-docs knows every page the site renders", () => {
  const root = temp();
  const { status, stderr } = spawnSync(process.execPath, [path.join(repoRoot, "scripts/check-docs.mjs"), root], { encoding: "utf8" });
  assert.equal(status, 1);
  for (const { docsDir } of locales) for (const slug of [...docSlugs, ...contributorSlugs]) {
    assert.ok(stderr.includes(`${docsDir}/${slug}.md: documented page is missing`), slug);
  }
  fs.rmSync(root, { recursive: true });
});

test("Japanese files link to Japanese pages", () => {
  const from = "docs/ja/guide.md";
  assert.equal(rewriteLink("sync.md", from), "/ja/docs/sync");
  assert.equal(rewriteLink("sync.md#ライブラリ", from), "/ja/docs/sync#ライブラリ");
  assert.equal(rewriteLink("../ja/cli.md", from), "/ja/docs/cli");
  assert.equal(rewriteLink("../../docs/ja", from), "/ja/docs");
  assert.equal(rewriteLink("../../CHANGELOG.ja.md", from), "/ja/changelog");
  assert.equal(rewriteLink("docs/ja/cli.md", "README.ja.md"), "/ja/docs/cli");
  assert.equal(rewriteLink("ja/cli.md", "docs/cli.md"), "/ja/docs/cli");
  assert.equal(rewriteLink("../cli.md", from), "/docs/cli");
  assert.equal(rewriteLink("../../LICENSE", from), `${site.repo}/blob/main/LICENSE`);
  assert.equal(rewriteLink("../../README.ja.md", from), `${site.repo}/blob/main/README.ja.md`);
  assert.equal(rewriteLink("notes.md", from), `${site.repo}/blob/main/docs/ja/notes.md`);
});

test("a fork's Japanese addresses follow the configuration", () => {
  const to = { repo: "https://github.com/me/fork", url: "https://me.github.io/fork", deployGateway: "x" };
  assert.equal(localize(`${upstream.url}/ja/docs/sync`, to), "https://me.github.io/fork/ja/docs/sync");
});

test("headings pair up by position", () => {
  const page = (source) => renderMarkdown(source, "docs/ja/sync.md").headings;
  const english = page("# T\n\nS.\n\n## Library\n\n### More\n\n## Library\n");
  const japanese = page("# T\n\nS.\n\n## ライブラリ\n\n### 詳細（その 1）\n\n## ライブラリ\n");
  assert.deepEqual([...anchorMap(english, japanese)], [["library", "ライブラリ"], ["more", "詳細その-1"], ["library-1", "ライブラリ-1"]]);
  assert.equal(anchorMap(english, japanese.slice(1)).size, 0);
});

test("markdown and changelog pages speak Japanese", () => {
  const { html } = renderMarkdown("# T\n\nS.\n\n## 同期\n\n> [!WARNING]\n> x\n\n```sh\nx\n```\n", "docs/ja/sync.md", {}, { ui: ja.ui });
  for (const words of ["「同期」へのリンク", ">注意<", ">コピー<"]) assert.ok(html.includes(words), words);
  const log = cleanChangelog("# 変更履歴\n\nscripts/release.sh\n\n## [未リリース]\n\n## [1.0.0] - 2027-01-01\n", ja.changelog.description);
  assert.ok(log.includes(ja.changelog.description));
  assert.doesNotMatch(log, /未リリース|release\.sh/);
});

test("the site omits the GitHub language row and empty pending section in any language", () => {
  const intro = "# Journal\n\nSummary.\n\n[English](CHANGELOG.md) · Français · [日本語](CHANGELOG.ja.md)\n\n";
  const version = "## [1.1.0] - 2027-01-01\n\n- Update\n";
  const empty = cleanChangelog(intro + "## [À venir]\n\n" + version);
  assert.doesNotMatch(empty, /CHANGELOG|À venir/);
  assert.ok(empty.includes("Summary.") && empty.includes(version));
  const pending = cleanChangelog(intro + "## [À venir]\n\n- Preview\n\n" + version);
  assert.ok(pending.includes("## [À venir]\n\n- Preview"));
});

test("Japanese descriptions break after punctuation", () => {
  const text = `${"あ".repeat(100)}。${"い".repeat(100)}`;
  assert.equal(truncate(text), `${"あ".repeat(100)}…`);
});

const index = [
  { t: "MCP サーバー", u: "/ja/docs/mcp-servers", s: "", x: "エージェントごとに MCP サーバーを管理します。" },
  { t: "同期", u: "/ja/docs/sync#a", s: "スキルの同期", x: "ほかのマシンにコピーします。" },
  { t: "同期", u: "/ja/docs/sync#b", s: "ライブラリ", x: "指示ファイルを保存し、スキルを同期します。" },
  { t: "Guide", u: "/docs/guide", s: "", x: "Roll back a sign in." },
];
const found = (q) => search(index, q).map((e) => e.u);

test("search finds Japanese written without spaces", () => {
  assert.equal(found("同期")[0], "/ja/docs/sync#a");
  assert.equal(found("スキルの同期")[0], "/ja/docs/sync#a");
  assert.ok(found("スキルの同期").includes("/ja/docs/sync#b"));
  assert.deepEqual(found("指示ファイル"), ["/ja/docs/sync#b"]);
  for (const q of ["MCPサーバー", "ＭＣＰ　サーバー", "mcp サーバ"]) assert.equal(found(q)[0], "/ja/docs/mcp-servers", q);
  assert.deepEqual(found("ゲートウェイ"), []);
  assert.deepEqual(found("rollback sign-in"), ["/docs/guide"]);
  assert.deepEqual(terms("スキルの同期"), ["スキル", "同期"]);
  assert.deepEqual(terms("  "), []);
  assert.deepEqual(terms("の"), ["の"]);
  assert.ok(snippet(`${"あ".repeat(300)}指示ファイル`, "指示ファイル").includes("指示ファイル"));
});

test("search entries survive the language switch attributes", () => {
  const html = '<h2 id="a" data-alt-ja="b">Title<a class="anchor" href="#a">#</a></h2>\n<p>Body</p>';
  assert.deepEqual(searchEntries({ title: "T", path: "/docs/t", summary: "S", html })[1], { t: "T", u: "/docs/t#a", s: "Title", x: "Body" });
});

test("screenshots are translated pairs, with English as the fallback", () => {
  const root = temp();
  const shared = "assets/screenshots/";
  for (const f of ["home", "home-dark", "sync", "sync-dark", "mcp", "ja/home", "ja/home-dark", "ja/sync"]) put(root, `${shared}${f}.png`);
  const assets = new Assets(temp(), { root });
  const pick = (f, code = "ja") => assets.localized(`${shared}${f}.png`, code).slice(shared.length, -4);
  assert.equal(pick("home"), "ja/home");
  assert.equal(pick("home-dark"), "ja/home-dark");
  assert.equal(pick("ja/home"), "ja/home");
  // Half a pair would show English in one theme and Japanese in the other.
  assert.equal(pick("sync"), "sync");
  assert.equal(pick("ja/sync"), "sync");
  assert.equal(pick("ja/mcp"), "mcp");
  assert.equal(pick("ja/nothing"), "ja/nothing");
  assert.equal(pick("home", "en"), "home");
  assert.equal(assets.localized("assets/brand/logo.svg", "ja"), "assets/brand/logo.svg");
  fs.rmSync(root, { recursive: true });
});

test("check-docs holds translations to the English pages", () => {
  const root = temp();
  const page = "# Title\n\nSummary.\n\n## Part\n";
  for (const slug of [...docSlugs, ...contributorSlugs]) {
    put(root, `docs/${slug}.md`, page);
    put(root, `docs/ja/${slug}.md`, page);
  }
  for (const f of ["README.md", "README.ja.md", "CHANGELOG.md", "CHANGELOG.ja.md"]) put(root, f, "# Title\n");
  put(root, "assets/screenshots/home.png");
  put(root, "docs/ja/sync.md", `${page}\n![x](../../assets/screenshots/ja/home.png)\n[y](${upstream.url}/ja/docs/cli#part)\n`);
  const run = () => spawnSync(process.execPath, [path.join(repoRoot, "scripts/check-docs.mjs"), root], { encoding: "utf8" });
  assert.match(run().stderr, /broken link: .*screenshots\/ja\/home\.png/);
  put(root, "assets/screenshots/ja/home.png");
  assert.equal(run().stderr, "");

  put(root, "docs/ja/cli.md", "# Title\n\nSummary.\n\n### Deeper\n");
  fs.renameSync(path.join(root, "docs/ja/localization.md"), path.join(root, "translation.md"));
  put(root, "apps/gateway/README.ja.md", "[missing](missing.md)");
  const { status, stderr } = run();
  assert.equal(status, 1);
  assert.match(stderr, /docs\/ja\/cli\.md: headings do not line up/);
  assert.match(stderr, /docs\/ja\/localization\.md: documented page is missing/);
  assert.match(stderr, /apps\/gateway\/README\.ja\.md:1: broken link/);
  assert.match(stderr, /docs\/ja\/sync\.md:\d+: missing anchor/);
  fs.rmSync(root, { recursive: true });
});

test("heading links work between two translations as well as from English", () => {
  const pages = ["Sync", "同期", "Synchroniser"].map((id) => ({ html: `<h2 id="${id}">`, headings: [{ depth: 2, id }] }));
  linkHeadings([["en", pages[0]], ["ja", pages[1]], ["fr", pages[2]]]);
  assert.equal(pages[0].html, '<h2 id="Sync" data-alt-ja="同期" data-alt-fr="Synchroniser">');
  assert.equal(pages[1].html, '<h2 id="同期" data-alt-en="Sync" data-alt-fr="Synchroniser">');
  assert.equal(pages[2].html, '<h2 id="Synchroniser" data-alt-en="Sync" data-alt-ja="同期">');
});
