// Upstream OAuth grants: sign-in flows, sealed tokens and refresh across instances.
import { randomBytes } from "node:crypto";
import { CATALOG, providerFor } from "./catalog";
import { ConnectorError } from "./connectors";
import { randomId, safeEqual, sha256 } from "./crypto";
import { REAUTH_TTL, type Gateway } from "./gateway";
import type { Connector, OAuthAuth, OAuthFlow } from "./model";
import { CALLBACK_PATH } from "./paths";
import { Doc } from "./store";
import { UpstreamOAuthError, authorizeUrl, cleanScopes, discover, manualMethod, pkce, register, revokeToken, sameIssuer, tokenRequest, type ClientCreds, type Discovered, type Tokens } from "./upstream-oauth";
import { HttpError, bad, notFound } from "./util";

interface Held {
  issuer: string;
  tokenEndpoint: string;
  revokeEndpoint?: string;
  redirect: string;
  resource: string | null;
  client: ClientCreds;
  access: string;
  refresh: string | null;
  expiresAt: number | null;
  issuedAt: number;
}

interface TokenDoc {
  sealed: string | null;
  /** Held by the one instance that is refreshing. */
  lease?: { id: string; until: number };
}

const LEASE = 25_000;
const SIGN_IN = "Sign in to authorize this connector.";
const AGAIN = "Access to this service expired or was revoked. Sign in again.";
const LATER = "The service couldn't renew access right now. Try again in a moment.";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function oauthHttp(e: unknown): unknown {
  if (!(e instanceof UpstreamOAuthError)) return e;
  if (e.code === "needs_client") return new HttpError(400, "needs_client", e.message);
  if (e.code === "unavailable") return new HttpError(502, "oauth_failed", e.message);
  return new HttpError(400, e.code === "no_oauth" ? "no_oauth" : "oauth_failed", e.message);
}

const early = (h: Held) => (h.expiresAt === null ? 0 : Math.min(60_000, (h.expiresAt - h.issuedAt) / 5));

export class Grants {
  private memo = new Map<string, Held>();
  private inflight = new Map<string, Promise<string>>();
  constructor(private g: Gateway) {}

  private key(c: Connector, grant: string) {
    return `${c.uid}.${grant}`;
  }
  private doc(key: string) {
    return new Doc<TokenDoc>(this.g.o.store, `oauth/${key}.json`, () => ({ sealed: null }), 200_000);
  }
  private seal(key: string, h: Held) {
    return this.g.keys.encrypt(JSON.stringify(h), `oauth:${key}`);
  }
  private open(key: string, d: TokenDoc): Held | null {
    if (!d.sealed) return null;
    try {
      return JSON.parse(this.g.keys.decrypt(d.sealed, `oauth:${key}`));
    } catch {
      return null;
    }
  }
  private usable(h: Held) {
    return h.expiresAt === null || this.g.now() < h.expiresAt - early(h);
  }

  callback(origin: string) {
    return `${origin}${CALLBACK_PATH}`;
  }

  // ---- tokens ----

  /** A current access token. `rejected` is one the server just refused. */
  async token(c: Connector, rejected?: string): Promise<string> {
    const a = c.auth as OAuthAuth;
    if (!a.grant) throw new ConnectorError("needs_auth", SIGN_IN);
    const key = this.key(c, a.grant);
    const m = this.memo.get(key);
    if (m && !rejected && this.usable(m)) return m.access;
    const running = this.inflight.get(key);
    if (running) {
      const t = await running;
      // Joined an early renewal that fell back to the token just rejected.
      if (t !== rejected) return t;
    }
    let p = this.inflight.get(key);
    if (!p) {
      p = this.obtain(key, rejected).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** Other secrets of this grant, to keep out of results. */
  secrets(c: Connector): string[] {
    const a = c.auth as OAuthAuth;
    const m = a.grant ? this.memo.get(this.key(c, a.grant)) : undefined;
    return m ? [m.refresh, m.client.secret].filter((x): x is string => !!x) : [];
  }

  private async obtain(key: string, rejected?: string): Promise<string> {
    const doc = this.doc(key);
    const good = (h: Held) => this.usable(h) && h.access !== rejected;
    const keep = (h: Held) => (this.memo.set(key, h), h.access);
    const dead = (): never => {
      this.memo.delete(key);
      throw new ConnectorError("needs_auth", AGAIN);
    };
    const id = randomId("l");
    const deadline = Date.now() + LEASE + 2_000;
    for (let wait = 150; ; wait = Math.min(wait * 2, 1500)) {
      const d = await doc.read();
      const h = this.open(key, d) ?? dead();
      if (good(h)) return keep(h);
      if (!h.refresh) {
        if (h.access === rejected) return h.access;
        if (h.expiresAt !== null && this.g.now() < h.expiresAt) return keep(h);
        return dead();
      }
      // Refreshing again right after a refresh won't help.
      if (h.access === rejected && this.g.now() - h.issuedAt < 10_000) return h.access;

      if (!d.lease || d.lease.until <= this.g.now()) {
        const won = await doc.update((x, tx) => {
          if (x.sealed !== d.sealed || (x.lease && x.lease.until > this.g.now())) return tx.skip(), false;
          x.lease = { id, until: this.g.now() + LEASE };
          return true;
        });
        if (won) return keep(await this.renew(key, doc, id, h, dead, h.access === rejected));
        continue;
      }
      if (Date.now() > deadline) throw new ConnectorError("error", LATER);
      await sleep(wait);
    }
  }

  private async renew(key: string, doc: Doc<TokenDoc>, id: string, h: Held, dead: () => never, rejected: boolean): Promise<Held> {
    const release = (change?: (x: TokenDoc) => void) =>
      doc.update((x, tx) => {
        if (x.lease?.id !== id) return tx.skip();
        delete x.lease;
        change?.(x);
      });
    let t: Tokens;
    try {
      t = await tokenRequest(this.g.o.transport, h.tokenEndpoint, h.client, {
        grant_type: "refresh_token", refresh_token: h.refresh!, ...(h.resource ? { resource: h.resource } : {}),
      });
    } catch (e) {
      if (e instanceof UpstreamOAuthError && e.code === "refused") {
        await release((x) => (x.sealed = null));
        return dead();
      }
      await release().catch(() => {});
      if (!(e instanceof UpstreamOAuthError)) throw e;
      // A token the server just rejected is no fallback.
      if (!rejected && h.expiresAt !== null && this.g.now() < h.expiresAt) return h;
      throw new ConnectorError("error", LATER);
    }
    const next = this.held(h, t, h.refresh);
    const sealed = this.seal(key, next);
    // The old refresh token may be spent now, so saving the new one is worth another try.
    for (let i = 0; ; i++) {
      try {
        await doc.update((x, tx) => {
          if (!x.sealed) return tx.skip();
          x.sealed = sealed;
          delete x.lease;
        });
        return next;
      } catch (e) {
        if (i >= 2) throw e;
        await sleep(200);
      }
    }
  }

  private held(base: Omit<Held, "access" | "refresh" | "expiresAt" | "issuedAt">, t: Tokens, refresh: string | null): Held {
    const now = this.g.now();
    return {
      issuer: base.issuer, tokenEndpoint: base.tokenEndpoint, ...(base.revokeEndpoint ? { revokeEndpoint: base.revokeEndpoint } : {}),
      redirect: base.redirect, resource: base.resource, client: base.client,
      access: t.access, refresh: t.refresh ?? refresh, expiresAt: t.expiresIn ? now + t.expiresIn * 1000 : null, issuedAt: now,
    };
  }

  async drop(c: Connector, revoke = true) {
    if (c.auth.kind !== "oauth" || !c.auth.grant) return;
    const key = this.key(c, c.auth.grant);
    this.memo.delete(key);
    // Google revokes every grant of a client at once, which would cut off sibling connectors.
    const h = revoke && !providerFor(c.builtin) ? this.open(key, await this.doc(key).read()) : null;
    await this.g.o.store.delete(`oauth/${key}.json`);
    if (h?.revokeEndpoint)
      await revokeToken(this.g.o.transport, h.revokeEndpoint, h.client, h.refresh ?? h.access, h.refresh ? "refresh_token" : "access_token");
  }

  // ---- sign-in ----

  private async find(c: Connector): Promise<{ d: Discovered; extra?: Record<string, string> }> {
    const p = providerFor(c.builtin);
    if (p) return { d: { issuer: p.issuer, authorize: p.authorize, token: p.token, register: null, revoke: p.revoke ?? null, methods: [p.method], grants: null, issRequired: p.issRequired, resource: null, scopes: [] }, extra: p.params };
    let url: string;
    try {
      url = this.g.keys.decrypt(c.sealedUrl, `url:${c.uid}`);
    } catch {
      throw bad("The stored URL can't be decrypted. Remove and add this connector again.");
    }
    const d = await discover(this.g.o.transport, url);
    const fixed = CATALOG.find((e) => e.id === c.catalog)?.oauth?.scopes;
    return { d: fixed ? { ...d, scopes: fixed } : d };
  }

  /** Finds the provider and a client, without changing anything. */
  async prepare(c: Connector, origin: string, session: string) {
    const a = c.auth as OAuthAuth;
    const redirect = this.callback(origin);
    try {
      const { d, extra } = await this.find(c);
      const scope = cleanScopes(a.scopes.length ? a.scopes : d.scopes).join(" ");
      let client: ClientCreds;
      if (a.clientId) {
        if (a.issuer && !sameIssuer(a.issuer, d.issuer))
          throw new UpstreamOAuthError("needs_client", "This server now uses a different authorization server. Enter the client ID and secret again.");
        let secret: string | null = null;
        if (a.sealedSecret)
          try {
            secret = this.g.keys.decrypt(a.sealedSecret, `client:${c.uid}`);
          } catch {
            throw new UpstreamOAuthError("needs_client", "The stored client secret can't be decrypted. Enter it again.");
          }
        client = { id: a.clientId, secret, method: manualMethod(d.methods, !!secret) };
      } else {
        client = await register(this.g.o.transport, d, redirect, scope);
      }
      const { verifier, challenge } = pkce();
      const state = randomBytes(32).toString("base64url");
      const id = randomId("s");
      const flow: OAuthFlow = {
        state: sha256(state), session: sha256(session), issuer: d.issuer, issRequired: d.issRequired, tokenEndpoint: d.token,
        ...(d.revoke ? { revokeEndpoint: d.revoke } : {}), redirect, resource: d.resource, scope,
        client: { id: client.id, method: client.method, ...(client.secret ? { sealedSecret: this.g.keys.encrypt(client.secret, `flow-client:${id}`) } : {}) },
        sealedVerifier: this.g.keys.encrypt(verifier, `flow:${id}`),
      };
      const real = authorizeUrl(d.authorize, { client: client.id, redirect, state, challenge, resource: d.resource, scope, extra });
      const url = this.g.o.dev?.authorize?.(real) ?? real;
      return { id, flow, url };
    } catch (e) {
      throw oauthHttp(e);
    }
  }

  /** Records a prepared flow. Like any re-sign-in, it starts a new credential generation. */
  async begin(c: Connector, f: { id: string; flow: OAuthFlow }) {
    const old = await this.g.control.update((ctl) => {
      const now = ctl.connectors.find((x) => x.uid === c.uid);
      if (!now) throw notFound("Unknown connector.");
      if (now.auth.kind !== "oauth" || now.gen !== c.gen) throw new HttpError(409, "conflict", "This connector just changed. Try again.");
      const old = { ...now };
      now.gen = randomId("g");
      now.reauth = { id: f.id, at: this.g.now(), flow: f.flow };
      return old;
    });
    await Promise.allSettled([this.g.connectors.drop(old), this.g.approvals.purge((a) => a.connector === c.id)]);
  }

  async finish(query: unknown, origin: string, session: string): Promise<Connector> {
    if (typeof query !== "string" || query.length > 16_000) throw bad("The sign-in response is invalid.");
    const p = new URLSearchParams(query);
    for (const k of new Set(p.keys())) if (p.getAll(k).length > 1) throw bad("The sign-in response repeats a parameter.");
    const state = p.get("state");
    const gone = () => new HttpError(400, "expired", "This sign-in has expired or was already used. Start it again.");
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw gone();
    const hash = sha256(state);

    // Spent before anything else happens, so a response works once.
    const conn = await this.g.control.update((ctl) => {
      const c = ctl.connectors.find((x) => x.reauth?.flow && safeEqual(x.reauth.flow.state, hash));
      const r = c?.reauth;
      if (!c || !r?.flow || r.flow.used || this.g.now() - r.at >= REAUTH_TTL) throw gone();
      if (!safeEqual(r.flow.session, sha256(session)) || r.flow.redirect !== this.callback(origin))
        throw new HttpError(403, "wrong_session", "This sign-in was started in another browser session. Start it again here.");
      r.flow.used = true;
      return structuredClone(c);
    });
    const { id, flow } = conn.reauth as { id: string; flow: OAuthFlow };
    const fail = async (m: string): Promise<never> => {
      await this.g.finishReauth(conn, id).catch(() => {});
      throw new HttpError(400, "oauth_failed", m);
    };

    const iss = p.get("iss");
    if (iss === null ? flow.issRequired : !sameIssuer(iss, flow.issuer)) return fail(`The sign-in response for ${conn.name} came from an unexpected provider, so it was ignored.`);
    const error = p.get("error");
    if (error !== null) return fail(error === "access_denied" ? `Access to ${conn.name} wasn't granted.` : `${conn.name} couldn't complete sign-in (${/^[\w.-]{1,60}$/.test(error) ? error : "error"}).`);
    const code = p.get("code");
    if (!code || code.length > 8000) return fail("The sign-in response has no authorization code.");

    const client: ClientCreds = {
      id: flow.client.id, method: flow.client.method,
      secret: flow.client.sealedSecret ? this.g.keys.decrypt(flow.client.sealedSecret, `flow-client:${id}`) : null,
    };
    let t: Tokens;
    try {
      t = await tokenRequest(this.g.o.transport, flow.tokenEndpoint, client, {
        grant_type: "authorization_code", code, redirect_uri: flow.redirect,
        code_verifier: this.g.keys.decrypt(flow.sealedVerifier, `flow:${id}`), ...(flow.resource ? { resource: flow.resource } : {}),
      });
    } catch (e) {
      if (e instanceof UpstreamOAuthError) return fail(`${conn.name}: ${e.message}`);
      throw e;
    }

    // People can untick permissions on Google's consent screen.
    const asked = (conn.auth as OAuthAuth).scopes;
    const got = conn.builtin && t.scope ? t.scope.split(/[\s,]+/).filter(Boolean) : null;
    const granted = got && asked.some((s) => !got.includes(s)) ? asked.filter((s) => got.includes(s)) : null;
    if (granted && !granted.length) return fail(`${conn.name} granted none of the requested permissions. Sign in again and allow them.`);

    const grant = randomId("t");
    const key = this.key(conn, grant);
    const held = this.held({ ...flow, client }, t, null);
    await this.doc(key).update((x) => void (x.sealed = this.seal(key, held)));
    const done = await this.g.control.update((ctl, tx) => {
      const c = ctl.connectors.find((x) => x.uid === conn.uid);
      if (!c || c.reauth?.id !== id || c.auth.kind !== "oauth") return tx.skip(), null;
      const old = structuredClone(c);
      c.auth.grant = grant;
      if (c.auth.clientId) c.auth.issuer = flow.issuer;
      delete c.auth.granted;
      if (granted) c.auth.granted = granted;
      delete c.reauth;
      c.gen = randomId("g");
      return { c, old };
    });
    if (!done) {
      await this.g.o.store.delete(`oauth/${key}.json`).catch(() => {});
      throw gone();
    }

    this.memo.set(key, held);
    // Not revoked at the provider: some would end the new grant along with the old one.
    await Promise.allSettled([this.g.connectors.drop(done.old), this.drop(done.old, false), this.g.approvals.purge((a) => a.connector === conn.id)]);
    return done.c;
  }
}
