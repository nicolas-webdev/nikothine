import type { Tool, ToolClass } from "../model";
import { BlockedError, type Transport } from "../net";
import type { Allows, LimitRule, RuleFor } from "../policy";
import { LIMITS, UpstreamError, abortable, type Limits, type Session } from "../upstream";
import { clip, isObj, own, type Json } from "../util";

/** A failure the agent should read. */
export class ToolError extends Error {
  constructor(message: string, readonly forbidden = false) {
    super(message);
  }
}

export interface Param {
  type: "string" | "integer" | "boolean" | "array";
  description: string;
  required?: boolean;
  enum?: string[];
  min?: number;
  max?: number;
  pattern?: RegExp;
  /** Allows line breaks. */
  long?: boolean;
}

export const s = (description: string, o: Partial<Param> = {}): Param => ({ type: "string", description, max: 2000, ...o });
export const req = (description: string, o: Partial<Param> = {}): Param => s(description, { required: true, ...o });
export const id = (description: string, o: Partial<Param> = {}): Param => req(description, { max: 300, pattern: /^[A-Za-z0-9_\-.@#+=:]+$/, ...o });
export const text = (description: string, o: Partial<Param> = {}): Param => req(description, { long: true, max: 100_000, ...o });
export const int = (description: string, min: number, max: number, o: Partial<Param> = {}): Param => ({ type: "integer", description, min, max, ...o });
export const flag = (description: string): Param => ({ type: "boolean", description });
export const list = (description: string, o: Partial<Param> = {}): Param => ({ type: "array", description, max: 50, ...o });

export type Args = Record<string, any>;

export interface Def {
  name: string;
  description: string;
  kind: ToolClass;
  params: Record<string, Param>;
  /** Any one of these scopes is enough. */
  scopes?: string[];
  /** Limits this tool applies in its own way. Other declared arguments are checked as given. */
  limits?: Record<string, LimitRule>;
  run(api: Api, a: Args): Promise<unknown>;
}

export const NEVER: LimitRule = { never: true };
export const never = (...names: string[]): Record<string, LimitRule> => Object.fromEntries(names.map((n) => [n, NEVER]));
export const group = (...names: string[]): Record<string, LimitRule> => Object.fromEntries(names.map((n) => [n, { group: names }]));
export const GUARD: LimitRule = { guard: true, optional: true };
export const GUARD_GIVEN: LimitRule = { guard: true };

export function rulesFor(svc: Service, tool: string): RuleFor {
  const d = svc.tools.find((t) => t.name === tool);
  return (name) => (d ? own(d.limits, name) : NEVER);
}

export interface Service {
  name: string;
  /** Every request goes to this origin. */
  base: string;
  headers?: Record<string, string>;
  /** Cheap request proving the credentials work. */
  probe(api: Api): Promise<unknown>;
  /** Throws for errors reported inside a 200 response. */
  check?(body: any): void;
  tools: Def[];
}

export interface Call {
  method?: string;
  query?: Record<string, unknown>;
  json?: unknown;
  form?: Record<string, unknown>;
  body?: string;
  headers?: Record<string, string>;
  raw?: boolean;
}

export interface Api {
  subject: "user" | "app";
  /** Throws unless every value passes the limit on `name`, if one is active. */
  guard(name: string, values: unknown[]): void;
  guarded(name: string): boolean;
  allows(name: string, value: unknown): boolean;
  (path: string, call?: Call): Promise<any>;
}

export const enc = (v: string) => {
  if (v === "." || v === "..") throw new ToolError("Invalid identifier.");
  return encodeURIComponent(v);
};
export const MAX_TEXT = 50_000;
export const cut = (v: unknown, max = MAX_TEXT) => (typeof v === "string" ? clip(v, max) : v);
export const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
export function pick(o: any, ...keys: string[]): Json {
  const out: Json = {};
  for (const k of keys) if (o?.[k] !== undefined && o[k] !== null && o[k] !== "") out[k] = o[k];
  return out;
}

function schemaOf(p: Param): Json {
  const out: Json = { type: p.type, description: p.description };
  if (p.enum) out.enum = p.enum;
  if (p.type === "integer") Object.assign(out, { minimum: p.min, maximum: p.max });
  if (p.type === "array") Object.assign(out, { items: { type: "string" }, maxItems: p.max });
  return out;
}

export function describe(d: Def): Tool {
  const entries = Object.entries(d.params);
  return {
    name: d.name,
    description: d.description,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries(entries.map(([k, p]) => [k, schemaOf(p)])),
      required: entries.filter(([, p]) => p.required).map(([k]) => k),
      additionalProperties: false,
    },
    annotations: d.kind === "read"
      ? { readOnlyHint: true, destructiveHint: false, openWorldHint: true }
      : { readOnlyHint: false, destructiveHint: d.kind === "destructive", openWorldHint: true },
  };
}

function valid(p: Param, v: unknown): boolean {
  const str = (x: unknown, max: number) =>
    typeof x === "string" && x.length <= max && (p.long || !/[\u0000-\u001f\u007f]/.test(x)) && (!p.pattern || p.pattern.test(x));
  switch (p.type) {
    case "string": return str(v, p.max ?? 2000) && (!p.required || v !== "") && (!p.enum || p.enum.includes(v as string));
    case "integer": return Number.isInteger(v) && (v as number) >= p.min! && (v as number) <= p.max!;
    case "boolean": return typeof v === "boolean";
    case "array": return Array.isArray(v) && v.length <= p.max! && (!p.required || v.length > 0) && v.every((x) => str(x, 500) && x !== "");
  }
}

function validate(d: Def, args: Json): Args {
  const out: Args = {};
  for (const [k, v] of Object.entries(args)) {
    const p = own(d.params, k);
    if (!p) throw new ToolError(`Unknown argument "${clip(k, 60)}". Accepted: ${Object.keys(d.params).join(", ") || "none"}.`);
    if (v === null || v === undefined) continue;
    if (!valid(p, v)) throw new ToolError(`Invalid value for "${k}". ${p.description}`);
    out[k] = v;
  }
  for (const [k, p] of Object.entries(d.params)) if (p.required && out[k] === undefined) throw new ToolError(`"${k}" is required.`);
  return out;
}

function form(o: Record<string, unknown>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, String(x));
  }
  return q.toString();
}

async function readBody(res: Response, max: number) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      void reader.cancel().catch(() => {});
      throw new UpstreamError("too_large", "The upstream response is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function detail(body: string) {
  try {
    const j = JSON.parse(body);
    const m = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message);
    const more = arr(j.errors).map((e) => (typeof e === "string" ? e : e?.message)).filter(Boolean).join("; ");
    return typeof m === "string" ? clip(`${m}${more ? ` (${more})` : ""}`, 400) : "";
  } catch {
    return "";
  }
}

const result = (t: string, isError = false): Json => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });

/** Same surface as the MCP Upstream, so credentials, retries and redaction are shared. */
export class RestUpstream {
  session: Session | null = null;
  private tools: Def[];

  constructor(
    private svc: Service,
    private token: string | null,
    private transport: Transport,
    private limits: Limits = LIMITS,
    private subject: "user" | "app" = "user",
    scopes: string[] = [],
  ) {
    const all = !scopes.length || scopes.includes("*");
    this.tools = svc.tools.filter((d) => all || !d.scopes || d.scopes.some((x) => scopes.includes(x)));
  }

  private async timed<T>(ms: number, fn: (api: Api) => Promise<T>, guards: Record<string, Allows> = {}): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    let wrote = false;
    const origin = new URL(this.svc.base).origin;
    const api = (async (path: string, c: Call = {}) => {
      const q = c.query ? form(c.query) : "";
      const url = new URL(this.svc.base + path + (q ? `?${q}` : ""));
      if (url.origin !== origin) throw new ToolError("Invalid request path.");
      const headers: Record<string, string> = { accept: "application/json", ...this.svc.headers, ...c.headers, authorization: `Bearer ${this.token ?? ""}` };
      let body = c.body;
      if (c.json !== undefined) {
        body = JSON.stringify(c.json);
        headers["content-type"] = "application/json; charset=utf-8";
      } else if (c.form) {
        body = form(c.form);
        headers["content-type"] = "application/x-www-form-urlencoded";
      }
      const method = c.method ?? (body === undefined ? "GET" : "POST");
      const res = await this.transport(url.href, { method, headers, body, redirect: "manual", signal: ctl.signal });
      if (res.status === 401) {
        void res.body?.cancel().catch(() => {});
        // Retrying with a fresh token is only safe while nothing has changed.
        if (wrote) throw new ToolError(`${this.svc.name} rejected the credentials partway through. Part of the call may have run.`);
        throw new UpstreamError("auth", `${this.svc.name} rejected the credentials.`, 401);
      }
      if (res.status >= 300 && res.status < 400) {
        void res.body?.cancel().catch(() => {});
        throw new ToolError(`${this.svc.name} answered with a redirect, which isn't followed. The resource may have moved.`);
      }
      const raw = await readBody(res, this.limits.maxBytes);
      if (!res.ok) {
        const d = detail(raw);
        const hint = res.status === 403 ? " The connector may lack the needed scope or permission." : res.status === 429 ? " Rate limited; try again later." : "";
        throw new ToolError(`${this.svc.name} answered HTTP ${res.status}${d ? `: ${d.replace(/\.$/, "")}` : ""}.${hint}`, res.status === 403);
      }
      if (method !== "GET" && !c.form) wrote = true;
      if (c.raw) return raw;
      if (!raw.trim()) return {};
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new UpstreamError("protocol", `${this.svc.name} did not answer with JSON.`);
      }
      try {
        this.svc.check?.(parsed);
      } catch (e) {
        if (wrote && e instanceof UpstreamError) throw new ToolError(`${this.svc.name} rejected the credentials partway through.`);
        throw e;
      }
      return parsed;
    }) as Api;
    api.subject = this.subject;
    api.guarded = (name) => own(guards, name) !== undefined;
    api.allows = (name, value) => own(guards, name)?.(value) ?? true;
    api.guard = (name, values) => {
      const ok = own(guards, name);
      if (ok && (!values.length || !values.every(ok))) throw new ToolError(`Blocked by the gateway: this reaches beyond the limit on "${name}" for this agent.`);
    };
    try {
      return await abortable(fn(api), ctl.signal);
    } catch (e) {
      if (e instanceof UpstreamError || e instanceof ToolError) throw e;
      if (e instanceof BlockedError) throw new UpstreamError("blocked", e.message);
      if (ctl.signal.aborted) throw new UpstreamError("timeout", "The upstream server timed out.");
      throw new UpstreamError("network", `Could not reach ${this.svc.name}.`);
    } finally {
      clearTimeout(timer);
      ctl.abort();
    }
  }

  describe(): Tool[] {
    return this.tools.map(describe);
  }

  async listTools(): Promise<Json[]> {
    try {
      await this.timed(this.limits.timeoutMs, (api) => this.svc.probe(api));
    } catch (e) {
      if (!(e instanceof ToolError)) throw e;
      // A refusal still proves the credentials are valid; single tools report what is missing.
      if (!e.forbidden) throw new UpstreamError("http", clip(e.message, 300));
    }
    return this.describe() as unknown as Json[];
  }

  async callTool(name: string, args: Json, guards: Record<string, Allows> = {}): Promise<Json> {
    const d = this.tools.find((t) => t.name === name);
    if (!d) return result("This tool isn't available with the connector's current scopes.", true);
    try {
      const a = validate(d, args);
      const out = await this.timed(this.limits.callTimeoutMs, (api) => d.run(api, a), guards);
      return result(typeof out === "string" ? out : JSON.stringify(isObj(out) ? out : { result: out }, null, 2));
    } catch (e) {
      if (e instanceof ToolError) return result(e.message, true);
      throw e;
    }
  }
}
