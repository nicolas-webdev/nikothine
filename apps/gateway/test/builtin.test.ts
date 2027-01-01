import { describe, expect, it } from "vitest";
import { BUILTIN } from "../src/builtin";
import { RestUpstream, type Param } from "../src/builtin/rest";
import { CATALOG } from "../src/catalog";
import type { Transport } from "../src/net";
import { classify } from "../src/policy";
import { KEY, setup } from "./helpers";

interface Hit { method: string; url: URL; auth: string | null; type: string | null; body: string; json: any; form: URLSearchParams }
function fake(reply: (h: Hit) => unknown = () => ({})) {
  const hits: Hit[] = [];
  const transport: Transport = async (url, init) => {
    const h = new Headers(init.headers);
    const body = String(init.body ?? "");
    const type = h.get("content-type");
    expect(init.redirect).toBe("manual");
    const hit = { method: init.method ?? "GET", url: new URL(url), auth: h.get("authorization"), type, body, json: type?.startsWith("application/json") ? JSON.parse(body) : null, form: new URLSearchParams(body) };
    hits.push(hit);
    const r = reply(hit);
    return r instanceof Response ? r : typeof r === "string" ? new Response(r) : Response.json(r);
  };
  const up = (name: string, subject: "user" | "app" = "user", scopes: string[] = []) => new RestUpstream(BUILTIN[name]!, KEY, transport, undefined, subject, scopes);
  const run = async (name: string, tool: string, args: object = {}, subject: "user" | "app" = "user") => {
    const r: any = await up(name, subject).callTool(tool, args as any);
    const text: string = r.content[0].text;
    return { error: !!r.isError, text, data: r.isError ? null : JSON.parse(text) };
  };
  return { hits, transport, up, run, last: () => hits.at(-1)! };
}
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const mail = {
  id: "m1", threadId: "t1", labelIds: ["INBOX"], snippet: "hey",
  payload: { mimeType: "multipart/mixed", headers: [{ name: "From", value: "Ana <ana@example.com>" }, { name: "To", value: "me@example.com, bo@example.com" }, { name: "Subject", value: "Plans" }, { name: "Message-ID", value: "<x@y>" }],
    parts: [{ mimeType: "text/html", body: { data: b64("<p>Hello &amp; bye</p><script>x</script>") } }, { mimeType: "application/pdf", filename: "a.pdf", body: { size: 9 } }] },
};
const raw = (h: Hit) => Buffer.from(h.json.raw ?? h.json.message.raw, "base64url").toString();

function sample(name: string, p: Param): unknown {
  if (p.enum) return p.enum[0];
  if (p.type === "integer") return p.min;
  if (p.type === "boolean") return true;
  if (name === "start" || name === "end") return "2027-01-01T00:00:00Z";
  const v = ["abc", "a@example.com", "o/r", "C0123456789", "U0123456789", "1700000000.000100", "2027-01-01T00:00:00Z"].find((x) => !p.pattern || p.pattern.test(x));
  if (!v) throw new Error(`no sample for ${name}`);
  return p.type === "array" ? [v] : v;
}

describe("all built-in tools", () => {
  it("are described, annotated and reachable with the offered scopes", () => {
    for (const e of CATALOG.filter((x) => x.builtin)) {
      const svc = BUILTIN[e.builtin!.service]!;
      const f = fake();
      expect(new Set(svc.tools.map((t) => t.name)).size).toBe(svc.tools.length);
      for (const t of f.up(e.builtin!.service).describe()) {
        expect(t.description!.length).toBeGreaterThan(10);
        expect(typeof t.annotations!.readOnlyHint).toBe("boolean");
        expect(typeof t.annotations!.destructiveHint).toBe("boolean");
        expect(classify(t)).toBe(svc.tools.find((d) => d.name === t.name)!.kind);
      }
      for (const pair of Object.values(e.builtin!.scopes)) {
        const [full, read] = e.builtin!.own ? [pair[1], pair[0]] : pair;
        if (e.builtin!.own) expect([read!.own, full!.own]).toEqual([undefined, true]);
        expect(f.up(e.builtin!.service, "user", full!.scopes).describe()).toHaveLength(svc.tools.length);
        const ro = f.up(e.builtin!.service, "user", read!.scopes).describe();
        expect(ro.length).toBeGreaterThan(2);
        expect(ro.every((t) => classify(t) === "read")).toBe(true);
      }
    }
  });

  it("each runs against its own host", async () => {
    for (const [name, svc] of Object.entries(BUILTIN)) {
      const f = fake(() => ({ ok: true, id: "1", mimeType: "text/plain", type: "file", encoding: "base64", content: "", attendees: [{ self: true, email: "a@example.com" }], payload: mail.payload }));
      await f.up(name).listTools();
      for (const d of svc.tools) {
        const args = Object.fromEntries(Object.entries(d.params).map(([k, p]) => [k, sample(k, p)]));
        const r = await f.run(name, d.name, args);
        expect(r.error, `${name}.${d.name}: ${r.text}`).toBe(false);
      }
      for (const h of f.hits) {
        expect(h.url.origin).toBe(new URL(svc.base).origin);
        expect(h.auth).toBe(`Bearer ${KEY}`);
      }
    }
  });

  it("rejects bad arguments before any request", async () => {
    const f = fake();
    for (const [s, t, a] of [
      ["gmail", "get_message", { message_id: "../x" }], ["gmail", "get_message", { message_id: ".." }], ["gmail", "get_message", {}],
      ["gmail", "send_message", { to: ["a@b.co\r\nBcc: c@d.e"], subject: "s", body: "b" }], ["gmail", "send_message", { to: ["a@b.co"], subject: "s\nBcc: x", body: "b" }],
      ["github", "get_file", { repo: "o/r", path: "../../user" }], ["github", "list_issues", { repo: "o/r", extra: 1 }],
      ["slack", "post_message", { channel: "#general", text: "x" }], ["github", "search_issues", { repo: "o/r", query: "x repo:evil/r" }],
    ] as const) expect((await f.run(s, t, a)).error).toBe(true);
    expect(f.hits).toHaveLength(0);
  });

  it("reports API errors as tool errors", async () => {
    const f = fake(() => Response.json({ error: { message: "Insufficient Permission" } }, { status: 403 }));
    expect((await f.run("gmail", "get_message", { message_id: "a" })).text).toContain("Insufficient Permission. The connector may lack");
    expect((await f.up("gmail").listTools()).length).toBeGreaterThan(0);
    await expect(fake(() => new Response("", { status: 401 })).up("gmail").listTools()).rejects.toMatchObject({ kind: "auth" });
    await expect(fake(() => ({ ok: false, error: "invalid_auth" })).up("slack").listTools()).rejects.toMatchObject({ kind: "auth" });
    expect((await fake(() => ({ ok: false, error: "missing_scope", needed: "users:read" })).run("slack", "list_users")).text).toContain("users:read");
  });
});

describe("services", () => {
  it("gmail", async () => {
    const f = fake((h) => (h.url.pathname.endsWith("/messages") ? { messages: [{ id: "m1" }], nextPageToken: "n" } : h.url.pathname.endsWith("/profile") ? { emailAddress: "me@example.com" } : mail));
    expect((await f.run("gmail", "search_messages", { query: "is:unread" })).data).toMatchObject({ messages: [{ id: "m1", subject: "Plans" }], next_page_token: "n" });
    expect(f.hits[0]!.url.searchParams.get("q")).toBe("is:unread");
    expect((await f.run("gmail", "get_message", { message_id: "m1" })).data).toMatchObject({ body: "Hello & bye", attachments: [{ filename: "a.pdf" }] });
    await f.run("gmail", "send_message", { to: ["a@example.com"], subject: "こんにちは", body: "hi" });
    expect(f.last().url.pathname).toBe("/gmail/v1/users/me/messages/send");
    expect(raw(f.last())).toContain("Subject: =?UTF-8?B?");
    await f.run("gmail", "reply_to_message", { message_id: "m1", body: "ok", reply_all: true });
    expect(f.last().json.threadId).toBe("t1");
    for (const l of ["Subject: Re: Plans", "To: Ana <ana@example.com>", "Cc: bo@example.com", "In-Reply-To: <x@y>"]) expect(raw(f.last())).toContain(l);
    expect((await f.run("gmail", "modify_labels", { message_id: "m1", add: ["TRASH"] })).error).toBe(true);
  });

  it("drive", async () => {
    const f = fake((h) => (h.url.pathname.endsWith("/export") ? "doc text" : h.url.pathname.endsWith("/files") && h.method === "GET" ? { files: [{ id: "f", name: "n" }] } : { id: "f", name: "n", mimeType: "application/vnd.google-apps.document", parents: ["p0"] }));
    await f.run("google-drive", "search_files", { query: "it's", folder_id: "root" });
    expect(f.last().url.searchParams.get("q")).toBe("trashed = false and fullText contains 'it\\'s' and 'root' in parents");
    expect((await f.run("google-drive", "read_file", { file_id: "f" })).data.content).toBe("doc text");
    await f.run("google-drive", "create_file", { name: "N", content: "body" });
    expect(f.last().type).toContain("multipart/related");
    expect(f.last().body).toContain("application/vnd.google-apps.document");
    await f.run("google-drive", "update_file", { file_id: "f", folder_id: "p1" });
    expect(f.last().url.searchParams.get("removeParents")).toBe("p0");
    expect((await fake(() => ({ mimeType: "application/pdf" })).run("google-drive", "read_file", { file_id: "f" })).error).toBe(true);
  });

  it("calendar", async () => {
    const ev = { id: "e", summary: "S", start: { date: "2027-01-01" }, end: { date: "2027-01-02" }, attendees: [{ email: "me@x.io", self: true }, { email: "b@x.io", responseStatus: "accepted" }] };
    const f = fake((h) => (h.method === "DELETE" ? new Response(null, { status: 204 }) : h.url.pathname.endsWith("/events") && h.method === "GET" ? { items: [ev] } : structuredClone(ev)));
    expect((await f.run("google-calendar", "list_events", { start: "2027-01-01T00:00:00Z" })).data.events[0].start).toBe("2027-01-01");
    expect(f.last().url.searchParams.get("timeMax")).toBe("2027-01-08T00:00:00.000Z");
    await f.run("google-calendar", "create_event", { summary: "S", start: "2027-01-01", end: "2027-01-02", notify: false });
    expect(f.last().json).toEqual({ summary: "S", start: { date: "2027-01-01" }, end: { date: "2027-01-02" } });
    expect(f.last().url.searchParams.get("sendUpdates")).toBe("none");
    await f.run("google-calendar", "respond_to_event", { event_id: "e", response: "declined" });
    expect(f.last().json.attendees[0].responseStatus).toBe("declined");
    await f.run("google-calendar", "update_event", { event_id: "e", attendees: ["b@x.io"] });
    expect(f.last().json.attendees).toEqual([{ email: "b@x.io", responseStatus: "accepted" }]);
    expect((await f.run("google-calendar", "delete_event", { event_id: "e" })).data).toEqual({ deleted: "e" });
  });

  it("github", async () => {
    const f = fake((h) => h.url.pathname === "/installation/repositories" ? { repositories: [{ full_name: "o/r" }] }
      : h.url.pathname.includes("/contents/") ? { type: "file", encoding: "base64", content: Buffer.from("hello").toString("base64"), path: "a b.md" }
      : h.url.pathname === "/search/issues" ? { items: [{ number: 1, repository_url: "https://api.github.com/repos/o/r" }, { number: 2, repository_url: "https://api.github.com/repos/x/y" }] }
      : h.method === "GET" ? [{ number: 1, title: "i" }, { number: 2, pull_request: {} }] : { number: 3, merged: true });
    expect((await f.run("github", "list_repositories", {}, "app")).data.repositories).toEqual([{ full_name: "o/r" }]);
    expect((await f.run("github", "list_issues", { repo: "o/r" })).data.issues).toHaveLength(1);
    expect((await f.run("github", "get_file", { repo: "o/r", path: "a b.md" })).data.content).toBe("hello");
    expect(f.last().url.pathname).toBe("/repos/o/r/contents/a%20b.md");
    expect((await f.run("github", "search_issues", { repo: "o/r", query: "user bug" })).data.items).toHaveLength(1);
    await f.run("github", "merge_pull_request", { repo: "o/r", number: 3, method: "squash" });
    expect(f.last()).toMatchObject({ method: "PUT", json: { merge_method: "squash" } });
  });

  it("slack", async () => {
    const f = fake(() => ({ ok: true, channel: "C0123456789", ts: "1700000000.000100", messages: [{ ts: "1", user: "U1", text: "yo" }], response_metadata: { next_cursor: "" } }));
    expect((await f.run("slack", "read_channel", { channel: "C0123456789" })).data).toEqual({ messages: [{ ts: "1", user: "U1", text: "yo" }] });
    await f.run("slack", "post_message", { channel: "C0123456789", text: "a&b", thread_ts: "1700000000.000100" });
    expect(f.last().url.pathname).toBe("/api/chat.postMessage");
    expect(f.last().form.get("text")).toBe("a&b");
  });
});

describe("through the gateway", () => {
  it("signs in, enforces policy and redacts", async () => {
    let valid = KEY;
    const f = fake((h) => (h.auth !== `Bearer ${valid}` ? new Response("", { status: 401 }) : { ...mail, snippet: KEY, messages: [] }));
    const t = await setup({}, { transport: f.transport });
    const auth = { kind: "vercel-connect", connector: "google-gmail/gmail" };
    await expect(t.admin("POST", "connectors", { catalog: "gmail", auth: { kind: "bearer", token: KEY } })).rejects.toMatchObject({ status: 400 });
    await expect(t.admin("POST", "connectors", { catalog: "gmail", auth: { ...auth, subject: "app" } })).rejects.toMatchObject({ status: 400 });
    expect((await t.admin("POST", "connectors", { catalog: "google-drive", auth })).auth.scopes).toEqual(["https://www.googleapis.com/auth/drive.readonly"]);
    const c = await t.admin("POST", "connectors", { catalog: "gmail", auth: { ...auth, scopes: ["https://www.googleapis.com/auth/gmail.modify"] }, grants: { development: "write" } });
    expect(c).toMatchObject({ id: "gmail", status: "needs_auth", builtin: "gmail", auth: { subject: "user", scopes: ["https://www.googleapis.com/auth/gmail.modify"] } });
    t.connect.token = KEY;
    expect((await t.admin("POST", "connectors/gmail/refresh")).status).toBe("connected");
    const tok = (await t.pair()).agents.claude;
    const r = await t.invoke(tok, "get_message", { message_id: "m1" }, "gmail");
    expect(r.text).toContain("[redacted]");
    expect((await t.invoke(tok, "trash_message", { message_id: "m1" }, "gmail")).text).toContain("Approval required");
    valid = "fresh-token-123";
    t.connect.token = valid;
    expect((await t.invoke(tok, "get_message", { message_id: "m1" }, "gmail")).isError).toBe(false);
  });

  it("defaults GitHub and Slack to the app subject", async () => {
    const f = fake(() => ({ ok: true, repositories: [] }));
    const t = await setup({}, { transport: f.transport });
    t.connect.token = KEY;
    for (const catalog of ["github-api", "slack-api"])
      expect(await t.admin("POST", "connectors", { catalog, auth: { kind: "vercel-connect", connector: "x/y" } })).toMatchObject({ status: "connected", auth: { subject: "app", scopes: [] } });
    expect(f.hits[0]!.url.pathname).toBe("/installation/repositories");
  });
});
