import { describe, expect, it } from "vitest";
import { closedResponse, createApp } from "../src/app";
import { configProblems } from "../src/config";
import { messages, rich, setLocale } from "../src/i18n";
import { en } from "../src/i18n/en";
import { ja } from "../src/i18n/ja";
import { notice } from "../src/i18n/notice";
import { mockAuth } from "../src/mock-oauth";
import { MOCK_URL, mockUpstream } from "../src/mock";
import { deviceName } from "../src/ui/passkey";
import { KEY, ORIGIN, setup } from "./helpers";

const JAPANESE = /[ぁ-んァ-ヶ一-龠]/;
const to = messages("ja");
/** The server's words, and what a Japanese reader sees for them. */
const shown = (english: string) => notice(english, to);

describe("sentences from the server", () => {
  it("are each recognized as themselves, with quoted parts left as they were", () => {
    const english: Record<string, string> = { min: "12", max: "256", status: "503", field: "Client ID", methods: "an API key or Vercel Connect", reason: "Enter a valid URL." };
    const japanese: Record<string, string> = { field: "クライアント ID", methods: "API キーまたはVercel Connect", reason: "有効な URL を入力してください。" };
    for (const [key, template] of Object.entries(en.notices)) {
      const names = [...template.matchAll(/\{([a-z]+)\}/g)].map((x) => x[1]!);
      const value = (n: string) => english[n] ?? `Sample-${n}_1`;
      const sent = rich(template, Object.fromEntries(names.map((n) => [n, value(n)]))).join("");
      const want = rich(ja.notices[key as keyof typeof ja.notices], Object.fromEntries(names.map((n) => [n, japanese[n] ?? value(n)]))).join("");
      expect(shown(sent), key).toBe(want);
      if (!["connectSaid", "prefixed"].includes(key)) expect(want, key).toMatch(JAPANESE);
    }
  });

  it("stay as sent in English, and whenever they aren't ours", () => {
    for (const text of [
      "Wrong password, friend.",
      "Drive: something the provider said.",
      "Widget must be text.",
      "Acme needs a coffee.",
      // Vercel's own wording stays, even when it reads like one of ours.
      "Vercel Connect: Not found.",
      "constructor",
      "",
    ]) expect(shown(text)).toBe(text);
    expect(notice("Wrong password.", messages("en"))).toBe("Wrong password.");
    expect(shown("The authorization server refused (HTTP 400: Wrong password.).")).toBe("認可サーバーが拒否しました（HTTP 400: Wrong password.）。");
    expect(shown("Vercel Connect could not start sign-in: Not found.")).toBe("Vercel Connect でサインインを開始できませんでした: Not found.");
    // A failed provider sign-in is reported after the connector's name.
    expect(shown("My drive: The authorization server couldn't issue a token right now.")).toBe("My drive: 現在、認可サーバーがトークンを発行できません。");
  });

  it("follow the dashboard's language", () => {
    expect(notice("Wrong password.")).toBe("Wrong password.");
    expect(deviceName("unknown")).toBe("Passkey");
    setLocale("ja");
    expect(notice("Wrong password.")).toBe("パスワードが違います。");
    expect(deviceName("unknown")).toBe("パスキー");
    expect(deviceName("Mozilla/5.0 (iPhone)")).toBe("iPhone");
    setLocale("en");
  });
});

describe("what the gateway really answers", () => {
  it("reads in Japanese while the API keeps its English", async () => {
    const t = await setup();
    const headers = { origin: ORIGIN, "content-type": "application/json", "accept-language": "ja" };
    const attempt = (ip: string) => t.raw("POST", "/api/admin/login", { password: "not the password at all" }, headers, ip);
    const wrong = await (await attempt("5.5.5.5")).json();
    expect(wrong).toEqual({ error: "unauthorized", message: "Wrong password." });
    expect(shown(wrong.message)).toBe("パスワードが違います。");
    let res = await attempt("5.5.5.5");
    for (let i = 0; i < 20 && res.status !== 429; i++) res = await attempt("5.5.5.5");
    expect(res.status).toBe(429);
    expect(shown((await res.json()).message)).toMatch(JAPANESE);

    for (const [method, path, body] of [
      ["POST", "connectors", { name: "x".repeat(99), url: MOCK_URL }],
      ["POST", "connectors", { name: "a", url: "http://plain.example.com" }],
      ["POST", "detect", { url: "https://10.0.0.1/mcp" }],
      ["PATCH", "profiles/development", { rev: "old" }],
      ["POST", "profiles", { name: "development" }],
      ["POST", "pairings/none/approve", {}],
    ] as const) {
      const message = await t.admin(method, path, body).then(() => "", (e: Error) => e.message);
      expect(shown(message), message).toMatch(JAPANESE);
    }

    const refused = await t.admin("POST", "connectors", { name: "drive", url: MOCK_URL, auth: { kind: "bearer", token: "wrong-token" } });
    expect(refused.error).toBe("The upstream server rejected the credentials.");
    expect(shown(refused.error)).toBe("接続先サーバーが認証情報を拒否しました。");
  });

  it("explains what URL detection found", async () => {
    const t = await setup({}, { transport: mockUpstream({ token: KEY }).transport });
    const found = await t.admin("POST", "detect", { url: MOCK_URL });
    // The API keeps its English; the reason inside the note is translated along with it.
    expect(found).toEqual({ kind: "bearer", note: "Could not reach mock.example.com. Use an API key instead." });
    expect(shown(found.note)).toBe("mock.example.com に接続できませんでした。代わりに API キーを使ってください。");
    expect(shown("The authorization server doesn't support PKCE with S256. Use an API key instead.")).toBe("認可サーバーが S256 の PKCE に対応していません。代わりに API キーを使ってください。");

    const own = await setup({}, { transport: mockAuth({ dcr: false }).guard(mockUpstream({ token: KEY }).transport) });
    const message = await own.admin("POST", "connectors", { name: "a", url: MOCK_URL, auth: { kind: "auto" } }).then(() => "", (e: Error) => e.message);
    expect(shown(message)).toMatch(/^このサーバーはアプリを自動登録しません。/);
  });

  it("translates every setup problem a Vercel deployment can list", async () => {
    const strong = "k7Qm2xW9pL4vB8nR6tY1cH3j";
    const broken = [
      {},
      { GATEWAY_PASSWORD: "short", GATEWAY_ADMIN_PASSWORD: "weak", GATEWAY_SECRET: "weak" },
      { GATEWAY_PASSWORD: "aaaaaaaaaaaaaaaa", GATEWAY_ORIGIN: "nonsense", GATEWAY_VERCEL_TEAM: "a b", GATEWAY_MCP_ORIGIN: "http://x" },
      { GATEWAY_PASSWORD: strong, GATEWAY_ADMIN_PASSWORD: strong, GATEWAY_ORIGIN: "http://gw.example.com", GATEWAY_MCP_ORIGIN: "https://mcp.example.com" },
      { GATEWAY_ADMIN_PASSWORD: strong + strong, GATEWAY_SECRET: strong + strong, GATEWAY_MCP_ORIGIN: "https://mcp.example.com", VERCEL_URL: "x.vercel.app" },
    ];
    for (const env of broken) {
      const problems = configProblems(env);
      expect(problems.length).toBeGreaterThan(0);
      for (const p of problems) for (const text of [p.problem, p.fix]) expect(shown(text), text).toMatch(JAPANESE);
      const page = await closedResponse(new Request(ORIGIN, { headers: { accept: "text/html", "accept-language": "ja" } }), problems).text();
      expect(page).not.toContain('lang="en"');
    }
    expect(shown(configProblems({})[0]!.fix)).toContain("GATEWAY_PASSWORD として Production に追加");
    const owner = configProblems({ GATEWAY_ADMIN_PASSWORD: "weak" })[0]!;
    const page = await closedResponse(new Request(ORIGIN, { headers: { accept: "text/html", "accept-language": "ja" } }), [owner]).text();
    expect(page).toContain("<code>openssl rand -base64 32</code>");
    // A problem this build has no translation for is shown as thrown, marked as English.
    const other = await closedResponse(new Request(ORIGIN, { headers: { accept: "text/html", "accept-language": "ja" } }), [{ name: "X_Y", problem: "Something new is wrong.", fix: "Fix <it>." }]).text();
    expect(other).toContain('<p lang="en">Something new is wrong.</p>');
    expect(other).toContain("Fix &#60;it&#62;.");
    expect(other).toContain("<strong>X_Y</strong>");
    // The API answer to a program is untouched.
    const { handle } = createApp((await setup()).opts);
    expect(await (await handle(new Request(`${ORIGIN}/api/admin/session`, { headers: { "accept-language": "ja" } }))).json()).toEqual({ error: "unauthorized", message: "Sign in to continue." });
  });
});
