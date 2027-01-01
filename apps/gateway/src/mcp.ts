import { sha256 } from "./crypto";
import { UNKNOWN_TOOL, textResult, unavailableText, type Caller, type Gateway, type Visible } from "./gateway";
import type { Connector, Tool } from "./model";
import { VERSION, HttpError, clip, isObj, type Json } from "./util";

export const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const PAGE = 100;

class RpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

const s = (description: string) => ({ type: "string", description });
const schema = (properties: Json, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const ro = { readOnlyHint: true, openWorldHint: false };

export const META_TOOLS: Tool[] = [
  {
    name: "list_connectors",
    description: "List the connected services this agent can use through the nikothine gateway.",
    inputSchema: schema({}),
    annotations: ro,
  },
  {
    name: "search_tools",
    description: "Search the tools available to this agent. Use a few keywords, or an empty query to browse. Returns connector and tool names for get_tool and call_tool.",
    inputSchema: schema({
      query: s("Keywords, e.g. 'create issue'."),
      connector: s("Limit to one connector id from list_connectors."),
      limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum results (default 15)." },
    }),
    annotations: ro,
  },
  {
    name: "get_tool",
    description: "Get the full description and input schema of one tool before calling it.",
    inputSchema: schema({ connector: s("Connector id."), tool: s("Tool name.") }, ["connector", "tool"]),
    annotations: ro,
  },
  {
    name: "call_tool",
    description: "Run a tool on a connector. Some calls need the user's approval; if so, ask them to approve and then retry with identical arguments.",
    inputSchema: schema(
      { connector: s("Connector id."), tool: s("Tool name."), arguments: { type: "object", description: "Arguments matching the tool's input schema." } },
      ["connector", "tool"],
    ),
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
];

const data = (v: unknown) => textResult(JSON.stringify(v, null, 2));

function arg(a: Json, k: string): string {
  const v = a[k];
  if (typeof v !== "string" || !v) throw new RpcError(-32602, `"${k}" is required.`);
  return v;
}
function argsOf(v: unknown): Json {
  if (v === undefined || v === null) return {};
  if (!isObj(v)) throw new RpcError(-32602, '"arguments" must be an object.');
  return v;
}

export function score(query: string, c: Connector, t: Tool): number {
  const terms = query.toLowerCase().split(/[\s_\-.,/]+/).filter(Boolean);
  if (!terms.length) return 1;
  const name = `${t.name} ${t.title ?? ""}`.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() + " " + t.name.toLowerCase();
  const conn = `${c.id} ${c.name}`.toLowerCase();
  const desc = (t.description ?? "").toLowerCase();
  let total = t.name.toLowerCase() === query.trim().toLowerCase() ? 20 : 0;
  for (const term of terms) total += (name.includes(term) ? 5 : 0) + (conn.includes(term) ? 3 : 0) + (desc.includes(term) ? 1 : 0);
  return total;
}

async function meta(g: Gateway, caller: Caller, name: string, a: Json): Promise<Json> {
  switch (name) {
    case "list_connectors": {
      const rows = await Promise.all(g.reachable(caller).map(async (c) => ({ c, r: await g.visible(caller, c) })));
      return data({
        connectors: rows
          .filter(({ r }) => r.tools.length || !r.known)
          .map(({ c, r }) => ({ connector: c.id, name: c.name, status: r.status, tools: r.known ? r.tools.length : null })),
      });
    }
    case "search_tools": {
      const query = typeof a.query === "string" ? a.query.slice(0, 200) : "";
      const limit = typeof a.limit === "number" && Number.isFinite(a.limit) ? Math.min(50, Math.max(1, Math.floor(a.limit))) : 15;
      const scope = g.reachable(caller).filter((c) => a.connector === undefined || c.id === a.connector);
      const rows = await Promise.all(scope.map(async (c) => ({ c, r: await g.visible(caller, c) })));
      const hits = rows
        .flatMap(({ c, r }) => r.tools.map((v) => ({ c, v, n: score(query, c, v.tool) })))
        .filter((h) => h.n > 0)
        .sort((x, y) => y.n - x.n);
      const unavailable = rows.filter(({ r }) => !r.known).map(({ c }) => c.id);
      return data({
        total: hits.length,
        tools: hits.slice(0, limit).map(({ c, v }) => ({
          connector: c.id, tool: v.tool.name, description: clip(v.tool.description ?? v.tool.title ?? "", 240),
          access: v.toolClass, ...(v.approve ? { needs_approval: true } : {}),
          ...(limited(v) ? { limited_arguments: Object.keys(v.limits) } : {}),
        })),
        ...(unavailable.length ? { unavailable } : {}),
      });
    }
    case "get_tool": {
      const hit = await g.find(caller, arg(a, "connector"), arg(a, "tool"));
      if (!hit) return textResult(UNKNOWN_TOOL, true);
      if ("unavailable" in hit) return textResult(unavailableText(hit.unavailable), true);
      return data({ connector: hit.c.id, tool: hit.v.tool.name, access: hit.v.toolClass, needs_approval: hit.v.approve, ...(limited(hit.v) ? { allowed_arguments: hit.v.limits } : {}), ...describe(hit.v.tool) });
    }
    case "call_tool":
      return (await g.invoke(caller, arg(a, "connector"), arg(a, "tool"), argsOf(a.arguments))) ?? textResult(UNKNOWN_TOOL, true);
    default:
      throw new RpcError(-32602, UNKNOWN_TOOL);
  }
}

const limited = (v: Visible) => Object.keys(v.limits).length > 0;
const limitNote = (v: Visible) =>
  limited(v) ? ` Limited to ${clip(Object.entries(v.limits).map(([k, a]) => `${k}=${a.join("|")}`).join("; "), 400)}.` : "";

function describe({ name: _n, ...rest }: Tool) {
  return rest;
}

export function directName(connector: string, tool: string) {
  const clean = tool.replace(/[^a-zA-Z0-9_-]/g, "_");
  const full = `${connector}__${clean}`;
  if (clean === tool && full.length <= 64) return full;
  return `${full.slice(0, 55)}_${sha256(`${connector}\0${tool}`).slice(0, 8)}`;
}

async function directTools(g: Gateway, caller: Caller) {
  const rows = await Promise.all(g.reachable(caller).map(async (c) => ({ c, r: await g.visible(caller, c) })));
  const map = new Map<string, { c: Connector; v: Visible }>();
  for (const { c, r } of rows) for (const v of r.tools) map.set(directName(c.id, v.tool.name), { c, v });
  return map;
}

async function dispatch(g: Gateway, caller: Caller, method: string, params: Json): Promise<Json> {
  const direct = caller.subject.profile?.mode === "direct";
  switch (method) {
    case "initialize":
      return {
        protocolVersion: VERSIONS.includes(params.protocolVersion as string) ? params.protocolVersion : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "nikothine-gateway", title: "nikothine gateway", version: VERSION },
        instructions: direct
          ? "Tools from the user's connected services, named connector__tool."
          : "Access to the user's connected services. Use search_tools to find a tool, get_tool for its schema, then call_tool.",
      };
    case "ping":
      return {};
    case "tools/list": {
      if (!direct) return { tools: META_TOOLS };
      const all = [...(await directTools(g, caller))];
      const from = typeof params.cursor === "string" ? Number(params.cursor) : 0;
      if (!Number.isInteger(from) || from < 0) throw new RpcError(-32602, "Invalid cursor.");
      return {
        tools: all.slice(from, from + PAGE).map(([name, { c, v }]) => ({
          ...v.tool,
          name,
          description: `[${c.name}]${v.approve ? " (needs approval)" : ""} ${v.tool.description ?? ""}`.trim() + limitNote(v),
        })),
        ...(from + PAGE < all.length ? { nextCursor: String(from + PAGE) } : {}),
      };
    }
    case "tools/call": {
      const name = arg(params, "name");
      const args = argsOf(params.arguments);
      if (!direct) return meta(g, caller, name, args);
      const hit = (await directTools(g, caller)).get(name);
      if (!hit) {
        const i = name.indexOf("__");
        await g.deny(caller, i > 0 ? name.slice(0, i) : "", i > 0 ? name.slice(i + 2) : "");
        throw new RpcError(-32602, UNKNOWN_TOOL);
      }
      const result = await g.invoke(caller, hit.c.id, hit.v.tool.name, args);
      if (!result) throw new RpcError(-32602, UNKNOWN_TOOL);
      return result;
    }
    default:
      // Includes server/discover, so 2026-era clients fall back to initialize.
      throw new RpcError(-32601, "Method not found.");
  }
}

const reply = (body: Json, status = 200) => Response.json(body, { status });
const rpcError = (id: unknown, code: number, message: string, status = 200) => reply({ jsonrpc: "2.0", id, error: { code, message } }, status);

export async function handleMcp(g: Gateway, caller: Caller, raw: string): Promise<Response> {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, "Parse error.", 400);
  }
  if (!isObj(msg) || msg.jsonrpc !== "2.0") return rpcError(null, -32600, "Expected one JSON-RPC 2.0 message.", 400);
  if (msg.id === undefined) return new Response(null, { status: 202 });
  if (typeof msg.id !== "string" && typeof msg.id !== "number") return rpcError(null, -32600, "Invalid id.", 400);
  if (typeof msg.method !== "string") {
    if ("result" in msg || "error" in msg) return new Response(null, { status: 202 });
    return rpcError(msg.id, -32600, "Missing method.");
  }
  try {
    if (invalidParams(msg.params)) throw new RpcError(-32602, "Invalid params.");
    const result = await dispatch(g, caller, msg.method, (msg.params as Json | undefined) ?? {});
    return reply({ jsonrpc: "2.0", id: msg.id, result });
  } catch (e) {
    if (e instanceof RpcError) return rpcError(msg.id, e.code, e.message);
    if (e instanceof HttpError && e.status === 401) throw e;
    if (e instanceof HttpError) return rpcError(msg.id, -32603, e.message);
    console.error("gateway: mcp request failed");
    return rpcError(msg.id, -32603, "Internal error.");
  }
}

const invalidParams = (p: unknown) => p !== undefined && p !== null && !isObj(p);
