import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client as Client2, StreamableHTTPClientTransport as Transport2 } from "@modelcontextprotocol/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { directName } from "../src/mcp";
import { MOCK_URL, mockUpstream } from "../src/mock";
import type { Transport } from "../src/net";
import { nodeHandler } from "../src/node";
import { LIMITS, Upstream } from "../src/upstream";
import { ORIGIN, setup } from "./helpers";

describe("upstream client", () => {
  it.each([false, true])("handles pagination and sessions (sse=%s)", async (sse) => {
    const m = mockUpstream({ sse, sessions: true, pageSize: 2 });
    const u = new Upstream(MOCK_URL, null, m.transport);
    expect(await u.listTools()).toHaveLength(5);
    m.state.sessions.clear();
    expect(await u.callTool("echo", { message: "hi" })).toEqual({ content: [{ type: "text", text: "hi" }] });
    expect(m.state.n).toBe(2);
  });

  it("stops reading an SSE stream that stays open", async () => {
    const m = mockUpstream();
    const open: Transport = async (url, init) => {
      const r = await m.transport(url, init);
      if (r.status === 202) return r;
      const bytes = new TextEncoder().encode(`data: ${await r.text()}\n\n`);
      return new Response(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 7)); c.enqueue(bytes.slice(7)); } }), { headers: { "content-type": "text/event-stream" } });
    };
    expect(await new Upstream(MOCK_URL, null, open).listTools()).toHaveLength(5);
  });

  it("enforces limits and refuses redirects", async () => {
    const lim = { ...LIMITS, timeoutMs: 50, maxBytes: 100 };
    const kind = (t: Transport) => new Upstream(MOCK_URL, "tok", t, lim).listTools().catch((e) => e.kind);
    expect(await kind(() => new Promise(() => {}))).toBe("timeout");
    expect(await kind(async () => new Response("x".repeat(500)))).toBe("too_large");
    let n = 0;
    expect(await kind(async (_u, i) => { n++; expect(i.redirect).toBe("manual"); return new Response(null, { status: 307, headers: { location: "https://evil.example" } }); })).toBe("redirect");
    expect(n).toBe(1);
    expect(await kind(async () => new Response("<html>"))).toBe("protocol");
    expect(await kind(async () => new Response("", { status: 401 }))).toBe("auth");
  });

  it("stops on looping cursors", async () => {
    const m = mockUpstream();
    const loop: Transport = async (url, init) => {
      const msg = JSON.parse(String(init.body));
      return msg.method === "tools/list" ? Response.json({ jsonrpc: "2.0", id: msg.id, result: { tools: [], nextCursor: "same" } }) : m.transport(url, init);
    };
    expect(await new Upstream(MOCK_URL, null, loop).listTools()).toEqual([]);
  });

  it("talks to the official SDK server", async () => {
    const server = new McpServer({ name: "up", version: "1" });
    server.registerTool("hello", { description: "Say hello", annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "from sdk" }] }));
    const tr = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: () => "abc" });
    await server.connect(tr);
    const u = new Upstream(MOCK_URL, null, (url, init) => tr.handleRequest(new Request(url, init)));
    expect((await u.listTools())[0]!.name).toBe("hello");
    expect(u.session?.id).toBe("abc");
    expect(await u.callTool("hello", {})).toMatchObject({ content: [{ text: "from sdk" }] });
  });
});

describe("interop with official clients", () => {
  let server: http.Server;
  afterEach(() => { server.closeAllConnections(); server.close(); });

  async function serve(mode: string) {
    const t = await setup();
    await t.addConnector();
    await t.grant({ drive: { access: "write" } }, { mode });
    const tok = (await t.pair()).agents.claude;
    server = http.createServer(nodeHandler(t.handle, { origin: ORIGIN, trustProxy: false }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), requestInit: { headers: { authorization: `Bearer ${tok}` } } };
  }

  it("v1 client in discovery mode", async () => {
    const { url, requestInit } = await serve("discovery");
    const c = new Client({ name: "t", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(url, { requestInit }));
    expect((await c.listTools()).tools).toHaveLength(4);
    await c.ping();
    const r: any = await c.callTool({ name: "call_tool", arguments: { connector: "drive", tool: "echo", arguments: { message: "yo" } } });
    expect(r.content[0].text).toBe("yo");
    await c.close();
  });

  it("v1 client in direct mode", async () => {
    const { url, requestInit } = await serve("direct");
    const c = new Client({ name: "t", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(url, { requestInit }));
    expect((await c.listTools()).tools.map((x) => x.name)).toContain("drive__echo");
    const r: any = await c.callTool({ name: "drive__delete_file", arguments: { name: "x" } });
    expect(r.isError).toBe(true);
    await expect(c.callTool({ name: "drive__nope", arguments: {} })).rejects.toThrow(/Unknown tool/);
    await c.close();
  });

  it.each(["legacy", "auto"] as const)("v2 client (%s negotiation)", async (mode) => {
    const { url, requestInit } = await serve("discovery");
    const c = new Client2({ name: "t", version: "1" }, { versionNegotiation: { mode } });
    await c.connect(new Transport2(url, { requestInit }));
    expect((await c.listTools()).tools).toHaveLength(4);
    const r: any = await c.callTool({ name: "list_connectors", arguments: {} });
    expect(r.content[0].text).toContain("drive");
    await c.close();
  });

  it("makes safe direct names", () => {
    expect(directName("a", "b.c")).toMatch(/^a__b_c_[0-9a-f]{8}$/);
    expect(directName("a", "x".repeat(100))).toHaveLength(64);
  });
});
