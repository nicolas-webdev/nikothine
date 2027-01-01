import { builtin } from "./builtin";
import { RestUpstream, rulesFor } from "./builtin/rest";
import { guardsFor, type RuleFor } from "./policy";
import { managedFallback } from "./catalog";
import { ConnectFailure, NeedsAuthError, type ConnectAuth, type ConnectProvider } from "./connect";
import { sha256, type Keys } from "./crypto";
import { MAX, type ArgLimits, type Connector, type Status, type Tool, type ToolCache } from "./model";
import type { Transport } from "./net";
import { Doc, type Savings, type Store } from "./store";
import { LIMITS, Upstream, UpstreamError, type Limits, type Session } from "./upstream";
import { clip, isObj, type Json } from "./util";

export const TOOLS_TTL = 6 * 3600_000;
const RETRY_AFTER = 5 * 60_000;
const MEMO_TTL = 30_000;

export class ConnectorError extends Error {
  /** `forAgents` replaces a message meant only for the owner. */
  constructor(readonly status: "needs_auth" | "error", message: string, readonly forAgents = message) {
    super(message);
  }
}

const NO_TOKEN = "Vercel Connect could not provide a token. Check the connector ID and that it is attached to this project.";

/** Identity of a connector under its current credentials. */
export const genKey = (c: Connector) => (c.gen ? `${c.uid}.${c.gen}` : c.uid);
const MAX_SESSIONS = 500;

const empty = (): ToolCache => ({ tools: null, fetchedAt: 0, checkedAt: 0, status: "error", error: null });

export function sanitizeTool(t: Json): Tool | null {
  if (typeof t.name !== "string" || !t.name || t.name.length > 128 || /[\u0000-\u001f\u007f]/.test(t.name)) return null;
  const schema = isObj(t.inputSchema) ? { ...t.inputSchema, type: "object" } : { type: "object" };
  if (JSON.stringify(schema).length > 64_000) return null;
  const tool: Tool = { name: t.name, inputSchema: schema };
  if (typeof t.title === "string") tool.title = clip(t.title, 200);
  if (typeof t.description === "string") tool.description = clip(t.description, 8000);
  if (isObj(t.annotations)) {
    const a: NonNullable<Tool["annotations"]> = {};
    if (typeof t.annotations.title === "string") a.title = clip(t.annotations.title, 200);
    for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const)
      if (typeof t.annotations[k] === "boolean") a[k] = t.annotations[k];
    tool.annotations = a;
  }
  return tool;
}

/** Keep only well-formed content blocks so one odd upstream can't break the client. */
export function sanitizeResult(r: Json): Json {
  const content: Json[] = [];
  const s = (v: unknown) => typeof v === "string";
  for (const b of Array.isArray(r.content) ? r.content : []) {
    if (!isObj(b)) continue;
    if (b.type === "text" && s(b.text)) content.push({ type: "text", text: b.text });
    else if ((b.type === "image" || b.type === "audio") && s(b.data) && s(b.mimeType)) content.push({ type: b.type, data: b.data, mimeType: b.mimeType });
    else if (b.type === "resource_link" && s(b.uri) && s(b.name))
      content.push({ type: "resource_link", uri: b.uri, name: b.name, ...(s(b.description) ? { description: b.description } : {}) });
    else if (b.type === "resource" && isObj(b.resource) && s(b.resource.uri) && (s(b.resource.text) || s(b.resource.blob))) {
      const { uri, text, blob, mimeType } = b.resource;
      content.push({ type: "resource", resource: { uri, ...(s(text) ? { text } : { blob }), ...(s(mimeType) ? { mimeType } : {}) } });
    } else content.push({ type: "text", text: JSON.stringify(b) });
  }
  const out: Json = { content };
  if (isObj(r.structuredContent)) {
    out.structuredContent = r.structuredContent;
    if (!content.length) content.push({ type: "text", text: JSON.stringify(r.structuredContent) });
  }
  if (r.isError === true) out.isError = true;
  return out;
}

function redact<T>(value: T, secret: string | null): T {
  if (!secret || secret.length < 6) return value;
  const text = JSON.stringify(value);
  const needle = JSON.stringify(secret).slice(1, -1);
  return text.includes(needle) ? (JSON.parse(text.split(needle).join("[redacted]")) as T) : value;
}

export interface ConnectorDeps {
  store: Store;
  keys: Keys;
  transport: Transport;
  connect: ConnectProvider;
  now: () => number;
  limits?: Limits;
  savings?: Savings;
  grants?: { token(c: Connector, rejected?: string): Promise<string>; secrets(c: Connector): string[] };
}

export class Connectors {
  private memo = new Map<string, { at: number; cache: ToolCache }>();
  private inflight = new Map<string, Promise<ToolCache>>();
  private sessions = new Map<string, { cred: string; session: Session }>();
  private tokens = new Map<string, Promise<string>>();
  private gens = new Map<string, string>();
  /** Generations whose configured scopes Vercel refused. */
  private narrowed = new Set<string>();

  constructor(private d: ConnectorDeps) {}

  private doc(c: Connector) {
    return new Doc<ToolCache>(this.d.store, `tools/${genKey(c)}.json`, empty, MAX.toolCacheBytes + 10_000);
  }

  static status(c: Connector, cache: ToolCache): Status {
    if (c.disabled) return "disabled";
    // Never checked, e.g. while a sign-in is under way. Only the reported status changes,
    // so tools() still refreshes on agent traffic.
    if (!cache.checkedAt && c.auth.kind === "vercel-connect" && c.auth.subject === "user") return "needs_auth";
    if (c.auth.kind === "oauth" && !c.auth.grant) return "needs_auth";
    return cache.status;
  }

  async cached(c: Connector): Promise<ToolCache> {
    const m = this.memo.get(genKey(c));
    // Credential changes start a new generation, so only a healthy list is kept longer.
    const ttl = m?.cache.status === "connected" && this.d.savings ? this.d.savings.toolsMs : MEMO_TTL;
    if (m && this.d.now() - m.at < ttl) return m.cache;
    if (c.auth.kind === "oauth" && !c.auth.grant) return { ...empty(), status: "needs_auth", error: "Sign in to authorize this connector." };
    const cache = await this.doc(c).read();
    // Built-in tools ship with the gateway, so a deploy shows up without waiting for the cache.
    const svc = builtin(c.builtin);
    if (cache.fallback) this.narrowed.add(genKey(c));
    if (svc && cache.tools) cache.tools = this.rest(c, svc, null).describe();
    this.memo.set(genKey(c), { at: this.d.now(), cache });
    return cache;
  }

  private async save(c: Connector, fn: (t: ToolCache) => void) {
    const cache = await this.doc(c).update((t) => {
      fn(t);
      return t;
    });
    this.memo.set(genKey(c), { at: this.d.now(), cache });
    return cache;
  }

  private forget(c: Connector) {
    for (const k of this.sessions.keys()) if (k.startsWith(`${genKey(c)}|`)) this.sessions.delete(k);
  }

  async drop(c: Connector) {
    this.memo.delete(genKey(c));
    this.narrowed.delete(genKey(c));
    this.forget(c);
    await this.d.store.delete(`tools/${genKey(c)}.json`);
  }

  /** Tool list for agent traffic: served from cache whenever possible. */
  async tools(c: Connector): Promise<ToolCache> {
    const cache = await this.cached(c);
    const now = this.d.now();
    if (cache.status === "connected" && cache.tools && now - cache.fetchedAt < (this.d.savings?.toolsTtl ?? TOOLS_TTL)) return cache;
    // Waiting for the owner, or recently failed: don't spend token requests.
    if (cache.status === "needs_auth") return cache;
    // The old generic failure may be one the scope fallback now fixes.
    const legacy = cache.error === NO_TOKEN && c.auth.kind === "vercel-connect" && managedFallback(c.builtin, c.auth.scopes);
    if (cache.status === "error" && cache.checkedAt && now - cache.checkedAt < RETRY_AFTER && !legacy) return cache;
    return this.refresh(c, false);
  }

  refresh(c: Connector, manual = true): Promise<ToolCache> {
    if (c.auth.kind === "oauth" && !c.auth.grant) return this.cached(c);
    const running = this.inflight.get(genKey(c));
    if (running) return running;
    const p = (async () => {
      try {
        if (manual && this.d.savings) this.memo.delete(genKey(c));
        const force = manual && (await this.cached(c)).status !== "connected";
        if (manual) this.narrowed.delete(genKey(c));
        const { value } = await this.withUpstream(c, (u) => u.listTools(), "owner", force);
        const seen = new Set<string>();
        const tools: Tool[] = [];
        let bytes = 0;
        for (const raw of value) {
          const t = sanitizeTool(raw);
          if (!t || seen.has(t.name)) continue;
          bytes += Buffer.byteLength(JSON.stringify(t)) + 1;
          if (bytes > MAX.toolCacheBytes) break;
          seen.add(t.name);
          tools.push(t);
        }
        const now = this.d.now();
        return await this.save(c, (t) => {
          Object.assign(t, { tools, fetchedAt: now, checkedAt: now, status: "connected", error: null });
          this.mark(c, t);
        });
      } catch (e) {
        if (!(e instanceof ConnectorError || e instanceof CallError || e instanceof UpstreamError)) throw e;
        const status = e instanceof ConnectorError ? e.status : "error";
        return await this.save(c, (t) => {
          Object.assign(t, { checkedAt: this.d.now(), status, error: e.message });
          this.mark(c, t);
          const svc = builtin(c.builtin);
          if (svc && t.tools) t.tools = this.rest(c, svc, null).describe();
        });
      }
    })().finally(() => this.inflight.delete(genKey(c)));
    this.inflight.set(genKey(c), p);
    return p;
  }

  async credential(c: Connector, force = false): Promise<string | null> {
    const auth = c.auth;
    if (auth.kind === "none") return null;
    if (auth.kind === "bearer") {
      try {
        return this.d.keys.decrypt(auth.sealed, `bearer:${c.uid}`);
      } catch {
        throw new ConnectorError("needs_auth", "The stored API key can't be decrypted. Enter it again.");
      }
    }
    if (auth.kind === "oauth") return this.d.grants!.token(c);
    const get = (a: ConnectAuth) => {
      const key = JSON.stringify(a) + (force ? "!" : "");
      let p = this.tokens.get(key);
      if (!p) {
        p = this.d.connect.token(a, force).finally(() => this.tokens.delete(key));
        this.tokens.set(key, p);
      }
      return p;
    };
    try {
      return await this.withFallback(c, auth, get);
    } catch (e) {
      if (e instanceof NeedsAuthError)
        throw new ConnectorError("needs_auth", auth.subject === "app" ? "Vercel Connect has no token for this app. Check the connector's installation." : "Sign in to authorize this connector.");
      if (e instanceof ConnectFailure && e.detail) throw new ConnectorError("error", `Vercel Connect: ${e.detail}`, NO_TOKEN);
      throw new ConnectorError("error", NO_TOKEN);
    }
  }

  /** Managed Google connectors accept only their read-only scope. */
  private async withFallback<T>(c: Connector, auth: ConnectAuth, fn: (a: ConnectAuth) => Promise<T>): Promise<T> {
    const only = managedFallback(c.builtin, auth.scopes);
    if (!only) return fn(auth);
    if (!this.narrowed.has(genKey(c))) {
      try {
        return await fn(auth);
      } catch (e) {
        if (!(e instanceof ConnectFailure && e.scopesRefused)) throw e;
        this.narrowed.add(genKey(c));
      }
    }
    return fn({ ...auth, scopes: only });
  }

  authorize(c: Connector, auth: ConnectAuth, callback: string) {
    this.narrowed.delete(genKey(c));
    return this.withFallback(c, auth, (a) => this.d.connect.authorize(a, callback));
  }

  private effective(c: Connector, auth: ConnectAuth): ConnectAuth {
    const only = this.narrowed.has(genKey(c)) ? managedFallback(c.builtin, auth.scopes) : null;
    return only ? { ...auth, scopes: only } : auth;
  }

  private mark(c: Connector, t: ToolCache) {
    const a = c.auth.kind === "vercel-connect" ? this.effective(c, c.auth) : null;
    if (a && a !== c.auth) t.fallback = a.scopes;
    else delete t.fallback;
  }

  private rest(c: Connector, svc: NonNullable<ReturnType<typeof builtin>>, token: string | null) {
    const a = c.auth.kind === "vercel-connect" ? this.effective(c, c.auth) : null;
    const scopes = c.auth.kind === "oauth" ? (c.auth.granted ?? c.auth.scopes) : (a?.scopes ?? []);
    return new RestUpstream(svc, token, this.d.transport, this.d.limits ?? LIMITS, a?.subject ?? "user", scopes);
  }

  private async withUpstream<T>(c: Connector, fn: (u: Upstream | RestUpstream) => Promise<T>, scope: string, force = false): Promise<{ value: T }> {
    const svc = builtin(c.builtin);
    if (c.builtin !== undefined && !svc) throw new ConnectorError("error", "This version of the gateway doesn't include that connector.");
    let url = "";
    if (!svc)
      try {
        url = this.d.keys.decrypt(c.sealedUrl, `url:${c.uid}`);
      } catch {
        throw new ConnectorError("error", "The stored URL can't be decrypted. Remove and add this connector again.");
      }
    if (c.auth.kind === "vercel-connect") {
      // Another instance may have finished a sign-in to a different account.
      const seen = this.gens.get(c.uid);
      if (seen !== undefined && seen !== genKey(c)) {
        this.d.connect.forget(c.auth);
        const only = managedFallback(c.builtin, c.auth.scopes);
        if (only) this.d.connect.forget({ ...c.auth, scopes: only });
      }
      this.gens.set(c.uid, genKey(c));
    }
    let token = await this.credential(c, force);
    // Upstream sessions are never shared between callers.
    const slot = `${genKey(c)}|${scope}`;
    for (let attempt = 0; ; attempt++) {
      const cred = sha256(token ?? "");
      const prev = this.sessions.get(slot);
      const up = svc ? this.rest(c, svc, token) : new Upstream(url, token, this.d.transport, this.d.limits ?? LIMITS, prev?.cred === cred ? prev.session : null);
      try {
        const value = await fn(up);
        if (up.session) {
          this.sessions.delete(slot);
          if (this.sessions.size >= MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value!);
          this.sessions.set(slot, { cred, session: up.session });
        }
        let out = redact(value, token);
        if (c.auth.kind === "oauth") for (const s of this.d.grants!.secrets(c)) out = redact(out, s);
        return { value: out };
      } catch (e) {
        if (up.session) this.sessions.set(slot, { cred, session: up.session });
        else this.sessions.delete(slot);
        if (!(e instanceof UpstreamError)) throw e;
        if (e.kind === "auth") {
          if (c.auth.kind === "oauth" && attempt === 0 && token) {
            const fresh = await this.d.grants!.token(c, token);
            if (fresh !== token) {
              token = fresh;
              continue;
            }
            throw new ConnectorError("needs_auth", "The service rejected this sign-in. Sign in again.");
          }
          if (c.auth.kind === "vercel-connect" && attempt === 0 && !force) {
            // A 401 was not executed, so one retry with a fresh token is safe.
            this.d.connect.forget(this.effective(c, c.auth));
            const fresh = await this.credential(c);
            if (fresh !== token) {
              token = fresh;
              continue;
            }
          }
          throw new ConnectorError("needs_auth", e.message);
        }
        if (e.kind === "rpc") throw e;
        if (e.kind === "timeout" || e.kind === "too_large") throw new CallError(e.message);
        throw new ConnectorError("error", e.message);
      }
    }
  }

  /** Fetches credentials ahead of a call, so an approval isn't spent on a missing sign-in. */
  async prepare(c: Connector) {
    try {
      await this.credential(c);
    } catch (e) {
      await this.note(c, e);
      throw e;
    }
  }

  private async note(c: Connector, e: unknown) {
    if (e instanceof ConnectorError && e.status === "needs_auth")
      await this.save(c, (t) => Object.assign(t, { checkedAt: this.d.now(), status: "needs_auth", error: e.message })).catch(() => {});
  }

  static rules(c: Connector, tool: string): RuleFor | undefined {
    if (c.builtin === undefined) return undefined;
    const svc = builtin(c.builtin);
    return svc ? rulesFor(svc, tool) : () => ({ never: true });
  }

  async call(c: Connector, tool: string, args: Json, caller: string, limits: ArgLimits = {}): Promise<Json> {
    try {
      const rules = Connectors.rules(c, tool);
      const { value } = await this.withUpstream(c, (u) => (u instanceof RestUpstream && rules ? u.callTool(tool, args, guardsFor(limits, rules)) : u.callTool(tool, args)), `agent:${caller}`);
      return sanitizeResult(value);
    } catch (e) {
      await this.note(c, e);
      throw e;
    }
  }
}

/** A failure of one call that says nothing lasting about the connector. */
export class CallError extends Error {}
