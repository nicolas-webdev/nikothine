import type { Transport } from "./net";
import type { Json } from "./util";

/** In-process Streamable HTTP MCP server for local development and tests. */
export interface MockOptions {
  tools?: Json[];
  token?: string | null;
  sse?: boolean;
  sessions?: boolean;
  pageSize?: number;
  call?: (name: string, args: Json) => Json | Promise<Json>;
}

export const MOCK_URL = "https://mock.example.com/mcp";

const text = (t: string) => ({ content: [{ type: "text", text: t }] });
const input = (props: Record<string, string>, required: string[] = []) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(props).map(([k, d]) => [k, { type: "string", description: d }])),
  required,
});

export const MOCK_TOOLS: Json[] = [
  { name: "list_files", description: "List files in the sample drive.", inputSchema: input({}), annotations: { readOnlyHint: true } },
  { name: "read_file", description: "Read a file from the sample drive.", inputSchema: input({ name: "File name" }, ["name"]), annotations: { readOnlyHint: true } },
  { name: "write_file", description: "Create or replace a file.", inputSchema: input({ name: "File name", content: "New content" }, ["name", "content"]), annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: "delete_file", description: "Delete a file permanently.", inputSchema: input({ name: "File name" }, ["name"]), annotations: { readOnlyHint: false, destructiveHint: true } },
  { name: "echo", description: "Echo a message back.", inputSchema: input({ message: "Message" }, ["message"]), annotations: { readOnlyHint: true } },
];

export function mockUpstream(o: MockOptions = {}) {
  const files = new Map([["hello.txt", "Hello from the nikothine gateway mock."]]);
  const state = { requests: [] as { method: string; auth: string | null; session: string | null; params: Json }[], sessions: new Set<string>(), n: 0 };
  const fallback = (name: string, a: Json): Json => {
    const f = String(a.name ?? "");
    switch (name) {
      case "list_files": return text([...files.keys()].join("\n"));
      case "read_file": return files.has(f) ? text(files.get(f)!) : { ...text("No such file."), isError: true };
      case "write_file": files.set(f, String(a.content ?? "")); return text(`Wrote ${f}.`);
      case "delete_file": return text(files.delete(f) ? `Deleted ${f}.` : "No such file.");
      default: return text(String(a.message ?? ""));
    }
  };

  const transport: Transport = async (_url, init) => {
    const h = new Headers(init.headers);
    const msg = JSON.parse(String(init.body));
    const params: Json = msg.params ?? {};
    state.requests.push({ method: msg.method, auth: h.get("authorization"), session: h.get("mcp-session-id"), params });
    if (o.token && h.get("authorization") !== `Bearer ${o.token}`) return new Response("no", { status: 401 });
    const headers: Record<string, string> = {};
    if (o.sessions && msg.method !== "initialize" && !state.sessions.has(h.get("mcp-session-id") ?? "")) return new Response("gone", { status: 404 });
    if (msg.id === undefined) return new Response(null, { status: 202 });
    let result: Json;
    if (msg.method === "initialize") {
      if (o.sessions) {
        const id = `s${++state.n}`;
        state.sessions.add(id);
        headers["mcp-session-id"] = id;
      }
      result = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "mock", version: "1" } };
    } else if (msg.method === "tools/list") {
      const tools = o.tools ?? MOCK_TOOLS;
      const from = Number(params.cursor ?? 0);
      const size = o.pageSize ?? 1000;
      result = { tools: tools.slice(from, from + size), ...(from + size < tools.length ? { nextCursor: String(from + size) } : {}) };
    } else result = await (o.call ?? fallback)(String(params.name), (params.arguments ?? {}) as Json);
    const body = { jsonrpc: "2.0", id: msg.id, result };
    if (!o.sse) return Response.json(body, { headers });
    const stream = `: hi\r\n\r\nevent: message\r\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: {} })}\r\n\r\nevent: message\ndata: ${JSON.stringify(body)}\n\n`;
    return new Response(stream, { headers: { ...headers, "content-type": "text/event-stream" } });
  };
  return { transport, state, options: o };
}
