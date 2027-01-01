import { createHash, randomBytes } from "node:crypto";
import { randomId, safeEqual, sha256 } from "./crypto";
import type { Gateway } from "./gateway";
import { MAX, type Control, type OAuthGrant } from "./model";
import { checkUrl } from "./net";
import { HttpError, bad, isObj, iso, type Json } from "./util";

export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 30 * 86400;
const CODE_TTL = 120;
const SCOPE = "mcp";
const METHODS = ["none", "client_secret_basic", "client_secret_post"] as const;
type Method = (typeof METHODS)[number];

export const RESOURCE_PATH = "/.well-known/oauth-protected-resource";
export const SERVER_PATH = "/.well-known/oauth-authorization-server";

export class OAuthError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message);
  }
  response() {
    return Response.json({ error: this.code, error_description: this.message }, { status: this.status, headers: { pragma: "no-cache" } });
  }
}
const invalidGrant = (m = "The grant is invalid, expired or revoked.") => new OAuthError("invalid_grant", m);
const invalidClient = (m = "Unknown client.") => new OAuthError("invalid_client", m, 401);

interface Client {
  id: string;
  name: string;
  redirects: string[];
  method: Method;
  verified: string | null;
}

interface AuthRequest {
  client: Client;
  redirect: string;
  challenge: string;
  state: string | null;
  resource: string;
}

// ---- Redirect URIs ----

const APP_SCHEMES = new Set(["cursor", "vscode", "vscode-insiders", "windsurf", "raycast", "claude", "zed", "warp"]);
const loopback = (u: URL) => u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);

export function checkRedirect(raw: unknown): string {
  const fail = () => new OAuthError("invalid_redirect_uri", "Redirect URIs must be https, http on localhost, or a native app scheme.");
  if (typeof raw !== "string" || raw.length > 500 || /[\s\\\u0000-\u001f#]/.test(raw)) throw fail();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw fail();
  }
  if (u.username || u.password) throw fail();
  const scheme = u.protocol.slice(0, -1);
  if (scheme === "https" || loopback(u) || APP_SCHEMES.has(scheme)) return raw;
  // Reverse-domain private schemes (RFC 8252).
  if (/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(scheme)) return raw;
  throw fail();
}

export function redirectAllowed(registered: string[], given: string) {
  if (registered.includes(given)) return true;
  let g: URL;
  try {
    g = new URL(checkRedirect(given));
  } catch {
    return false;
  }
  if (!loopback(g)) return false;
  // Native apps pick a free port each time.
  return registered.some((r) => {
    const u = new URL(r);
    return loopback(u) && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search;
  });
}

function redirects(v: unknown, max: number) {
  if (!Array.isArray(v) || !v.length || v.length > max) throw new OAuthError("invalid_redirect_uri", `Give 1-${max} redirect_uris.`);
  return [...new Set(v.map(checkRedirect))];
}

function cleanName(v: unknown, fallback: string) {
  const s = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim() : "";
  return [...(s || fallback)].slice(0, 60).join("");
}

export function redirectLabel(r: string) {
  const u = new URL(r);
  return u.protocol === "https:" || u.protocol === "http:" ? u.host : `${u.protocol}//${u.host}`;
}

// ---- Tokens ----

const KINDS = { code: "nkg_c_", access: "nkg_o_", refresh: "nkg_r_" } as const;
type Kind = keyof typeof KINDS;

/** `nkg_x_<grant>~<n>~<random>.<tag>`: `n` is an expiry or a generation, checkable before storage. */
function mint(g: Gateway, kind: Kind, id: string, n: number) {
  return g.keys.seal(KINDS[kind], `oauth-${kind}`, `${id}~${n}~${randomBytes(24).toString("base64url")}`);
}
function parse(g: Gateway, kind: Kind, t: string) {
  if (!g.keys.genuine(t, KINDS[kind], `oauth-${kind}`)) return null;
  const [id, n] = t.slice(KINDS[kind].length, t.indexOf(".")).split("~");
  return id && n ? { id, n: Number(n), hash: sha256(t) } : null;
}
export const isAccessToken = (t: string) => t.startsWith(KINDS.access);

export function live(c: OAuthGrant, now: number) {
  if (c.revokedAt) return false;
  return c.refresh ? c.refresh.expiresAt > now : c.code.expiresAt > now;
}

function kill(c: OAuthGrant, now: number) {
  c.revokedAt ??= iso(now);
  c.access = [];
  c.refresh = null;
  c.overrides = {};
  c.enabled = false;
}

function prune(list: OAuthGrant[], now: number) {
  const dead = list.filter((c) => !live(c, now));
  const drop = new Set(dead.slice(0, Math.max(0, dead.length - MAX.revokedClients)));
  return list.filter((c) => !drop.has(c));
}

export class OAuth {
  private docs = new Map<string, { at: number; client: Client }>();
  constructor(private g: Gateway) {}

  // ---- Discovery ----

  /** With split origins both configured hosts share one issuer on the dashboard. */
  issuer(self: string) {
    return this.g.o.mcpOrigin && (self === this.g.origin || self === this.g.o.mcpOrigin) ? this.g.origin : self;
  }
  private hosts(issuer: string) {
    return this.g.o.mcpOrigin && issuer === this.g.origin ? [this.g.o.mcpOrigin, this.g.origin] : [issuer];
  }

  challenge(self: string, presented: boolean) {
    return `Bearer resource_metadata="${self}${RESOURCE_PATH}/mcp", scope="${SCOPE}"${presented ? ', error="invalid_token"' : ""}`;
  }

  resourceMetadata(self: string) {
    return {
      resource: `${self}/mcp`, authorization_servers: [this.issuer(self)], scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"], resource_name: "nikothine gateway",
    };
  }

  serverMetadata(self: string) {
    const i = this.issuer(self);
    return {
      issuer: i,
      authorization_endpoint: `${i}/oauth/authorize`,
      token_endpoint: `${i}/oauth/token`,
      registration_endpoint: `${i}/oauth/register`,
      revocation_endpoint: `${i}/oauth/revoke`,
      scopes_supported: [SCOPE, "offline_access"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: [...METHODS],
      revocation_endpoint_auth_methods_supported: [...METHODS],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  private resource(raw: string | null, issuer: string): string | null {
    if (raw === null || raw === "") return null;
    let u: URL | null = null;
    try {
      u = new URL(raw);
    } catch {}
    if (!u || raw.includes("#") || u.search || u.username || !["/", "/mcp", "/mcp/"].includes(u.pathname) || !this.hosts(issuer).includes(u.origin))
      throw new OAuthError("invalid_target", `The resource must be ${this.hosts(issuer)[0]}/mcp.`);
    return `${u.origin}/mcp`;
  }

  // ---- Clients ----

  private secret(id: string) {
    return `nkg_s_${this.g.keys.digest("oauth-secret", id)}`;
  }

  /** Registrations are signed into the client_id, so anonymous callers store nothing. */
  register(body: Json, ip: string) {
    this.g.limiter.soft("register", ip, 10, 600_000);
    this.g.limiter.soft("register-all", "*", 60, 600_000);
    const list = redirects(body.redirect_uris, 5);
    const method = (body.token_endpoint_auth_method ?? "client_secret_basic") as Method;
    if (!METHODS.includes(method)) throw new OAuthError("invalid_client_metadata", `token_endpoint_auth_method must be one of ${METHODS.join(", ")}.`);
    if (body.grant_types !== undefined && !(Array.isArray(body.grant_types) && body.grant_types.includes("authorization_code")))
      throw new OAuthError("invalid_client_metadata", "grant_types must include authorization_code.");
    if (body.response_types !== undefined && !(Array.isArray(body.response_types) && body.response_types.includes("code")))
      throw new OAuthError("invalid_client_metadata", "response_types must include code.");
    const name = cleanName(body.client_name, redirectLabel(list[0]!));
    const payload = Buffer.from(JSON.stringify([name, list, METHODS.indexOf(method), randomBytes(6).toString("base64url")])).toString("base64url");
    if (payload.length > 1500) throw new OAuthError("invalid_client_metadata", "The client metadata is too long.");
    const id = this.g.keys.seal("nkgc_", "oauth-client", payload);
    return {
      client_id: id,
      client_id_issued_at: Math.floor(this.g.now() / 1000),
      ...(method === "none" ? {} : { client_secret: this.secret(id), client_secret_expires_at: 0 }),
      client_name: name,
      redirect_uris: list,
      token_endpoint_auth_method: method,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: SCOPE,
    };
  }

  private registered(id: string): Client {
    if (id.length > 1600 || !this.g.keys.genuine(id, "nkgc_", "oauth-client")) throw invalidClient();
    const [name, list, m] = JSON.parse(Buffer.from(id.slice(5, id.indexOf(".")), "base64url").toString("utf8"));
    return { id, name, redirects: list, method: METHODS[m]!, verified: null };
  }

  /** Client ID metadata document. Only fetched for a signed-in owner. */
  private async document(id: string): Promise<Client> {
    const hit = this.docs.get(id);
    if (hit && this.g.now() - hit.at < 600_000) return hit.client;
    const fail = (m: string) => invalidClient(`The app's metadata document ${m}.`);
    let u: URL;
    try {
      u = checkUrl(id);
    } catch {
      throw fail("must be on a public https address");
    }
    if (id.length > 500 || u.pathname === "/" || id.includes("#") || u.href !== id) throw fail("address is not valid");
    let doc: unknown;
    try {
      const res = await this.g.o.transport(id, { method: "GET", headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000) });
      if (res.status !== 200 || !res.body) {
        void res.body?.cancel().catch(() => {});
        throw new Error();
      }
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if ((n += value.byteLength) > 16_000) {
          void reader.cancel().catch(() => {});
          throw new Error();
        }
        chunks.push(value);
      }
      doc = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw fail("could not be loaded");
    }
    if (!isObj(doc) || doc.client_id !== id) throw fail("names a different client");
    const offered = Array.isArray(doc.token_endpoint_auth_methods_supported) ? doc.token_endpoint_auth_methods_supported : [doc.token_endpoint_auth_method ?? "none"];
    if (!offered.includes("none") || doc.client_secret !== undefined) throw fail("asks for an unsupported authentication method");
    const client: Client = { id, name: cleanName(doc.client_name, u.hostname), redirects: redirects(doc.redirect_uris, 20), method: "none", verified: u.hostname };
    if (this.docs.size > 50) this.docs.clear();
    this.docs.set(id, { at: this.g.now(), client });
    return client;
  }

  /** Identifies the caller of the token and revocation endpoints without storage or network. */
  private authenticate(req: Request, p: URLSearchParams): string {
    let id = p.get("client_id");
    let secret = p.get("client_secret");
    const basic = /^Basic +(\S+)$/i.exec(req.headers.get("authorization") ?? "");
    if (basic) {
      const raw = Buffer.from(basic[1]!, "base64").toString("utf8");
      const i = raw.indexOf(":");
      if (i < 0) throw invalidClient();
      try {
        const given = decodeURIComponent(raw.slice(0, i));
        secret = decodeURIComponent(raw.slice(i + 1));
        if (id && id !== given) throw invalidClient();
        id = given;
      } catch {
        throw invalidClient();
      }
    }
    if (!id || id.length > 1600) throw invalidClient("client_id is required.");
    // The grant remembers which document was approved, so it isn't fetched again here.
    if (id.startsWith("https://")) return id;
    const c = this.registered(id);
    if (c.method !== "none" && !safeEqual(secret ?? "", this.secret(id))) throw invalidClient("Client authentication failed.");
    return id;
  }

  // ---- Authorization, driven by the signed-in dashboard ----

  private async request(query: unknown, issuer: string): Promise<AuthRequest> {
    if (typeof query !== "string" || query.length > 8000) throw new OAuthError("invalid_request", "The request is too long.");
    const p = new URLSearchParams(query);
    for (const k of new Set(p.keys())) if (p.getAll(k).length > 1) throw new OAuthError("invalid_request", `${k} was given more than once.`);
    const id = p.get("client_id");
    if (!id) throw new OAuthError("invalid_request", "client_id is missing.");
    const client = id.startsWith("https://") ? await this.document(id) : this.registered(id);
    const redirect = p.get("redirect_uri") ?? (client.redirects.length === 1 ? client.redirects[0]! : "");
    if (!redirectAllowed(client.redirects, redirect)) throw new OAuthError("invalid_request", "The redirect address doesn't belong to this app.");
    if (p.get("response_type") !== "code") throw new OAuthError("unsupported_response_type", "Only response_type=code is supported.");
    const challenge = p.get("code_challenge") ?? "";
    if (p.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      throw new OAuthError("invalid_request", "PKCE with S256 is required.");
    const state = p.get("state");
    if (state && state.length > 2000) throw new OAuthError("invalid_request", "state is too long.");
    const resource = this.resource(p.get("resource"), issuer) ?? `${this.hosts(issuer)[0]}/mcp`;
    return { client, redirect, challenge, state, resource };
  }

  private async checked(query: unknown, self: string) {
    try {
      return await this.request(query, this.issuer(self));
    } catch (e) {
      if (e instanceof OAuthError) throw bad(e.message);
      throw e;
    }
  }

  /** Binds a decision to what the consent page showed; a metadata document can change in between. */
  private shown(r: AuthRequest, issuer: string) {
    return this.g.keys.digest("oauth-consent", JSON.stringify([issuer, r.client.id, r.client.name, r.client.verified, r.redirect, r.resource, r.challenge, r.state]));
  }

  async describe(query: unknown, self: string) {
    const r = await this.checked(query, self);
    const u = new URL(r.redirect);
    return { name: r.client.name, verified: r.client.verified, redirect: redirectLabel(r.redirect), local: u.protocol !== "https:", resource: r.resource, shown: this.shown(r, this.issuer(self)) };
  }

  async decide(query: unknown, shown: unknown, self: string, approve: boolean, pick: (c: Control) => { profile: string | null; name?: string }) {
    const r = await this.checked(query, self);
    const issuer = this.issuer(self);
    if (typeof shown !== "string" || !safeEqual(shown, this.shown(r, issuer)))
      throw new HttpError(409, "conflict", "This app's details changed while the page was open. Start connecting again from the app.");
    const back = new URL(r.redirect);
    if (r.state !== null) back.searchParams.set("state", r.state);
    back.searchParams.set("iss", issuer);
    if (!approve) {
      back.searchParams.set("error", "access_denied");
      back.searchParams.set("error_description", "The owner denied access.");
      return { redirect: back.href };
    }
    const id = randomId("o");
    const code = mint(this.g, "code", id, 0);
    await this.g.control.update((c) => {
      const now = this.g.now();
      const list = prune(c.clients ?? [], now);
      if (list.filter((x) => live(x, now)).length >= MAX.clients) throw new HttpError(409, "too_many_clients", "Revoke an unused app under Machines first.");
      const { profile, name } = pick(c);
      list.push({
        id, client: sha256(r.client.id), name: name ?? r.client.name, verified: r.client.verified, redirect: r.redirect,
        resource: r.resource, issuer, createdAt: iso(now), revokedAt: null,
        hash: sha256(`oauth:${id}`), profile, enabled: true, overrides: {},
        code: { hash: sha256(code), challenge: r.challenge, expiresAt: now + CODE_TTL * 1000, used: false },
        access: [], refresh: null,
      });
      c.clients = list;
    });
    back.searchParams.set("code", code);
    return { redirect: back.href };
  }

  // ---- Tokens ----

  private issue(c: OAuthGrant, now: number) {
    const exp = now + ACCESS_TTL * 1000;
    const gen = (c.refresh?.gen ?? 0) + 1;
    const access = mint(this.g, "access", c.id, exp);
    const refresh = mint(this.g, "refresh", c.id, gen);
    // The previous token stays valid until it expires, for requests already under way.
    c.access = [...c.access.filter((a) => a.expiresAt > now).slice(-1), { hash: sha256(access), expiresAt: exp }];
    c.refresh = { hash: sha256(refresh), gen, expiresAt: now + REFRESH_TTL * 1000 };
    return { access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL, refresh_token: refresh, scope: SCOPE };
  }

  async token(req: Request, p: URLSearchParams, self: string, ip: string) {
    this.g.limiter.soft("token", ip, 120, 60_000);
    const type = p.get("grant_type");
    if (type !== "authorization_code" && type !== "refresh_token") throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
    const client = sha256(this.authenticate(req, p));
    const issuer = this.issuer(self);
    const resource = this.resource(p.get("resource"), issuer);
    const isCode = type === "authorization_code";
    const t = parse(this.g, isCode ? "code" : "refresh", p.get(isCode ? "code" : "refresh_token") ?? "");
    if (!t) throw invalidGrant();
    this.g.limiter.soft("token-grant", t.id, 30, 60_000);

    const out = await this.g.control.update((c, tx) => {
      const now = this.g.now();
      const refuse = (m?: string) => (tx.skip(), { error: m ?? "" });
      const revoke = () => (kill(grant!, now), { error: "", revoked: true });
      const grant = c.clients?.find((x) => x.id === t.id);
      if (!grant || grant.client !== client || grant.issuer !== issuer || !live(grant, now)) return refuse();
      if (resource && resource !== grant.resource) return { ...refuse("The resource differs from the one authorized."), target: true };
      if (isCode) {
        if (!safeEqual(grant.code.hash, t.hash)) return refuse();
        if (grant.code.used) return revoke();
        const redirect = p.get("redirect_uri");
        if (redirect !== null && redirect !== grant.redirect) return refuse("redirect_uri doesn't match.");
        const verifier = p.get("code_verifier") ?? "";
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !safeEqual(createHash("sha256").update(verifier).digest("base64url"), grant.code.challenge))
          return refuse("PKCE verification failed.");
        grant.code.used = true;
      } else {
        const cur = grant.refresh!;
        // A genuine but superseded token means two parties hold it.
        if (t.n < cur.gen) return revoke();
        if (!safeEqual(cur.hash, t.hash)) return refuse();
      }
      return { tokens: this.issue(grant, now) };
    });
    if ("tokens" in out) return out.tokens;
    if ("revoked" in out) await this.g.approvals.purge((a) => a.machineId === t.id).catch(() => {});
    if ("target" in out) throw new OAuthError("invalid_target", out.error);
    throw invalidGrant(out.error || undefined);
  }

  async revoke(req: Request, p: URLSearchParams, ip: string) {
    this.g.limiter.soft("token", ip, 120, 60_000);
    const client = sha256(this.authenticate(req, p));
    const raw = p.get("token");
    if (!raw) throw new OAuthError("invalid_request", "token is required.");
    const t = parse(this.g, "refresh", raw) ?? parse(this.g, "access", raw);
    if (!t) return;
    const done = await this.g.control.update((c, tx) => {
      const grant = c.clients?.find((x) => x.id === t.id && x.client === client && !x.revokedAt);
      if (!grant) return tx.skip(), false;
      kill(grant, this.g.now());
      return true;
    });
    if (done) await this.g.approvals.purge((a) => a.machineId === t.id).catch(() => {});
  }

  async revokeById(id: string) {
    await this.g.control.update((c) => {
      const grant = c.clients?.find((x) => x.id === id);
      if (!grant) throw new HttpError(404, "not_found", "Unknown app.");
      kill(grant, this.g.now());
    });
    await this.g.approvals.purge((a) => a.machineId === id);
  }

  /** Checks an access token's form and expiry before any storage read. */
  inspect(token: string) {
    const t = parse(this.g, "access", token);
    return t && t.n > this.g.now() ? t : null;
  }

  find(control: Control, t: { id: string; hash: string }, self: string): OAuthGrant | "revoked" | null {
    const grant = control.clients?.find((x) => x.id === t.id);
    if (!grant) return null;
    if (grant.revokedAt) return "revoked";
    if (!live(grant, this.g.now()) || grant.resource !== `${self}/mcp`) return null;
    return grant.access.some((a) => a.hash === t.hash && a.expiresAt > this.g.now()) ? grant : null;
  }
}
