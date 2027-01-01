import { randomBytes } from "node:crypto";
import { DEVICE_TTL, FRESH_TTL } from "./account";
import { admin } from "./admin";
import { closedPage, previewPage, requestLocale, wantsPage } from "./closed";
import type { ConfigProblem } from "./config";
import { safeEqual } from "./crypto";
import { messages, type Locale } from "./i18n";
import { Gateway, type GatewayOptions } from "./gateway";
import { handleMcp } from "./mcp";
import { OAuthError, RESOURCE_PATH, SERVER_PATH } from "./oauth";
import { CALLBACK_PATH, DASHBOARD_PAGES } from "./paths";
import { HttpError, bad, isObj, notFound, type Json } from "./util";

export interface Assets {
  js: string;
  css: string;
  icon?: string;
}

const SESSION_TTL = 7 * 24 * 3600;
const PAGES = new RegExp(`^/(?:|signin|${DASHBOARD_PAGES.join("|")})/?$`);

const SECURITY: Record<string, string> = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "cache-control": "no-store",
};

const HTML = (locale: Locale, signin: string) => `<!doctype html><html lang="${locale}"><head><meta name="gateway-signin" content="${signin}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${messages(locale).title}</title><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="stylesheet" href="/assets/app.css"><script src="/assets/app.js" defer></script></head><body><div id="app"></div><noscript>${messages(locale).noscript}</noscript></body></html>`;

function finish(res: Response, secure: boolean) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
  if (secure) out.headers.set("strict-transport-security", "max-age=63072000");
  return out;
}

export const errorResponse = (e: HttpError) => Response.json({ error: e.code, message: e.message }, { status: e.status, headers: e.headers });

const html = (body: string, status = 200) => new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

function asset(pathname: string, assets: Assets): Response | null {
  if (pathname === "/assets/app.css") return new Response(assets.css, { headers: { "content-type": "text/css; charset=utf-8" } });
  if ((pathname === "/favicon.svg" || pathname === "/favicon.ico") && assets.icon) return new Response(assets.icon, { headers: { "content-type": "image/svg+xml" } });
  return null;
}

/** Answers while the gateway refuses to serve. Browsers get an explanation, programs JSON. */
export function closedResponse(req?: Request, problems: ConfigProblem[] = [], assets?: Assets, preview?: { production: string | null }) {
  if (req) {
    if (wantsPage(req)) {
      const locale = requestLocale(req);
      return finish(html(preview ? previewPage(preview.production, locale) : closedPage(problems, locale), 503), true);
    }
    const a = assets && (req.method === "GET" || req.method === "HEAD") ? asset(new URL(req.url).pathname, assets) : null;
    if (a) return finish(a, true);
  }
  return finish(errorResponse(new HttpError(503, "not_configured", preview ? "The gateway serves only in Production." : "The gateway is not configured.")), true);
}

async function readText(req: Request, max: number) {
  const tooLarge = () => new HttpError(413, "too_large", "The request body is too large.");
  if (Number(req.headers.get("content-length") ?? 0) > max) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      void reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readJson(req: Request, max = 16_000, optional = false): Promise<Json> {
  const text = await readText(req, max);
  if (optional && !text.trim()) return {};
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw bad("The request body must be JSON.");
  }
  if (!isObj(v)) throw bad("The request body must be a JSON object.");
  return v;
}

async function readForm(req: Request) {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) throw new OAuthError("invalid_request", "Send application/x-www-form-urlencoded.");
  const p = new URLSearchParams(await readText(req, 16_000));
  for (const k of new Set(p.keys())) if (p.getAll(k).length > 1) throw new OAuthError(k === "resource" ? "invalid_target" : "invalid_request", "A parameter was given more than once.");
  return p;
}

async function oauth(fn: () => Promise<Response>) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof OAuthError) return e.response();
    if (e instanceof HttpError) {
      const code = e.status === 429 || e.status >= 500 ? "temporarily_unavailable" : "invalid_request";
      return Response.json({ error: code, error_description: e.message }, { status: e.status, headers: e.headers });
    }
    throw e;
  }
}

// 0.1 clients refuse links on any origin but the one they called.
const legacy = (req: Request) => /^nikothine\/0\.[01]\./.test(req.headers.get("user-agent") ?? "");
const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });


const allow = (req: Request, ...methods: string[]) => {
  if (!methods.includes(req.method)) throw new HttpError(405, "method_not_allowed", "Method not allowed.", { allow: methods.join(", ") });
};

export type Handler = (req: Request, ip?: string) => Promise<Response>;

export function createApp(options: GatewayOptions, assets: Assets = { js: "", css: "" }): { gateway: Gateway; handle: Handler } {
  const g = new Gateway(options);
  const secure = g.origin.startsWith("https://");
  const cookieName = secure ? "__Host-nkg_session" : "nkg_session";
  // Production origins are always https; only the loopback dev server omits Secure.
  const deviceName = secure ? "__Host-nkg_device" : "nkg_device";
  const cookie = (v: string, age: number, name = cookieName) => `${name}=${v}; Path=/; HttpOnly;${secure ? " Secure;" : ""} SameSite=Strict; Max-Age=${age}`;
  const cookieOf = (req: Request, name: string) => (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

  const csrfFor = (session: string) => g.keys.sign(`csrf:${session}`);
  // Tells the sign-in page which kind of password to ask for.
  const signin = options.password ? (options.adminPassword ? "both" : "password") : "key";
  // A choice made in the dashboard is only known to the browser, which applies it on top of this.
  const page = (req: Request) => html(HTML(requestLocale(req), signin));

  async function session(req: Request): Promise<string | null> {
    const raw = cookieOf(req, cookieName);
    if (!raw) return null;
    const [payload, sig, extra] = raw.split(".");
    if (!payload || !sig || extra !== undefined || !safeEqual(sig, g.keys.sign(`session:${payload}`))) return null;
    const [exp, epoch] = payload.split("~");
    if (!(Number(exp) > g.now())) return null;
    return Number(epoch) === (await g.control.read()).epoch ? payload : null;
  }

  function checkOrigin(req: Request, origin: string) {
    const site = req.headers.get("sec-fetch-site");
    if (req.headers.get("origin") !== origin || (site && site !== "same-origin"))
      throw new HttpError(403, "forbidden", "Cross-origin requests are not allowed.");
    if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json"))
      throw new HttpError(415, "unsupported_media_type", "Send JSON.");
  }

  function open(epoch: number, extra: Json = {}, exp = g.now() + SESSION_TTL * 1000, from?: Request) {
    const payload = `${exp}~${epoch}~${randomBytes(12).toString("base64url")}`;
    const age = Math.max(1, Math.ceil((exp - g.now()) / 1000));
    const headers = new Headers({ "set-cookie": cookie(`${payload}.${g.keys.sign(`session:${payload}`)}`, age) });
    // Outlives the session, so this browser can sign in again while strangers exhaust the shared budget.
    if (from) headers.append("set-cookie", cookie(g.account.device(cookieOf(from, deviceName)), DEVICE_TTL, deviceName));
    return Response.json({ csrf: csrfFor(payload), ...extra }, { headers });
  }

  async function adminRoute(req: Request, path: string[], ip: string, origin: string): Promise<Response> {
    const mutating = req.method !== "GET";
    if (mutating) checkOrigin(req, origin);
    const key = `${req.method} ${path.join("/")}`;

    if (key === "POST login") {
      const body = await readJson(req, 4000);
      const epoch = await g.account.login(body.password, ip, cookieOf(req, deviceName));
      return open(epoch, (await g.account.wantsPasskey()) ? { passkey: true } : {}, undefined, req);
    }
    if (key === "POST signin") {
      const { epoch, next, setup } = await g.account.redeem((await readJson(req, 2000)).ticket, ip, origin);
      return open(epoch, { next, setup }, undefined, req);
    }
    if (key === "POST passkey/options") return Response.json(g.account.loginOptions(ip, origin));
    if (key === "POST passkey/login") return open(await g.account.passkeyLogin(await readJson(req, 16_000), ip, origin), {}, undefined, req);

    const s = await session(req);
    if (!s) throw new HttpError(401, "unauthorized", "Sign in to continue.");
    if (key === "GET session") return Response.json({ csrf: csrfFor(s) });
    if (mutating && !safeEqual(req.headers.get("x-csrf-token") ?? "", csrfFor(s))) throw new HttpError(403, "forbidden", "Your session changed. Reload the page.");
    if (key === "POST logout") {
      // Bumping the epoch ends every owner session.
      await g.account.signOutEverywhere();
      return Response.json({ ok: true }, { headers: { "set-cookie": cookie("", 0) } });
    }
    const body = mutating ? await readJson(req, 256_000, true) : {};
    if (path[0] === "account") {
      const [exp, epoch] = s.split("~").map(Number) as [number, number];
      const r = await g.account.manage(req.method, path.slice(1), body, { session: s, epoch, freshUntil: exp - SESSION_TTL * 1000 + FRESH_TTL, origin });
      // The renewed session keeps its expiry, so renewing never extends it.
      return r.epoch === undefined ? Response.json(r.body) : open(r.epoch, r.body, exp);
    }
    return Response.json(await admin(g, req.method, path, body, origin, s));
  }

  async function route(req: Request, ip: string): Promise<Response> {
    const { pathname, origin: self, search } = new URL(req.url);
    switch (pathname) {
      case "/mcp": {
        allow(req, "POST");
        const origin = req.headers.get("origin");
        if (origin && origin !== self) throw new HttpError(403, "forbidden", "Origin not allowed.");
        try {
          const caller = await g.authAgent(req);
          g.limiter.soft("mcp", caller.grant.hash, 300, 60_000);
          return await handleMcp(g, caller, await readText(req, 1_000_000));
        } catch (e) {
          if (e instanceof HttpError && e.status === 401) e.headers["www-authenticate"] = g.oauth.challenge(self, req.headers.has("authorization"));
          throw e;
        }
      }
      case RESOURCE_PATH:
      case `${RESOURCE_PATH}/mcp`:
        allow(req, "GET", "HEAD");
        return Response.json(g.oauth.resourceMetadata(self));
      case SERVER_PATH:
        allow(req, "GET", "HEAD");
        return Response.json(g.oauth.serverMetadata(self));
      case "/oauth/authorize": {
        allow(req, "GET", "HEAD");
        const issuer = g.oauth.issuer(self);
        if (issuer !== self) return redirect(`${issuer}${pathname}${search}`);
        // A cross-site navigation arrives without the SameSite=Strict cookie. The page itself
        // needs none; its same-origin API calls carry the cookie and do all the checking.
        return page(req);
      }
      case CALLBACK_PATH:
        // Same as the consent page: the code is exchanged by a same-origin call from the page.
        allow(req, "GET", "HEAD");
        return page(req);
      case "/oauth/register":
        allow(req, "POST");
        return oauth(async () => Response.json(g.oauth.register(await readJson(req, 16_000), ip), { status: 201 }));
      case "/oauth/token":
        allow(req, "POST");
        return oauth(async () => Response.json(await g.oauth.token(req, await readForm(req), self, ip), { headers: { pragma: "no-cache" } }));
      case "/oauth/revoke":
        allow(req, "POST");
        return oauth(async () => {
          await g.oauth.revoke(req, await readForm(req), ip);
          return new Response(null, { status: 200 });
        });
      case "/api/owner/link": {
        allow(req, "POST");
        // Called by programs. A browser on another site has no business here.
        const from = req.headers.get("origin");
        if (from !== null && from !== self) throw new HttpError(403, "forbidden", "Cross-origin requests are not allowed.");
        // Only the owner key in the body counts. Machine, agent and OAuth tokens are refused outright.
        if (req.headers.has("authorization")) throw new HttpError(401, "unauthorized", "Send the owner key in the body, without an Authorization header.");
        return Response.json(await g.account.mintLink(await readJson(req, 4000), ip, self));
      }
      case "/api/pair/start":
        allow(req, "POST");
        return Response.json(await g.startPairing(await readJson(req), ip, self, legacy(req)));
      case "/api/pair/poll":
        allow(req, "POST");
        return Response.json(await g.pollPairing(await readJson(req), ip));
      case "/api/machine": {
        allow(req, "GET");
        const { control, machine } = await g.authMachine(req);
        return Response.json(await g.machineInfo(control, machine, self, legacy(req)));
      }
      case "/api/machine/agents": {
        allow(req, "POST");
        const { machine } = await g.authMachine(req);
        return Response.json(await g.requestAgent(machine, await readJson(req), self));
      }
      case "/api/machine/agents/claim": {
        allow(req, "POST");
        const { machine } = await g.authMachine(req);
        return Response.json(await g.claimAgent(machine, await readJson(req)));
      }
      case "/api/machine/revoke": {
        allow(req, "POST");
        const { machine } = await g.authMachine(req);
        await g.revokeMachine(machine.id);
        return Response.json({ revoked: true });
      }
      case "/assets/app.js":
        allow(req, "GET", "HEAD");
        return new Response(assets.js, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    }
    const file = asset(pathname, assets);
    if (file) {
      allow(req, "GET", "HEAD");
      return file;
    }
    if (pathname.startsWith("/api/admin/")) {
      let parts: string[];
      try {
        parts = pathname.slice(11).split("/").map(decodeURIComponent);
      } catch {
        throw bad("Invalid path.");
      }
      return adminRoute(req, parts, ip, self);
    }
    if (PAGES.test(pathname)) {
      allow(req, "GET", "HEAD");
      if (options.mcpOrigin && self === options.mcpOrigin) return redirect(`${g.origin}${pathname}${search}`);
      return page(req);
    }
    throw notFound();
  }

  return {
    gateway: g,
    async handle(req, ip = "local") {
      try {
        return finish(await route(req, ip), secure);
      } catch (e) {
        if (e instanceof HttpError) return finish(errorResponse(e), secure);
        // Only the error class is logged; messages could carry request data.
        console.error(`gateway: request failed (${e instanceof Error ? e.constructor.name : "unknown"})`);
        return finish(errorResponse(new HttpError(500, "internal", "Something went wrong in the gateway.")), secure);
      }
    },
  };
}
