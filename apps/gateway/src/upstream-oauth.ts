// OAuth 2.1 client for upstream MCP servers: discovery, registration and token requests.
import { createHash, randomBytes } from "node:crypto";
import { connectDetail } from "./connect";
import type { ClientAuth } from "./model";
import { BlockedError, checkUrl, type Transport } from "./net";
import { abortable } from "./upstream";
import { VERSION, isObj, type Json } from "./util";

/** `code` tells the dashboard what to offer next. Messages are safe to show the owner. */
export class UpstreamOAuthError extends Error {
  constructor(readonly code: "no_oauth" | "needs_client" | "refused" | "unavailable" | "invalid", message: string, readonly oauth?: string) {
    super(message);
  }
}

export interface Discovered {
  issuer: string;
  authorize: string;
  token: string;
  register: string | null;
  revoke: string | null;
  methods: string[] | null;
  grants: string[] | null;
  issRequired: boolean;
  resource: string | null;
  scopes: string[];
}

export interface ClientCreds {
  id: string;
  secret: string | null;
  method: ClientAuth;
}

export interface Tokens {
  access: string;
  refresh: string | null;
  expiresIn: number | null;
  scope: string | null;
}

const MAX_BODY = 256_000;
const TIMEOUT = 10_000;

interface Reply { status: number; headers: Headers; json: Json | null }

async function send(t: Transport, url: string, init: RequestInit, ms = TIMEOUT): Promise<Reply> {
  const signal = AbortSignal.timeout(ms);
  try {
    checkUrl(url);
  } catch (e) {
    throw new UpstreamOAuthError("invalid", `The server pointed to an address that isn't allowed. ${(e as Error).message}`);
  }
  try {
    return await abortable((async () => {
      const res = await t(url, { ...init, redirect: "manual", signal });
      let text = "";
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if ((n += value.byteLength) > MAX_BODY) {
            void reader.cancel().catch(() => {});
            return { status: res.status, headers: res.headers, json: null };
          }
          chunks.push(value);
        }
        text = Buffer.concat(chunks).toString("utf8");
      }
      let json: Json | null = null;
      try {
        const v = JSON.parse(text);
        if (isObj(v)) json = v;
      } catch {
        // Older token endpoints answer form-encoded.
        if ((res.headers.get("content-type") ?? "").includes("x-www-form-urlencoded")) json = Object.fromEntries(new URLSearchParams(text));
      }
      return { status: res.status, headers: res.headers, json };
    })(), signal);
  } catch (e) {
    if (e instanceof BlockedError) throw new UpstreamOAuthError("invalid", e.message);
    throw new UpstreamOAuthError("unavailable", `Could not reach ${new URL(url).host}.`);
  }
}

/** Metadata only: follows a couple of redirects on the same origin, each checked again. */
async function metadata(t: Transport, url: string): Promise<Json | null> {
  for (let hop = 0; hop < 3; hop++) {
    const r = await send(t, url, { method: "GET", headers: { accept: "application/json" } }, 8_000);
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      if (!loc || !URL.canParse(loc, url) || new URL(loc, url).origin !== new URL(url).origin) return null;
      url = new URL(loc, url).href;
      continue;
    }
    return r.status === 200 ? r.json : null;
  }
  return null;
}

export function parseChallenge(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  const at = header.search(/\bbearer\b/i);
  if (at < 0) return out;
  for (const m of header.slice(at, at + 8000).matchAll(/([A-Za-z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const k = m[1]!.toLowerCase();
    if (!Object.hasOwn(out, k)) Object.defineProperty(out, k, { value: (m[2] ?? m[3] ?? "").replace(/\\(.)/g, "$1"), enumerable: true });
  }
  return out;
}

/** Asks the server without credentials. */
export async function probe(t: Transport, url: string): Promise<{ status: number; challenge: Record<string, string>; bearer: boolean }> {
  const signal = AbortSignal.timeout(TIMEOUT);
  try {
    const res = await abortable(t(url, {
      method: "POST", redirect: "manual", signal,
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "nikothine-gateway", version: VERSION } } }),
    }), signal);
    void res.body?.cancel().catch(() => {});
    const h = res.headers.get("www-authenticate");
    return { status: res.status, challenge: parseChallenge(h), bearer: !!h && /\bbearer\b/i.test(h) };
  } catch (e) {
    if (e instanceof BlockedError) throw new UpstreamOAuthError("invalid", e.message);
    throw new UpstreamOAuthError("unavailable", `Could not reach ${new URL(url).host}.`);
  }
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null);
const trim = (p: string) => p.replace(/\/+$/, "");
const SCOPE = /^[\x21\x23-\x5b\x5d-\x7e]{1,300}$/;
export const cleanScopes = (l: string[]) => [...new Set(l.filter((s) => SCOPE.test(s)))].slice(0, 200);

/** Issuers compare exactly, except that a bare origin may carry a trailing slash. */
export function sameIssuer(a: string, b: string) {
  if (a === b) return true;
  if (!URL.canParse(a) || !URL.canParse(b)) return false;
  const x = new URL(a), y = new URL(b);
  return x.pathname === "/" && y.pathname === "/" && !x.search && !y.search && x.origin === y.origin && (a === `${b}/` || b === `${a}/`);
}

function endpoint(v: unknown, what: string): string {
  if (typeof v !== "string" || v.length > 2000) throw new UpstreamOAuthError("invalid", `The authorization server names no valid ${what}.`);
  try {
    return checkUrl(v).href;
  } catch (e) {
    throw new UpstreamOAuthError("invalid", `The authorization server's ${what} isn't allowed. ${(e as Error).message}`);
  }
}

/** The advertised resource must be this server: same origin, and the same path or one above it. */
function resourceFits(resource: unknown, server: URL): resource is string {
  if (typeof resource !== "string" || resource.includes("#") || !URL.canParse(resource)) return false;
  const r = new URL(resource);
  if (r.origin !== server.origin || r.username || r.password) return false;
  const a = trim(r.pathname), b = trim(server.pathname);
  return a === b || a === "" || b.startsWith(`${a}/`);
}

export function resourceCandidates(server: URL, hinted?: string) {
  const base = `${server.origin}/.well-known/oauth-protected-resource`;
  const path = trim(server.pathname);
  return [...new Set([hinted, path ? base + path : null, base].filter((x): x is string => !!x))];
}

export function serverCandidates(issuer: URL) {
  const path = trim(issuer.pathname);
  const o = issuer.origin;
  return path
    ? [`${o}/.well-known/oauth-authorization-server${path}`, `${o}/.well-known/openid-configuration${path}`, `${o}${path}/.well-known/openid-configuration`]
    : [`${o}/.well-known/oauth-authorization-server`, `${o}/.well-known/openid-configuration`];
}

async function first<T>(urls: string[], t: Transport, accept: (j: Json) => T | null): Promise<T | null> {
  let down: unknown = null;
  for (const u of urls) {
    try {
      const j = await metadata(t, u);
      const v = j && accept(j);
      if (v) return v;
    } catch (e) {
      if (e instanceof UpstreamOAuthError && e.code === "unavailable") down = e;
      else throw e;
    }
  }
  if (down) throw down;
  return null;
}

export async function discover(t: Transport, url: string, seen?: Awaited<ReturnType<typeof probe>>): Promise<Discovered> {
  const server = checkUrl(url);
  const p = seen ?? (await probe(t, server.href));
  let hinted = p.challenge.resource_metadata;
  if (hinted) hinted = endpoint(URL.canParse(hinted, server) ? new URL(hinted, server).href : hinted, "metadata address");

  const prm = await first(resourceCandidates(server, hinted), t, (j) => {
    if (!strings(j.authorization_servers)?.length) return null;
    if (!resourceFits(j.resource, server)) throw new UpstreamOAuthError("invalid", "The server's sign-in metadata describes a different server.");
    return j;
  });

  // Servers from before RFC 9728 was required are their own authorization server.
  const issuerRaw = prm ? strings(prm.authorization_servers)![0]! : server.origin;
  const issuerUrl = new URL(endpoint(issuerRaw, "issuer"));
  if (issuerUrl.search) throw new UpstreamOAuthError("invalid", "The authorization server's issuer isn't valid.");
  const as = await first(serverCandidates(issuerUrl), t, (j) => {
    if (typeof j.authorization_endpoint !== "string" || typeof j.token_endpoint !== "string") return null;
    if (typeof j.issuer !== "string" || !sameIssuer(j.issuer, issuerRaw)) throw new UpstreamOAuthError("invalid", "The authorization server's metadata names a different issuer.");
    return j;
  });
  if (!as) throw new UpstreamOAuthError("no_oauth", "This server doesn't offer OAuth sign-in.");

  const pkce = strings(as.code_challenge_methods_supported);
  if (pkce && !pkce.includes("S256")) throw new UpstreamOAuthError("invalid", "The authorization server doesn't support PKCE with S256.");
  const types = strings(as.response_types_supported);
  if (types && !types.includes("code")) throw new UpstreamOAuthError("invalid", "The authorization server doesn't support the authorization code flow.");

  const scopes = cleanScopes(p.challenge.scope ? p.challenge.scope.split(/\s+/) : (strings(prm?.scopes_supported) ?? []));
  if (scopes.length && !scopes.includes("offline_access") && strings(as.scopes_supported)?.includes("offline_access")) scopes.push("offline_access");

  const optional = (v: unknown, what: string) => (v === undefined || v === null ? null : endpoint(v, what));
  return {
    issuer: as.issuer as string,
    authorize: endpoint(as.authorization_endpoint, "authorization endpoint"),
    token: endpoint(as.token_endpoint, "token endpoint"),
    register: optional(as.registration_endpoint, "registration endpoint"),
    revoke: optional(as.revocation_endpoint, "revocation endpoint"),
    methods: strings(as.token_endpoint_auth_methods_supported),
    grants: strings(as.grant_types_supported),
    issRequired: as.authorization_response_iss_parameter_supported === true,
    resource: prm ? (prm.resource as string) : server.origin + (server.pathname === "/" ? "" : server.pathname),
    scopes,
  };
}

export type Detected = { kind: "none" | "oauth" | "bearer"; manual?: boolean; issuer?: string; note?: string };

/** Works out how a custom server expects to be called. */
export async function detect(t: Transport, url: string): Promise<Detected> {
  const p = await probe(t, url);
  if (p.status >= 200 && p.status < 300) return { kind: "none" };
  if (p.status >= 300 && p.status < 400) throw new UpstreamOAuthError("invalid", "The server redirected. Use its final URL.");
  if (p.status === 404 || p.status === 405) throw new UpstreamOAuthError("invalid", `No MCP server answered at this URL (HTTP ${p.status}).`);
  if (p.status >= 500) throw new UpstreamOAuthError("unavailable", `The server answered HTTP ${p.status}.`);
  try {
    const d = await discover(t, url, p);
    return { kind: "oauth", manual: !d.register, issuer: new URL(d.issuer).host };
  } catch (e) {
    if (!(e instanceof UpstreamOAuthError)) throw e;
    if (p.status !== 401 && p.status !== 403) throw new UpstreamOAuthError("invalid", `The server answered HTTP ${p.status}.`);
    return { kind: "bearer", note: e.code === "no_oauth" ? "This server asks for an API key." : `${e.message} Use an API key instead.` };
  }
}

const isMethod = (v: unknown): v is ClientAuth => v === "none" || v === "client_secret_basic" || v === "client_secret_post";

export function manualMethod(methods: string[] | null, secret: boolean): ClientAuth {
  if (!secret) return "none";
  if (!methods) return "client_secret_post";
  if (methods.includes("client_secret_basic")) return "client_secret_basic";
  return "client_secret_post";
}

const detail = (j: Json | null) => {
  const raw = [j?.error_description, j?.error, j?.message].find((x): x is string => typeof x === "string" && !!x);
  return raw ? connectDetail(raw) : null;
};
const tokenish = (v: unknown): v is string => typeof v === "string" && /^[\x21-\x7e]{1,16000}$/.test(v);

export async function register(t: Transport, d: Discovered, redirect: string, scope: string): Promise<ClientCreds> {
  if (!d.register) throw new UpstreamOAuthError("needs_client", "This server doesn't register apps automatically. Enter a client ID from the provider.");
  const method: ClientAuth = !d.methods || d.methods.includes("none") ? "none" : manualMethod(d.methods, true);
  const grants = ["authorization_code", ...(!d.grants || d.grants.includes("refresh_token") ? ["refresh_token"] : [])];
  const body: Json = { client_name: "nikothine gateway", redirect_uris: [redirect], grant_types: grants, response_types: ["code"], token_endpoint_auth_method: method };
  let r = await send(t, d.register, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(scope ? { ...body, scope } : body) });
  // Some servers are strict about optional fields.
  if (r.status === 400 && (scope || grants.length > 1))
    r = await send(t, d.register, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ ...body, grant_types: r.json?.error === "invalid_client_metadata" && !d.grants ? ["authorization_code"] : grants }) });
  if (r.status >= 500 || r.status === 429) throw new UpstreamOAuthError("unavailable", `The authorization server couldn't register the gateway (HTTP ${r.status}). Try again later.`);
  if (r.status < 200 || r.status >= 300 || !r.json || typeof r.json.client_id !== "string" || !r.json.client_id || r.json.client_id.length > 4000) {
    const why = detail(r.json);
    throw new UpstreamOAuthError("needs_client", `The provider refused to register this gateway (HTTP ${r.status}${why ? `: ${why}` : ""}). It may accept only approved apps. Enter a client ID of your own if the provider offers one.`);
  }
  const secret = tokenish(r.json.client_secret) ? r.json.client_secret : null;
  const said = r.json.token_endpoint_auth_method;
  let chosen: ClientAuth = isMethod(said) ? said : method;
  if (!secret) chosen = "none";
  else if (chosen === "none" && said !== "none") chosen = manualMethod(d.methods, true);
  return { id: r.json.client_id, secret: chosen === "none" ? null : secret, method: chosen };
}

export function pkce() {
  const verifier = randomBytes(48).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function authorizeUrl(endpointUrl: string, q: { client: string; redirect: string; state: string; challenge: string; resource: string | null; scope: string; extra?: Record<string, string> }) {
  const u = new URL(endpointUrl);
  const set = (k: string, v: string) => u.searchParams.set(k, v);
  for (const [k, v] of Object.entries(q.extra ?? {})) set(k, v);
  set("response_type", "code");
  set("client_id", q.client);
  set("redirect_uri", q.redirect);
  set("state", q.state);
  set("code_challenge", q.challenge);
  set("code_challenge_method", "S256");
  if (q.resource) set("resource", q.resource);
  if (q.scope) set("scope", q.scope);
  return u.href;
}

function form(c: ClientCreds, fields: Record<string, string>): RequestInit {
  const p = new URLSearchParams(fields);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (c.method === "client_secret_basic" && c.secret) {
    const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, "+");
    headers.authorization = `Basic ${Buffer.from(`${enc(c.id)}:${enc(c.secret)}`).toString("base64")}`;
  } else {
    p.set("client_id", c.id);
    if (c.method === "client_secret_post" && c.secret) p.set("client_secret", c.secret);
  }
  return { method: "POST", headers, body: p.toString() };
}

/** Errors that say the grant or client is gone for good: RFC 6749 and common provider spellings. */
const FINAL = new Set([
  "invalid_grant", "invalid_client", "unauthorized_client", "invalid_refresh_token", "bad_refresh_token", "expired_refresh_token",
  "refresh_token_expired", "refresh_token_invalid", "token_revoked", "token_expired", "invalid_token",
  "incorrect_client_credentials", "invalid_client_id", "bad_client_secret", "invalid_client_secret",
]);

/**
 * `refused` means the server turned the request down; `unavailable` may pass. On a refresh only
 * a definitive OAuth error counts as refused, because firewalls and outages answer 4xx too.
 */
export async function tokenRequest(t: Transport, url: string, c: ClientCreds, fields: Record<string, string>): Promise<Tokens> {
  const r = await send(t, url, form(c, fields), 15_000);
  const j = r.json;
  if (r.status >= 500 || r.status === 429 || r.status === 408) throw new UpstreamOAuthError("unavailable", `The authorization server is unavailable (HTTP ${r.status}).`);
  if (r.status < 200 || r.status >= 300 || !j || j.error !== undefined || j.ok === false) {
    const code = typeof j?.error === "string" && /^[\w.-]{1,60}$/.test(j.error) ? j.error : undefined;
    if (code === "temporarily_unavailable" || code === "server_error" || (!j && r.status < 300)) throw new UpstreamOAuthError("unavailable", "The authorization server couldn't issue a token right now.");
    if (fields.grant_type === "refresh_token" && !(code && FINAL.has(code.toLowerCase())))
      throw new UpstreamOAuthError("unavailable", `The authorization server couldn't renew access (HTTP ${r.status}${code ? `: ${code}` : ""}).`, code);
    const why = detail(j);
    throw new UpstreamOAuthError("refused", `The authorization server refused (HTTP ${r.status}${why ? `: ${why}` : ""}).`, code);
  }
  if (!tokenish(j.access_token)) throw new UpstreamOAuthError("invalid", "The authorization server sent no usable access token.");
  const type = typeof j.token_type === "string" ? j.token_type.toLowerCase() : "bearer";
  if (type !== "bearer" && type !== "user") throw new UpstreamOAuthError("invalid", "The authorization server issued a kind of token the gateway can't use.");
  const exp = Number(j.expires_in);
  return {
    access: j.access_token,
    refresh: tokenish(j.refresh_token) ? j.refresh_token : null,
    expiresIn: Number.isFinite(exp) && exp > 0 ? Math.min(exp, 10 * 365 * 86400) : null,
    scope: typeof j.scope === "string" ? j.scope : null,
  };
}

export async function revokeToken(t: Transport, url: string, c: ClientCreds, token: string, hint: string) {
  await send(t, url, form(c, { token, token_type_hint: hint }), 5_000).catch(() => {});
}
