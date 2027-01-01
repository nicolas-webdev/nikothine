// In-process authorization server for local development and tests.
import { createHash, randomBytes } from "node:crypto";
import type { Transport } from "./net";
import type { Json } from "./util";

export interface MockAuthOptions {
  issuer?: string;
  resource?: string;
  /** Where the protected resource metadata lives. */
  metadata?: string;
  challenge?: boolean;
  dcr?: boolean;
  methods?: string[];
  iss?: boolean;
  expiresIn?: number;
  scopes?: string[];
  server?: Json;
  prm?: Json;
  /** Path of the authorization server metadata. */
  serverPath?: string;
  /** A client registered by hand. */
  client?: { id: string; secret?: string };
  delay?: number;
  /** Accept any resource, for demo mode. */
  any?: boolean;
}

const rnd = (p: string) => `${p}_${randomBytes(12).toString("hex")}`;

export function mockAuth(o: MockAuthOptions = {}) {
  const issuer = o.issuer ?? "https://auth.example.com";
  const resource = o.resource ?? "https://mock.example.com/mcp";
  const r = new URL(resource);
  const i = new URL(issuer);
  const base = issuer.replace(/\/$/, "");
  const prmUrl = o.metadata ?? `${r.origin}/.well-known/oauth-protected-resource${r.pathname}`;
  const asUrl = `${i.origin}${o.serverPath ?? `/.well-known/oauth-authorization-server${i.pathname === "/" ? "" : i.pathname}`}`;
  const methods = o.methods ?? ["none", "client_secret_basic", "client_secret_post"];
  const clients = new Map<string, { secret?: string; redirects?: string[] }>();
  if (o.client) clients.set(o.client.id, { secret: o.client.secret });
  const codes = new Map<string, URLSearchParams>();
  const access = new Set<string>();
  const refresh = new Map<string, string>();
  const state = {
    registrations: [] as Json[], tokenCalls: [] as Record<string, string>[], revoked: [] as string[], fetched: [] as string[],
    issued: [] as string[], failToken: null as null | { status: number; error: string }, failRegister: 0, grantedScope: undefined as string | undefined,
    access, refresh, clients,
  };

  const issue = (client: string, extra: Json = {}) => {
    const a = rnd("at"), f = rnd("rt");
    access.add(a);
    refresh.set(f, client);
    state.issued.push(a, f);
    return Response.json({ access_token: a, token_type: "Bearer", refresh_token: f, expires_in: o.expiresIn ?? 3600, ...(state.grantedScope ? { scope: state.grantedScope } : {}), ...extra });
  };
  const err = (error: string, status = 400) => Response.json({ error }, { status });

  const serverMeta = () => ({
    issuer, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, revocation_endpoint: `${base}/revoke`,
    ...(o.dcr === false ? {} : { registration_endpoint: `${base}/register` }),
    response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: methods, authorization_response_iss_parameter_supported: o.iss ?? true, ...o.server,
  });

  /** Answers requests meant for this server, or returns null. */
  const handle = async (url: string, init: RequestInit): Promise<Response | null> => {
    const u = new URL(url);
    const at = u.origin + u.pathname;
    if (at === prmUrl || (o.any && u.pathname.startsWith("/.well-known/oauth-protected-resource"))) {
      state.fetched.push(url);
      const res = o.any ? u.origin + u.pathname.slice("/.well-known/oauth-protected-resource".length) : resource;
      return Response.json({ resource: res, authorization_servers: [issuer], scopes_supported: o.scopes ?? ["read", "write"], ...o.prm });
    }
    if (u.origin !== i.origin) return null;
    state.fetched.push(url);
    if (at === asUrl) return Response.json(serverMeta());
    const body = String(init.body ?? "");
    if (at === `${base}/register`) {
      const j = JSON.parse(body);
      state.registrations.push(j);
      if (state.failRegister) return Response.json({ error: "invalid_client_metadata", error_description: "Client not allowed" }, { status: state.failRegister });
      if (!methods.includes(j.token_endpoint_auth_method)) return err("invalid_client_metadata");
      const id = rnd("client");
      const secret = j.token_endpoint_auth_method === "none" ? undefined : rnd("cs");
      if (secret) state.issued.push(secret);
      clients.set(id, { secret, redirects: j.redirect_uris });
      return Response.json({ ...j, client_id: id, ...(secret ? { client_secret: secret } : {}) }, { status: 201 });
    }
    const p = new URLSearchParams(body);
    if (at === `${base}/revoke`) {
      state.revoked.push(p.get("token") ?? "");
      return new Response(null, { status: 200 });
    }
    if (at !== `${base}/token`) return new Response("nope", { status: 404 });
    const basic = /^Basic (.+)$/.exec(new Headers(init.headers).get("authorization") ?? "");
    let id = p.get("client_id") ?? "", secret = p.get("client_secret") ?? undefined;
    let how = secret ? "client_secret_post" : "none";
    if (basic) {
      const [x, y] = Buffer.from(basic[1]!, "base64").toString().split(":");
      id = decodeURIComponent(x!);
      secret = decodeURIComponent(y!);
      how = "client_secret_basic";
    }
    state.tokenCalls.push({ ...Object.fromEntries(p), client: id, how });
    if (o.delay) await new Promise((ok) => setTimeout(ok, o.delay));
    if (state.failToken) return err(state.failToken.error, state.failToken.status);
    const c = clients.get(id);
    if (!c || c.secret !== secret) return err("invalid_client", 401);
    if (p.get("grant_type") === "authorization_code") {
      const code = p.get("code") ?? "";
      const q = codes.get(code);
      codes.delete(code);
      if (!q || q.get("client_id") !== id || q.get("redirect_uri") !== p.get("redirect_uri") || q.get("resource") !== p.get("resource")) return err("invalid_grant");
      if (createHash("sha256").update(p.get("code_verifier") ?? "").digest("base64url") !== q.get("code_challenge")) return err("invalid_grant");
      return issue(id);
    }
    const f = p.get("refresh_token") ?? "";
    if (refresh.get(f) !== id) return err("invalid_grant");
    refresh.delete(f);
    return issue(id);
  };

  /** What the browser brings back after the owner agrees. */
  const approve = (url: string, change: Record<string, string | null> = {}) => {
    const q = new URL(url).searchParams;
    const c = clients.get(q.get("client_id") ?? "");
    if (!c || (c.redirects && !c.redirects.includes(q.get("redirect_uri")!))) throw new Error("unknown client or redirect");
    if (q.get("code_challenge_method") !== "S256" || q.get("response_type") !== "code") throw new Error("bad request");
    const code = rnd("code");
    codes.set(code, q);
    const back = new URL(q.get("redirect_uri")!);
    back.searchParams.set("code", code);
    back.searchParams.set("state", q.get("state")!);
    if (o.iss ?? true) back.searchParams.set("iss", issuer);
    for (const [k, v] of Object.entries(change)) v === null ? back.searchParams.delete(k) : back.searchParams.set(k, v);
    return back;
  };

  const valid = (init: RequestInit) => access.has((new Headers(init.headers).get("authorization") ?? "").replace(/^Bearer /, ""));
  const guard = (inner: Transport): Transport => async (url, init) => {
    const hit = await handle(url, init);
    if (hit) return hit;
    if (valid(init)) return inner(url, init);
    return new Response("no", { status: 401, headers: { "www-authenticate": o.challenge === false ? "Bearer" : `Bearer realm="x", resource_metadata="${prmUrl}"` } });
  };
  return { state, handle, approve, guard, valid, options: o, issuer, prmUrl, asUrl };
}
