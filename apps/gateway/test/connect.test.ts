import { ConnectError } from "@vercel/connect";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { CATALOG } from "../src/catalog";
import { NeedsAuthError, connectDetail, connectFailure, type ConnectAuth } from "../src/connect";
import { genKey } from "../src/connectors";
import { connectCommands } from "../src/ui/commands";
import { KEY, ORIGIN, setup } from "./helpers";

const G = "https://www.googleapis.com/auth/";
const refusal = () => connectFailure(new ConnectError("Token parameters are not allowed for this Google child connector.", { status: 403 }));

async function world(catalog = "gmail", scopes = [`${G}gmail.modify`]) {
  const asked: string[][] = [];
  const st = { signedIn: true };
  const check = (a: ConnectAuth) => {
    asked.push(a.scopes);
    if (!a.scopes.every((s) => s.endsWith(".readonly"))) throw refusal();
  };
  const t = await setup({}, {
    transport: async () => Response.json({ id: "m", messages: [] }),
    connect: {
      async token(a) {
        check(a);
        if (!st.signedIn) throw new NeedsAuthError();
        return KEY;
      },
      async authorize(a) {
        check(a);
        return "https://connect.example.com/authorize";
      },
      forget() {},
    },
  });
  const c = await t.admin("POST", "connectors", { catalog, auth: { kind: "vercel-connect", connector: "x/y", scopes }, grants: { development: "write" } });
  return { t, c, asked, st };
}

describe("managed Google scopes", () => {
  it.each([
    ["gmail", ["gmail.modify"], "gmail.readonly"],
    ["google-drive", ["drive"], "drive.readonly"],
    ["google-calendar", ["calendar.readonly", "calendar.events"], "calendar.readonly"],
  ])("%s falls back to read-only", async (id, scopes, only) => {
    const { t, c, asked } = await world(id, scopes.map((s) => G + s));
    expect(c).toMatchObject({ status: "connected", readOnlyFallback: true, auth: { scopes: scopes.map((s) => G + s) } });
    expect(asked.at(-1)).toEqual([G + only]);
    const { tools } = await t.admin("GET", `connectors/${id}/tools`);
    expect(tools.length).toBeGreaterThan(2);
    expect(tools.every((x: any) => x.class === "read")).toBe(true);
  });

  it("holds on other instances and recovers old failures", async () => {
    const { t, asked } = await world();
    const tok = (await t.pair()).agents.claude;
    const other = createApp(t.opts);
    const rpc = async (name: string, args: object) => (await (await other.handle(new Request(`${ORIGIN}/mcp`, {
      method: "POST", headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }))).json()).result;
    asked.length = 0;
    expect((await rpc("search_tools", {})).content[0].text).not.toContain("send_message");
    expect(asked).toHaveLength(0);
    expect((await rpc("call_tool", { connector: "gmail", tool: "search_messages", arguments: {} })).isError).toBeUndefined();
    expect(asked).toEqual([[`${G}gmail.readonly`]]);

    const key = `tools/${genKey((await t.gateway.control.read()).connectors[0]!)}.json`;
    const old = { tools: null, fetchedAt: 0, checkedAt: t.clock.t, status: "error", error: "Vercel Connect could not provide a token. Check the connector ID and that it is attached to this project." };
    await t.store.cas(key, JSON.stringify({ rev: "1", data: old }), (await t.store.get(key))!.etag);
    t.clock.t += 31_000;
    expect((await t.invoke(tok, "search_messages", {}, "gmail")).isError).toBe(false);
  });

  it("falls back when starting sign-in", async () => {
    const { t, st, asked } = await world();
    st.signedIn = false;
    expect(await t.admin("POST", "connectors/gmail/refresh")).toMatchObject({ status: "needs_auth", readOnlyFallback: true });
    expect((await t.admin("POST", "connectors/gmail/authorize")).url).toContain("connect.example.com");
    expect(asked.at(-1)).toEqual([`${G}gmail.readonly`]);
  });

  it("keeps write scopes on an own client", async () => {
    const t = await setup({}, { transport: async () => Response.json({}) });
    t.connect.token = KEY;
    const c = await t.admin("POST", "connectors", { catalog: "gmail", auth: { kind: "vercel-connect", connector: "oauth/gmail", scopes: [`${G}gmail.modify`] } });
    expect(c.readOnlyFallback).toBe(false);
    expect((await t.admin("GET", "connectors/gmail/tools")).tools.some((x: any) => x.name === "send_message")).toBe(true);
  });

  it("shows the own-client command", () => {
    const e = CATALOG.find((x) => x.id === "gmail")!;
    expect(connectCommands(e, { project: "gw", team: "acme" }, "", true).split("\n")[0]).toBe("vercel connect create google --connection-method oauth --name gmail --data @google-oauth.json --scope acme");
  });
});

describe("Vercel Connect errors", () => {
  it("reach the owner but not agents", async () => {
    const t = await setup();
    t.connect.token = KEY;
    await t.addConnector("drive", { kind: "vercel-connect", connector: "a/b" });
    await t.grant({ drive: { access: "read" } });
    const tok = (await t.pair()).agents.claude;
    const fail = async () => { throw connectFailure(new ConnectError("Connector is not linked to this project.", { status: 404 })); };
    t.connect.provider.token = fail;
    t.connect.provider.authorize = fail;
    const r = await t.invoke(tok, "list_files");
    expect(r.text).toContain("could not provide a token");
    expect(r.text).not.toContain("linked");
    expect((await t.admin("POST", "connectors/drive/refresh")).error).toBe("Vercel Connect: Connector is not linked to this project. (HTTP 404)");
    await expect(t.admin("POST", "connectors/drive/authorize")).rejects.toThrow("not linked to this project");
  });

  it("doesn't fall back on other refusals", async () => {
    const t = await setup();
    t.connect.provider.token = async () => { throw connectFailure(new ConnectError("Forbidden.", { status: 403 })); };
    const c = await t.admin("POST", "connectors", { catalog: "gmail", auth: { kind: "vercel-connect", connector: "a/b", scopes: [`${G}gmail.modify`] } });
    expect(c).toMatchObject({ status: "error", readOnlyFallback: false, error: "Vercel Connect: Forbidden. (HTTP 403)" });
  });

  it("strips secrets and trims", () => {
    for (const s of ["Bearer abcdefgh12345", "client_secret=hunter2", '"access_token":"hunter2"', "eyJhbGciOi.eyJzdWIiOi.c2ln", "ya29.a0AfH6SMBx", "ghp_abcdef123456", "https://x.io/cb?code=hunter2", "Zx81kQpLmN0vR7tY2wB4cD6f"])
      expect(connectDetail(`Bad ${s} here`)).not.toContain(s.split(/[= :"?.]/).filter(Boolean).at(-1)!);
    expect(connectDetail('Failed to get token: 500 Oops - {"leak":1}', 500)).toBe("Failed to get token: 500");
    expect(connectDetail("x ".repeat(500))!.length).toBeLessThanOrEqual(240);
    expect(connectDetail("Scope https://www.googleapis.com/auth/calendar.events.readonly is unknown")).toContain("calendar.events.readonly");
    const plain = new Error("internal");
    expect(connectFailure(plain)).toBe(plain);
  });
});
