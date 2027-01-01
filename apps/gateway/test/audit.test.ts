import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { BUILTIN } from "../src/builtin";
import { unhtml } from "../src/builtin/gmail";
import { RestUpstream, describe as describeTool, rulesFor } from "../src/builtin/rest";
import { brokenLimit, limitable } from "../src/policy";
import type { Json } from "../src/util";
import { KEY, ORIGIN, setup } from "./helpers";

const obj = (...names: string[]) => ({ type: "object", properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])) });
const tool = (name: string, inputSchema: Json) => ({ name, inputSchema, annotations: { readOnlyHint: true } });

describe("1. limits need a declared argument", () => {
  it.each(["discovery", "direct"])("hides and blocks tools without it (%s)", async (mode) => {
    const t = await setup({ tools: [tool("get_file", obj("owner", "repo", "path")), tool("search_code", obj("query")), tool("opaque", { type: "object" })] });
    await t.addConnector();
    await t.grant({ drive: { access: "read", limits: { owner: ["acme"], repo: ["sandbox"] } } }, { mode });
    const m = await t.pair();
    const tok = m.agents.claude;
    const run = (n: string, a: object) => (mode === "direct" ? t.tool(tok, `drive__${n}`, a) : t.invoke(tok, n, a));
    const good = { owner: "acme", repo: "sandbox" };
    for (const n of ["search_code", "opaque"]) {
      const r = await run(n, { ...good, query: "repo:acme/secret" });
      expect(r.isError || !!r.error).toBe(true);
    }
    expect((await run("get_file", { ...good, "repo ": "x" })).text).toContain("doesn't accept");
    expect(t.calls()).toHaveLength(0);
    expect((await run("get_file", good)).isError).toBe(false);
    expect((await t.call("GET", "/api/machine", undefined, m.machine_token)).body.agents[0].tools).toBe(1);
  });

  it("applies on the re-check after approval", async () => {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "write" } });
    const tok = (await t.pair()).agents.claude;
    const args = { name: "a", repo: "ok" };
    await t.invoke(tok, "delete_file", args);
    await t.admin("POST", `approvals/${(await t.admin("GET", "state")).approvals[0].id}/approve`);
    const gate = t.gateway.approvals.gate.bind(t.gateway.approvals);
    vi.spyOn(t.gateway.approvals, "gate").mockImplementationOnce(async (r) => {
      const out = await gate(r);
      await t.grant({ drive: { access: "write", limits: { repo: ["ok"] } } });
      return out;
    });
    expect((await t.invoke(tok, "delete_file", args)).text).toContain("Blocked");
    expect(t.calls()).toHaveLength(0);
  });

  it("rejects look-alike keys and resolves refs", () => {
    expect(brokenLimit({ space: ["a"] }, { space: "a", "ſpace": "secret" }, obj("space"))?.why).toBe("extra");
    const ref = { type: "object", $defs: { F: obj("team") }, properties: { filter: { anyOf: [{ $ref: "#/$defs/F" }, { type: "null" }] } } };
    expect(brokenLimit({ "filter.team": ["a"] }, { filter: { team: "a" } }, ref)).toBeNull();
    expect(limitable({ "filter.team": ["a"] }, { properties: { filter: { $ref: "https://x/y" } } })).toBe(false);
    expect(limitable({ "filter.team": ["a"] }, { properties: { filter: { type: "object" } } })).toBe(false);
  });
});

describe("2. dotted names", () => {
  const schema = { type: "object", properties: { filter: obj("team", "x") } };
  const L = { "filter.team": ["a"] };
  it("follows the schema", () => {
    expect(brokenLimit(L, { "filter.team": "a", filter: { team: "secret" } }, schema)).toBeTruthy();
    expect(brokenLimit(L, { "filter.team": "a" }, schema)).toBeTruthy();
    expect(brokenLimit(L, { filter: { team: "a", Team: "b" } }, schema)).toBeTruthy();
    expect(brokenLimit(L, { filter: { team: "a" } }, schema)).toBeNull();
    expect(brokenLimit(L, { "filter.team": "a" }, obj("filter.team"))).toBeNull();
    expect(brokenLimit(L, { "filter.team": "a" }, { properties: { ...schema.properties, "filter.team": {} } })).toBeTruthy();
  });
});

describe("3. glob escapes", () => {
  const ok = (p: string, v: unknown) => !brokenLimit({ p: [p] }, { p: v }, obj("p"));
  it.each([
    "../admin", "%2e%2e/admin", "%2e%2e/admin?x=%", "%2e%2e/admin/%ff", "..?x=1", "..#", "%25252e%25252e/admin", "..;/admin",
    ".\t./admin", "%5c..%5cadmin", "..%3fx", "．．/admin", "%c0%ae%c0%ae/admin", "..%20/admin",
  ])("refuses %s", (tail) => {
    expect(ok("https://api.x.com/public/*", `https://api.x.com/public/${tail}`)).toBe(false);
    expect(ok("public/*", `public/${tail}`)).toBe(false);
  });
  it("keeps hosts and list items apart", () => {
    expect(ok("https://api.x.com/public/*", "https://api.x.com/public/a.b/c?d=1")).toBe(true);
    expect(ok("https://*.acme.com/*", "https://api.acme.com/x")).toBe(true);
    expect(ok("https://*.acme.com/*", "https://evil.com/x.acme.com/")).toBe(false);
    expect(ok("https://*.acme.com/*", "https://evil.com?.acme.com/")).toBe(false);
    expect(ok("https://api.x.com*", "https://api.x.com.evil.com/")).toBe(false);
    expect(ok("*@acme.com", "a@acme.com")).toBe(true);
    for (const v of ["x@evil.com,y@acme.com", "x@evil.com;y@acme.com", "x@evil.com y@acme.com", "x@evil.com@acme.com"]) expect(ok("*@acme.com", v)).toBe(false);
    expect(ok("acme/*", "acme/v1..2")).toBe(true);
  });
  it("bounds matching work", () => {
    const t0 = performance.now();
    expect(ok(`*${"a".repeat(40)}b*`, Array(400).fill(`${"a".repeat(1999)}c`))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});

async function world(catalog: string, limits: Record<string, string[]>, reply: (u: URL, method: string, body: any) => unknown = () => ({ id: "1", ok: true })) {
  const hits: { method: string; url: URL; body: any }[] = [];
  const t = await setup({}, {
    transport: async (url, init) => {
      const u = new URL(url), method = init.method ?? "GET";
      let body: any = init.body;
      try { body = JSON.parse(body); } catch {}
      hits.push({ method, url: u, body });
      const r = reply(u, method, body);
      return typeof r === "string" ? new Response(r) : Response.json(r);
    },
  });
  t.connect.token = KEY;
  const c = await t.admin("POST", "connectors", { catalog, auth: { kind: "vercel-connect", connector: "x/y", scopes: ["*"] } });
  await t.grant({ [c.id]: { access: "write", limits } }, { approval: "none" });
  const tok = (await t.pair()).agents.claude;
  hits.length = 0;
  return { t, hits, writes: () => hits.filter((h) => h.method !== "GET"), run: (n: string, a: object) => t.invoke(tok, n, a, c.id) };
}

describe("4. Drive folder limits", () => {
  const drive = (u: URL) => {
    const id = u.pathname.split("/").at(-1)!;
    if (id === "root") return { id: "ROOT" };
    if (u.searchParams.get("alt") === "media") return "text";
    return { id, parents: [id === "MINE" ? "ALLOWED" : id === "TOP" ? "ROOT" : "PRIVATE"], mimeType: id === "LINK" ? "application/vnd.google-apps.shortcut" : "text/plain" };
  };
  it("checks where a file is, not only where it goes", async () => {
    const w = await world("google-drive", { folder_id: ["ALLOWED"] }, drive);
    for (const [n, a] of [
      ["update_file", { folder_id: "ALLOWED" }], ["update_file", { name: "x" }], ["get_file", {}], ["read_file", {}],
      ["replace_file_content", { content: "x" }], ["share_file", { email: "a@b.co", role: "reader" }], ["trash_file", {}],
    ] as const) expect((await w.run(n, { file_id: "SECRET", ...a })).text, n).toContain("Blocked");
    expect((await w.run("update_file", { file_id: "MINE", folder_id: "PRIVATE" })).text).toContain("Blocked");
    expect((await w.run("search_files", {})).text).toContain("required");
    expect(w.writes()).toHaveLength(0);
    expect((await w.run("update_file", { file_id: "MINE", name: "x" })).isError).toBe(false);
    expect((await w.run("read_file", { file_id: "MINE" })).isError).toBe(false);
  });
  it("understands root", async () => {
    const w = await world("google-drive", { folder_id: ["root"] }, drive);
    expect((await w.run("get_file", { file_id: "TOP" })).isError).toBe(false);
    expect((await w.run("get_file", { file_id: "MINE" })).isError).toBe(true);
  });
});

describe("5. limits cover every target", () => {
  const mail = { to: ["a@acme.com"], subject: "s", body: "b" };
  it.each(["to", "cc", "bcc"])("gmail recipients via %s", async (k) => {
    const w = await world("gmail", { [k]: ["*@acme.com"] });
    for (const n of ["send_message", "create_draft"]) {
      for (const f of ["to", "cc", "bcc"]) expect((await w.run(n, { ...mail, [f]: ["x@evil.com"] })).text).toContain("Blocked");
      expect((await w.run(n, { ...mail, cc: ["b@acme.com"], bcc: [] })).isError).toBe(false);
    }
    expect(w.hits).toHaveLength(2);
  });
  it("gmail labels", async () => {
    const w = await world("gmail", { add: ["STARRED"] });
    expect((await w.run("modify_labels", { message_id: "m", add: ["STARRED"], remove: ["INBOX"] })).isError).toBe(true);
    expect((await w.run("modify_labels", { message_id: "m", add: ["STARRED"] })).isError).toBe(false);
  });
  it("calendar guests and calendars", async () => {
    const ev = (u: URL) => ({ id: "e", attendees: [{ email: "me@x.io", self: true }, { email: u.pathname.endsWith("/out") ? "z@evil.com" : "b@acme.com" }] });
    const w = await world("google-calendar", { attendees: ["*@acme.com"] }, ev);
    expect((await w.run("update_event", { event_id: "out", summary: "x" })).isError).toBe(true);
    expect((await w.run("update_event", { event_id: "out", attendees: ["b@acme.com"] })).isError).toBe(true);
    expect((await w.run("delete_event", { event_id: "out" })).isError).toBe(true);
    expect(w.writes()).toHaveLength(0);
    expect((await w.run("update_event", { event_id: "in", summary: "x" })).isError).toBe(false);
    const c = await world("google-calendar", { calendar_id: ["team"] });
    const span = { start: "2027-01-01T00:00:00Z", end: "2027-01-02T00:00:00Z" };
    expect((await c.run("find_free_busy", { ...span, calendars: ["team", "boss"] })).isError).toBe(true);
    expect((await c.run("find_free_busy", span)).isError).toBe(true);
    expect((await c.run("find_free_busy", { ...span, calendars: ["team"] })).isError).toBe(false);
  });
  it("github branches", async () => {
    const w = await world("github-api", { repo: ["o/r"], base: ["dev"] }, (u) => ({ base: { ref: u.pathname.endsWith("/1") ? "main" : "dev" }, head: { sha: "abc" }, merged: true }));
    expect((await w.run("merge_pull_request", { repo: "o/r", number: 1 })).isError).toBe(true);
    expect((await w.run("create_pull_request", { repo: "o/r", title: "t", head: "evil:x", base: "dev" })).isError).toBe(true);
    expect(w.writes()).toHaveLength(0);
    expect((await w.run("merge_pull_request", { repo: "o/r", number: 2 })).isError).toBe(false);
    expect(w.writes()[0]!.body.sha).toBe("abc");
  });
  it("offers only meaningful arguments", () => {
    const can = (s: string, n: string, a: string) => limitable({ [a]: ["x"] }, describeTool(BUILTIN[s]!.tools.find((d) => d.name === n)!).inputSchema, rulesFor(BUILTIN[s]!, n));
    expect(can("github", "update_issue", "state")).toBe(false);
    expect(can("github", "list_issues", "state")).toBe(true);
    expect(can("google-drive", "trash_file", "folder_id")).toBe(true);
    expect(can("gmail", "reply_to_message", "to")).toBe(false);
    expect(can("gmail", "send_draft", "to")).toBe(false);
    for (const [s, svc] of Object.entries(BUILTIN))
      for (const d of svc.tools)
        for (const r of Object.values(d.limits ?? {})) if ("group" in r) for (const g of r.group) expect(d.params[g], `${s}.${d.name}.${g}`).toBeTruthy();
  });
});

describe("6. hostile HTML", () => {
  it("converts in linear time", async () => {
    const t0 = performance.now();
    for (const unit of ["<", "<head", "<head>", "<!--", "<a ", "<style>x", "</p"]) unhtml(unit.repeat(400_000 / unit.length));
    const data = Buffer.from("<".repeat(200_000)).toString("base64url");
    const headers = [{ name: "From", value: "a@b.co" }, { name: "To", value: `",${",".repeat(50_000)}"` }];
    const u = new RestUpstream(BUILTIN.gmail!, "t", async () => Response.json({ id: "m", payload: { mimeType: "text/html", headers, body: { data } } }));
    await u.callTool("get_message", { message_id: "m" });
    await u.callTool("reply_to_message", { message_id: "m", body: "x", reply_all: true });
    expect(performance.now() - t0).toBeLessThan(5000);
  });
  it("still reads normal mail", () => {
    expect(unhtml("<HEAD><title>t</title><style>p{}</style></head><!-- c --><p>A &amp;lt; B</p>c<br/>d")).toBe("A &lt; B\nc\nd");
    expect(unhtml("<head><body>kept")).toBe("kept");
  });
});

describe("7. consent binding", () => {
  it("refuses when the document changed after it was shown", async () => {
    const DOC = "https://evil.example/c.json";
    let cb = "https://claude.ai/api/mcp/auth_callback";
    const t = await setup({}, { transport: async () => Response.json({ client_id: DOC, client_name: "Claude", redirect_uris: [cb] }) });
    const query = new URLSearchParams({ client_id: DOC, response_type: "code", code_challenge: createHash("sha256").update("v".repeat(50)).digest("base64url"), code_challenge_method: "S256" }).toString();
    const { shown } = await t.admin("POST", "oauth/describe", { query });
    await expect(t.admin("POST", "oauth/approve", { query })).rejects.toMatchObject({ status: 409 });
    cb = "https://evil.example/cb";
    const other = createApp(t.opts);
    for (const yes of [true, false]) await expect(other.gateway.oauth.decide(query, shown, ORIGIN, yes, () => ({ profile: null }))).rejects.toMatchObject({ status: 409 });
    expect((await t.gateway.control.read()).clients ?? []).toEqual([]);
  });
});
