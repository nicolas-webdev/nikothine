import { randomInt } from "node:crypto";
import { BlockedError, type Transport } from "./net";
import { VERSION, isObj, type Json } from "./util";

export type UpstreamKind = "auth" | "timeout" | "too_large" | "redirect" | "blocked" | "http" | "protocol" | "rpc" | "network";

/** Messages are written by the gateway; upstream bodies are never copied in. */
export class UpstreamError extends Error {
  constructor(
    readonly kind: UpstreamKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export interface Limits {
  timeoutMs: number;
  callTimeoutMs: number;
  maxBytes: number;
  maxPages: number;
  maxTools: number;
}
export const LIMITS: Limits = { timeoutMs: 15_000, callTimeoutMs: 50_000, maxBytes: 3_000_000, maxPages: 20, maxTools: 500 };

export interface Session {
  id: string | null;
  version: string;
}

const OFFER = "2025-11-25";

export function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((done, fail) => {
    const onAbort = () => fail(new UpstreamError("timeout", "The upstream server timed out."));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(done, fail).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export class Upstream {
  constructor(
    private url: string,
    private token: string | null,
    private transport: Transport,
    private limits: Limits = LIMITS,
    public session: Session | null = null,
  ) {}

  private headers() {
    const h: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (this.token) h.authorization = `Bearer ${this.token}`;
    if (this.session) {
      h["mcp-protocol-version"] = this.session.version;
      if (this.session.id) h["mcp-session-id"] = this.session.id;
    }
    return h;
  }

  private async post(msg: Json, signal: AbortSignal): Promise<Response> {
    const res = await this.transport(this.url, { method: "POST", headers: this.headers(), body: JSON.stringify(msg), redirect: "manual", signal });
    if (res.status >= 200 && res.status < 300) return res;
    void res.body?.cancel().catch(() => {});
    if (res.status >= 300 && res.status < 400) throw new UpstreamError("redirect", "The upstream server redirected. Use its final URL.", res.status);
    if (res.status === 401) throw new UpstreamError("auth", "The upstream server rejected the credentials.", 401);
    throw new UpstreamError("http", `The upstream server answered HTTP ${res.status}.`, res.status);
  }

  private async timed<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      return await abortable(fn(ctl.signal), ctl.signal);
    } catch (e) {
      if (e instanceof UpstreamError) throw e;
      if (e instanceof BlockedError) throw new UpstreamError("blocked", e.message);
      if (ctl.signal.aborted) throw new UpstreamError("timeout", "The upstream server timed out.");
      throw new UpstreamError("network", "Could not reach the upstream server.");
    } finally {
      clearTimeout(timer);
      ctl.abort();
    }
  }

  private async rpc(method: string, params: Json, signal: AbortSignal): Promise<{ result: Json; res: Response }> {
    // Random, because several Upstream objects may share one session concurrently.
    const id = randomInt(1, 2 ** 48 - 1);
    const res = await this.post({ jsonrpc: "2.0", id, method, params }, signal);
    const msg = await this.receive(res, id, signal);
    if (isObj(msg.error)) throw new UpstreamError("rpc", "The upstream server returned an error.", typeof msg.error.code === "number" ? msg.error.code : undefined);
    if (!isObj(msg.result)) throw new UpstreamError("protocol", "The upstream server sent an invalid response.");
    return { result: msg.result, res };
  }

  private async receive(res: Response, id: number, signal: AbortSignal): Promise<Json> {
    if (!res.body) throw new UpstreamError("protocol", "The upstream server sent an empty response.");
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const sse = type.includes("text/event-stream");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const matches = (m: unknown): m is Json => isObj(m) && m.id === id && ("result" in m || "error" in m);
    let size = 0;
    let buf = "";
    let data: string[] = [];
    const onAbort = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", onAbort, { once: true });

    const dispatch = async (): Promise<Json | null> => {
      const text = data.join("\n");
      data = [];
      if (!text.trim()) return null;
      let m: unknown;
      try {
        m = JSON.parse(text);
      } catch {
        return null;
      }
      if (matches(m)) return m;
      if (isObj(m) && typeof m.method === "string" && m.id !== undefined) {
        // Answer pings; refuse every other server-initiated request.
        const reply = m.method === "ping" ? { result: {} } : { error: { code: -32601, message: "Not supported" } };
        const r = await this.post({ jsonrpc: "2.0", id: m.id, ...reply }, signal).catch(() => null);
        void r?.body?.cancel().catch(() => {});
      }
      return null;
    };
    const line = async (l: string) => {
      if (l === "") return dispatch();
      if (l.startsWith("data:")) data.push(l.slice(l[5] === " " ? 6 : 5));
      return null;
    };

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > this.limits.maxBytes) throw new UpstreamError("too_large", "The upstream response is too large.");
        buf += decoder.decode(value, { stream: true });
        if (!sse) continue;
        for (;;) {
          const i = buf.search(/[\r\n]/);
          if (i < 0 || (buf[i] === "\r" && i === buf.length - 1)) break;
          const l = buf.slice(0, i);
          buf = buf.slice(i + (buf[i] === "\r" && buf[i + 1] === "\n" ? 2 : 1));
          const m = await line(l);
          if (m) return m;
        }
      }
      if (signal.aborted) throw new UpstreamError("timeout", "The upstream server timed out.");
      buf += decoder.decode();
      if (sse) {
        for (const l of buf.split(/\r\n|\r|\n/)) {
          const m = await line(l);
          if (m) return m;
        }
        const m = await dispatch();
        if (m) return m;
        throw new UpstreamError("protocol", "The upstream stream ended without a response.");
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(buf);
      } catch {
        throw new UpstreamError("protocol", "The upstream server did not answer with JSON.");
      }
      const m = (Array.isArray(parsed) ? parsed : [parsed]).find(matches);
      if (!m) throw new UpstreamError("protocol", "The upstream server sent an invalid response.");
      return m;
    } finally {
      signal.removeEventListener("abort", onAbort);
      void reader.cancel().catch(() => {});
    }
  }

  private async open(signal: AbortSignal) {
    this.session = null;
    const { result, res } = await this.rpc(
      "initialize",
      { protocolVersion: OFFER, capabilities: {}, clientInfo: { name: "nikothine-gateway", version: VERSION } },
      signal,
    );
    const version = result.protocolVersion;
    if (typeof version !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(version))
      throw new UpstreamError("protocol", "The server is not an MCP endpoint.");
    const id = res.headers.get("mcp-session-id");
    this.session = { id: id && /^[\x21-\x7e]{1,1024}$/.test(id) ? id : null, version };
    const r = await this.post({ jsonrpc: "2.0", method: "notifications/initialized" }, signal);
    void r.body?.cancel().catch(() => {});
  }

  private request(method: string, params: Json, ms: number): Promise<Json> {
    return this.timed(ms, async (signal) => {
      const reused = this.session !== null;
      if (!reused) await this.open(signal);
      try {
        return (await this.rpc(method, params, signal)).result;
      } catch (e) {
        // 404 on a known session means it expired and the request was not run.
        if (reused && this.session?.id && e instanceof UpstreamError && e.kind === "http" && e.status === 404) {
          await this.open(signal);
          return (await this.rpc(method, params, signal)).result;
        }
        if (e instanceof UpstreamError && e.kind !== "rpc") this.session = null;
        throw e;
      }
    });
  }

  async listTools(): Promise<Json[]> {
    const tools: Json[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    const deadline = Date.now() + this.limits.timeoutMs * 2;
    for (let page = 0; page < this.limits.maxPages; page++) {
      const left = deadline - Date.now();
      if (left <= 0) throw new UpstreamError("timeout", "The upstream server timed out.");
      const r = await this.request("tools/list", cursor ? { cursor } : {}, Math.min(left, this.limits.timeoutMs));
      if (!Array.isArray(r.tools)) throw new UpstreamError("protocol", "The upstream server sent an invalid tool list.");
      for (const t of r.tools) if (isObj(t)) tools.push(t);
      if (tools.length >= this.limits.maxTools) return tools.slice(0, this.limits.maxTools);
      cursor = typeof r.nextCursor === "string" && r.nextCursor ? r.nextCursor : undefined;
      if (!cursor || seen.has(cursor)) break;
      seen.add(cursor);
    }
    return tools;
  }

  callTool(name: string, args: Json) {
    return this.request("tools/call", { name, arguments: args }, this.limits.callTimeoutMs);
  }
}
