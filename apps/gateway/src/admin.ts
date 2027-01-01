import { builtin } from "./builtin";
import { CATALOG, type CatalogEntry } from "./catalog";
import { ConnectFailure } from "./connect";
import { Connectors } from "./connectors";
import { randomId, sha256 } from "./crypto";
import { CLAIM_TTL, REQUEST_TTL, type Gateway } from "./gateway";
import { oauthHttp } from "./grants";
import {
  ACCESS, AGENTS, APPROVAL_RULES, CLASSES, MAX, MODES,
  type AgentGrant, type AgentId, type Auth, type Connector, type Control, type Grant, type OAuthAuth, type Profile, type Tool, type ToolCache, type ToolClass,
} from "./model";
import { checkUrl } from "./net";
import { live, redirectLabel } from "./oauth";
import { classify, limitable, parseGrants, suggestRead } from "./policy";
import { cleanScopes, detect } from "./upstream-oauth";
import { HttpError, bad, isObj, canonical, bool, iso, notFound, obj, oneOf, setOwn, str, type Json } from "./util";

// Revisions derive from content, so indirect edits (like removing a connector) change them too.
const revOf = (v: unknown) => sha256(canonical(v)).slice(0, 20);
const profileRev = (p: Profile) => revOf(p);
const agentRev = (a: AgentGrant) => revOf([a.profile, a.enabled, a.overrides]);
const connectorRev = (c: Connector) => revOf([c.name, c.disabled, c.approval, c.classes, c.gen ?? ""]);
const profileView = (p: Profile) => ({ ...p, rev: profileRev(p) });

function expectRev(body: Json, current: string) {
  if (typeof body.rev !== "string") throw bad("A revision (rev) is required.");
  if (body.rev !== current)
    throw new HttpError(409, "stale", "This was changed somewhere else, so your edit wasn't saved. The latest version is now shown. Check it and try again.");
}

/** Overrides were written against one profile; without it they could widen access. */
function leaveProfile(a: AgentGrant, next: string | null) {
  if (a.profile !== null && a.profile !== next) a.overrides = {};
  a.profile = next;
}

function authView(a: Auth) {
  if (a.kind === "bearer") return { kind: "bearer" };
  if (a.kind === "oauth") return { kind: "oauth", scopes: a.scopes, ...(a.clientId ? { clientId: a.clientId, hasSecret: !!a.sealedSecret } : {}) };
  return a;
}

function connectorView(c: Connector, t: ToolCache) {
  return {
    rev: connectorRev(c),
    id: c.id, name: c.name, catalog: c.catalog, url: c.displayUrl, disabled: c.disabled, approval: c.approval,
    auth: authView(c.auth),
    status: Connectors.status(c, t), error: t.error, tools: t.tools?.length ?? null,
    checkedAt: t.checkedAt ? iso(t.checkedAt) : null,
    builtin: c.builtin ?? null,
    signingIn: !!c.reauth,
    readOnlyFallback: !!t.fallback,
    readTools: (t.tools ?? []).filter((x) => classify(x, c.classes) === "read").length,
    suggested: (t.tools ?? []).filter((x) => suggestRead(x, c.classes)).length,
  };
}

/** Custom URLs sometimes embed keys, so only the host and harmless path parts are shown. */
function displayUrl(u: URL) {
  const path = u.pathname.split("/").map((p) => (p.length > 20 || /\d.*\d.*\d.*\d/.test(p) && p.length > 10 ? "…" : p)).join("/");
  return u.origin + path + (u.search ? "?…" : "");
}

function parseOAuth(g: Gateway, a: Json, uid: string, prev?: Auth, entry?: CatalogEntry | null): OAuthAuth {
  const old = prev?.kind === "oauth" ? prev : undefined;
  const given = (v: unknown) => v !== undefined && v !== null && v !== "";
  let list = a.scopes ?? old?.scopes ?? [];
  if (!Array.isArray(list) || list.length > 100) throw bad("Scopes must be a list of up to 100.");
  const scopes = [...new Set((list as unknown[]).map((x) => str(x, "Scope", 300)))];
  if (cleanScopes(scopes).length !== scopes.length) throw bad("A scope contains invalid characters.");
  list = scopes.length ? scopes : (entry?.builtin?.scopes.user?.[0]?.scopes ?? []);
  const out: OAuthAuth = { kind: "oauth", scopes: list as string[] };
  const clientId = given(a.clientId) ? str(a.clientId, "Client ID", 1000) : a.clientId === null ? undefined : old?.clientId;
  if (given(a.clientSecret) && !clientId) throw bad("Enter the client ID that belongs to this secret.");
  if (!clientId && entry?.oauth?.manual) throw new HttpError(400, "needs_client", `${entry.name} needs a client ID of your own OAuth app.`);
  if (clientId) {
    out.clientId = clientId;
    if (given(a.clientSecret)) {
      const secret = str(a.clientSecret, "Client secret", 4000);
      if (!/^[\x21-\x7e]+$/.test(secret)) throw bad("The client secret contains invalid characters.");
      out.sealedSecret = g.keys.encrypt(secret, `client:${uid}`);
    } else if (old?.clientId === clientId && old.sealedSecret) out.sealedSecret = old.sealedSecret;
    if (entry?.builtin && !out.sealedSecret) throw bad(`${entry.name} needs the client secret too.`);
    if (old?.clientId === clientId && old.issuer && !given(a.clientSecret)) out.issuer = old.issuer;
  }
  if (old && canonical([old.scopes, old.clientId, old.sealedSecret]) === canonical([out.scopes, out.clientId, out.sealedSecret])) return old;
  return out;
}

function parseAuth(g: Gateway, raw: unknown, uid: string, prev?: Auth, entry?: CatalogEntry | null): Auth {
  const a = obj(raw, "Auth");
  const kind = oneOf(a.kind, ["none", "bearer", "vercel-connect", "oauth"] as const, "Auth kind");
  const b = entry?.builtin;
  if (b && !entry.auth.includes(kind)) {
    const names = entry.auth.filter((k) => !(g.o.noConnect && k === "vercel-connect")).map((k) => (k === "oauth" ? "OAuth sign-in" : k === "bearer" ? "an API key" : "Vercel Connect"));
    throw bad(`${entry.name} needs ${names.join(" or ")}.`);
  }
  if (kind === "oauth") return parseOAuth(g, a, uid, prev, entry);
  if (kind === "vercel-connect" && g.o.noConnect && prev?.kind !== "vercel-connect") throw bad("Vercel Connect is available only when the gateway runs on Vercel.");
  if (kind === "none") return { kind };
  if (kind === "bearer") {
    if ((a.token === undefined || a.token === "") && prev?.kind === "bearer") return prev;
    const token = str(a.token, "API key", 8000).replace(/^Bearer\s+/i, "");
    if (!/^[\x21-\x7e]+$/.test(token)) throw bad("The API key contains invalid characters.");
    return { kind, sealed: g.keys.encrypt(token, `bearer:${uid}`) };
  }
  const connector = str(a.connector, "Vercel Connect connector", 200);
  if (!/^[\w.\-/:]+$/.test(connector)) throw bad("Enter a Vercel Connect connector ID such as mcp.linear.app/linear.");
  const subject = oneOf(a.subject ?? b?.subjects[0] ?? "user", b?.subjects ?? (["user", "app"] as const), "Subject");
  let list = a.scopes ?? [];
  if (!Array.isArray(list) || list.length > 50) throw bad("Scopes must be a list of up to 50.");
  // Vercel's defaults for these services don't cover the tools.
  if (!list.length) list = b?.scopes[subject]?.[0]?.scopes ?? [];
  return { kind, connector, subject, scopes: [...new Set((list as unknown[]).map((x) => str(x, "Scope", 200)))] };
}

const findConnector = (c: Control, id: string) => c.connectors.find((x) => x.id === id) ?? raise("Unknown connector.");
const findProfile = (c: Control, id: string) => c.profiles.find((x) => x.id === id) ?? raise("Unknown profile.");
function raise(m: string): never {
  throw notFound(m);
}
const known = (c: Control) => new Set(c.connectors.map((x) => x.id));
function profileRef(c: Control, v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  return findProfile(c, str(v, "Profile")).id;
}
function profileName(c: Control, v: unknown, self?: string) {
  const name = str(v, "Name", 40);
  if (c.profiles.some((p) => p.id !== self && p.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, "conflict", "A profile with that name exists.");
  return name;
}
const grantsOf = (c: Control): AgentGrant[] => [...c.machines.flatMap((m) => Object.values(m.agents)), ...(c.clients ?? [])];

/** Arguments a limit on this tool can apply to. */
function limitNames(c: Connector, t: Tool) {
  const rules = Connectors.rules(c, t.name);
  const declared = isObj(t.inputSchema.properties) ? Object.keys(t.inputSchema.properties).slice(0, 50) : [];
  const extra = Object.keys(builtin(c.builtin)?.tools.find((d) => d.name === t.name)?.limits ?? {});
  return [...new Set([...declared, ...extra])].filter((n) => limitable({ [n]: [] }, t.inputSchema, rules));
}

const view = async (g: Gateway, c: Connector) => connectorView(c, await g.connectors.cached(c));

const SELF_HOSTED = CATALOG.map((e) => ({ ...e, auth: e.auth.filter((k) => k !== "vercel-connect") })).filter((e) => e.auth.length);

async function detected(g: Gateway, url: string) {
  g.limiter.soft("detect", "owner", 30, 60_000);
  try {
    return await detect(g.o.transport, url);
  } catch (e) {
    throw oauthHttp(e);
  }
}

/** `session` identifies the owner's browser session. */
export async function admin(g: Gateway, method: string, path: string[], body: Json, origin = g.origin, session = "internal"): Promise<unknown> {
  const [area, id = "", sub, subId = "", action] = path;
  const route = `${method} ${[area, id && ":id", sub, subId && ":sub", action].filter(Boolean).join("/")}`;

  switch (route) {
    case "GET state": {
      // The session check of this same request has just read control state.
      const [c, approvals] = await Promise.all([g.control.recent().then((r) => r.value), g.approvals.list()]);
      const now = g.now();
      return {
        origin: g.o.mcpOrigin ?? origin,
        vercel: g.o.vercel ?? { project: null, team: null },
        connect: !g.o.noConnect,
        callback: g.grants.callback(origin),
        signIn: { password: !!g.o.password, ownerKey: !!g.o.adminPassword },
        agents: AGENTS,
        account: g.account.summary(c),
        catalog: g.o.noConnect ? SELF_HOSTED : CATALOG,
        connectors: await Promise.all(c.connectors.map((x) => view(g, x))),
        profiles: c.profiles.map(profileView),
        machines: c.machines.filter((m) => !m.revokedAt).map((m) => ({
          id: m.id, name: m.name, platform: m.platform, createdAt: m.createdAt,
          agents: AGENTS.filter((a) => m.agents[a]).map((a) => ({ agent: a, profile: m.agents[a]!.profile, enabled: m.agents[a]!.enabled, overrides: m.agents[a]!.overrides, rev: agentRev(m.agents[a]!) })),
        })),
        clients: (c.clients ?? []).filter((x) => x.code.used && live(x, now)).map((x) => ({
          id: x.id, name: x.name, verified: x.verified, redirect: redirectLabel(x.redirect), createdAt: x.createdAt,
          agent: "oauth", profile: x.profile, enabled: true, overrides: x.overrides, rev: agentRev(x),
        })),
        requests: c.machines.filter((m) => !m.revokedAt).flatMap((m) => AGENTS.flatMap((a) => {
          const r = g.request(m, a);
          if (!r || r.status === "denied") return [];
          const prev = m.agents[a];
          return [{ id: r.id, machineId: m.id, machine: m.name, agent: a, status: r.status, profile: r.profile, previous: prev ? (prev.enabled ? "active" : "revoked") : null, previousProfile: prev?.profile ?? null, createdAt: iso(r.createdAt), expiresAt: iso(r.expiresAt) }];
        })),
        pairings: c.pairings.filter((p) => p.status === "pending" && p.expiresAt > now).map((p) => ({
          id: p.id, code: p.code, machine: p.machine, platform: p.platform, createdAt: iso(p.createdAt), expiresAt: iso(p.expiresAt),
        })),
        approvals: approvals.slice().reverse().map((a) => ({
          id: a.id, machine: a.machine, agent: a.agent, connector: a.connector, connectorName: a.connectorName, tool: a.tool,
          toolClass: a.toolClass, status: a.status, args: g.approvals.args(a), createdAt: iso(a.createdAt), expiresAt: iso(a.expiresAt),
        })),
      };
    }

    case "POST detect":
      return detected(g, checkUrl(str(body.url, "URL", 2000)).href);

    case "POST callback": {
      const conn = await g.grants.finish(body.query, origin, session);
      return connectorView(conn, await g.connectors.refresh(conn));
    }

    case "POST connectors": {
      const entry = body.catalog ? CATALOG.find((e) => e.id === body.catalog) ?? raise("Unknown catalog entry.") : null;
      const url = checkUrl(entry?.url ?? str(body.url, "URL", 2000));
      const name = str(body.name ?? entry?.name ?? url.hostname.replace(/^(mcp|api|www)\./, ""), "Name", 60);
      const uid = randomId("c");
      const initial = Object.entries(obj(body.grants ?? {}, "Grants")).map(([p, v]) => [p, oneOf(v, ACCESS, "Access")] as const);
      let wanted = body.auth;
      if (wanted === undefined || (isObj(wanted) && wanted.kind === "auto")) {
        if (entry) wanted = { kind: entry.auth.find((k) => !(g.o.noConnect && k === "vercel-connect")) };
        else {
          const d = await detected(g, url.href);
          if (d.kind === "bearer") throw new HttpError(400, "needs_key", d.note ?? "This server asks for an API key.");
          if (d.manual) throw new HttpError(400, "needs_client", "This server doesn't register apps automatically. Enter a client ID from the provider.");
          wanted = { kind: d.kind };
        }
      }
      const auth = parseAuth(g, wanted, uid, undefined, entry);
      const createdAt = iso(g.now());
      const draft = (cid: string): Connector => {
        const conn: Connector = {
          id: cid, uid, name, catalog: entry?.id ?? null, sealedUrl: g.keys.encrypt(url.href, `url:${uid}`),
          displayUrl: entry?.url ?? displayUrl(url), auth, disabled: false, approval: null, classes: Object.fromEntries((entry?.readOnly ?? []).map((n) => [n, "read" as const])), createdAt,
        };
        if (entry?.builtin) conn.builtin = entry.builtin.service;
        return conn;
      };
      // With `signin`, a connector is stored only once its sign-in can start.
      const flow = auth.kind === "oauth" && body.signin === true ? await g.grants.prepare(draft(""), origin, session) : null;
      const base = entry?.id ?? (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "") || "custom");
      const created = await g.control.update((c) => {
        if (c.connectors.length >= MAX.connectors) throw bad(`At most ${MAX.connectors} connectors are supported.`);
        let cid = base;
        for (let n = 2; c.connectors.some((x) => x.id === cid); n++) cid = `${base}-${n}`;
        const conn = draft(cid);
        if (flow) {
          conn.gen = randomId("g");
          conn.reauth = { id: flow.id, at: g.now(), flow: flow.flow };
        }
        for (const [p, access] of initial) {
          const prof = findProfile(c, p);
          if (access !== "none") setOwn<Grant>(prof.grants, cid, { access });
        }
        c.connectors.push(conn);
        return conn;
      });
      const made = connectorView(created, await g.connectors.refresh(created));
      return flow ? { ...made, signinUrl: flow.url } : made;
    }

    case "PATCH connectors/:id": {
      const { conn, old } = await g.control.update((c) => {
        const conn = findConnector(c, id);
        expectRev(body, connectorRev(conn));
        if (body.name !== undefined) conn.name = str(body.name, "Name", 60);
        if (body.disabled !== undefined) conn.disabled = bool(body.disabled, "disabled");
        if (body.approval !== undefined) conn.approval = body.approval === null ? null : oneOf(body.approval, APPROVAL_RULES, "Approval rule");
        if (body.classes !== undefined) {
          const entries = Object.entries(obj(body.classes, "Classes"));
          if (entries.length > MAX.toolRules) throw bad("Too many tool classifications.");
          conn.classes = {};
          for (const [k, v] of entries) setOwn<ToolClass>(conn.classes, str(k, "Tool", 128), oneOf(v, CLASSES, "Class"));
        }
        let old: Connector | null = null;
        if (body.auth !== undefined) {
          const auth = parseAuth(g, body.auth, conn.uid, conn.auth, CATALOG.find((e) => e.id === conn.catalog));
          if (canonical(auth) !== canonical(conn.auth)) {
            old = { ...conn };
            conn.auth = auth;
            // Invalidates approvals and cached tools at once; cleanup below is only tidying.
            conn.gen = randomId("g");
            delete conn.reauth;
          }
        }
        return { conn, old };
      });
      if (old) {
        await Promise.allSettled([g.connectors.drop(old), g.grants.drop(old), g.approvals.purge((a) => a.connector === id)]);
        return connectorView(conn, await g.connectors.refresh(conn));
      }
      return view(g, conn);
    }

    case "DELETE connectors/:id": {
      const conn = await g.control.update((c) => {
        const conn = findConnector(c, id);
        c.connectors = c.connectors.filter((x) => x !== conn);
        for (const p of c.profiles) delete p.grants[id];
        for (const a of grantsOf(c)) delete a.overrides[id];
        return conn;
      });
      await Promise.allSettled([g.connectors.drop(conn), g.grants.drop(conn), g.approvals.purge((a) => a.connector === id)]);
      return { ok: true };
    }

    case "POST connectors/:id/refresh": {
      const found = findConnector(await g.control.read(), id);
      // Returning from sign-in, or checking by hand, ends it.
      const conn = await g.finishReauth(found, typeof body.signin === "string" ? body.signin : undefined);
      return connectorView(conn, await g.connectors.refresh(conn));
    }

    case "POST connectors/:id/authorize": {
      const conn = findConnector(await g.control.read(), id);
      if (conn.auth.kind === "oauth") {
        const flow = await g.grants.prepare(conn, origin, session);
        await g.grants.begin(conn, flow);
        return { url: flow.url };
      }
      if (conn.auth.kind !== "vercel-connect" || conn.auth.subject !== "user") throw bad("This connector has no sign-in.");
      let url: string;
      const signin = randomId("s");
      try {
        url = await g.connectors.authorize(conn, conn.auth, `${g.dashboard(origin)}/connectors?connected=${encodeURIComponent(conn.id)}&signin=${signin}`);
      } catch (e) {
        throw new HttpError(502, "connect_failed", e instanceof ConnectFailure && e.detail
          ? `Vercel Connect could not start sign-in: ${e.detail}`
          : "Vercel Connect could not start sign-in. Check that the connector is attached to this project.");
      }
      if (!url.startsWith("https://")) throw new HttpError(502, "connect_failed", "Vercel Connect returned an invalid sign-in URL.");
      // The owner may come back signed in to another account.
      await g.control.update((c) => {
        const now = findConnector(c, id);
        if (now.uid !== conn.uid) throw notFound("Unknown connector.");
        now.gen = randomId("g");
        now.reauth = { id: signin, at: g.now() };
      });
      await Promise.allSettled([g.connectors.drop(conn), g.approvals.purge((a) => a.connector === id)]);
      return { url };
    }

    case "PUT connectors/:id/access": {
      const access = oneOf(body.access, ACCESS, "Access");
      await g.control.update((c) => {
        const conn = findConnector(c, id);
        const p = findProfile(c, str(body.profile, "Profile"));
        const next: Grant = { ...(Object.hasOwn(p.grants, conn.id) ? p.grants[conn.id] : {}), access };
        if (access === "none") delete next.access;
        if (Object.keys(next).length) setOwn<Grant>(p.grants, conn.id, next);
        else delete p.grants[conn.id];
      });
      return { ok: true };
    }

    case "GET connectors/:id/tools": {
      const conn = findConnector(await g.control.read(), id);
      const t = await g.connectors.cached(conn);
      return {
        tools: (t.tools ?? []).map((x) => ({
          name: x.name, description: (x.description ?? "").slice(0, 300), auto: classify(x), class: classify(x, conn.classes),
          custom: Object.hasOwn(conn.classes, x.name),
          suggested: suggestRead(x, conn.classes),
          args: limitNames(conn, x),
        })),
      };
    }

    case "POST profiles":
      return g.control.update((c) => {
        if (c.profiles.length >= MAX.profiles) throw bad(`At most ${MAX.profiles} profiles are supported.`);
        const p = {
          id: randomId("p"), name: profileName(c, body.name), mode: oneOf(body.mode ?? "discovery", MODES, "Mode"),
          approval: oneOf(body.approval ?? "destructive", APPROVAL_RULES, "Approval rule"), grants: parseGrants(body.grants ?? {}, known(c)),
        };
        c.profiles.push(p);
        return profileView(p);
      });

    case "PATCH profiles/:id":
      return g.control.update((c) => {
        const p = findProfile(c, id);
        expectRev(body, profileRev(p));
        if (body.name !== undefined) p.name = profileName(c, body.name, id);
        if (body.mode !== undefined) p.mode = oneOf(body.mode, MODES, "Mode");
        if (body.approval !== undefined) p.approval = oneOf(body.approval, APPROVAL_RULES, "Approval rule");
        if (body.grants !== undefined) p.grants = parseGrants(body.grants, known(c));
        return profileView(p);
      });

    case "DELETE profiles/:id":
      await g.control.update((c) => {
        findProfile(c, id);
        c.profiles = c.profiles.filter((p) => p.id !== id);
        for (const a of grantsOf(c)) if (a.profile === id) leaveProfile(a, null);
        for (const m of c.machines) for (const r of Object.values(m.requests ?? {})) if (r.profile === id) r.profile = null;
        for (const p of c.pairings) for (const a of AGENTS) if (p.agents[a] === id) p.agents[a] = null;
      });
      return { ok: true };

    case "POST pairings/:id/approve":
    case "POST pairings/:id/deny":
      await g.control.update((c) => {
        const p = c.pairings.find((x) => x.id === id && x.expiresAt > g.now());
        if (!p) throw notFound("This pairing has expired.");
        if (p.status !== "pending") throw new HttpError(409, "conflict", "This pairing was already decided.");
        if (sub === "deny") {
          p.status = "denied";
          return;
        }
        const agents: Partial<Record<AgentId, string | null>> = {};
        for (const [a, prof] of Object.entries(obj(body.agents, "Agents"))) agents[oneOf(a, AGENTS, "Agent")] = profileRef(c, prof);
        if (body.machine !== undefined) p.machine = str(body.machine, "Name", 64);
        p.agents = agents;
        p.status = "approved";
      });
      return { ok: true };

    case "POST machines/:id/revoke":
      await g.revokeMachine(id);
      return { ok: true };

    case "PATCH machines/:id/agents/:sub": {
      const agent = oneOf(subId, AGENTS, "Agent");
      await g.control.update((c) => {
        const a = c.machines.find((m) => m.id === id && !m.revokedAt)?.agents[agent] ?? raise("Unknown agent.");
        if (!a.enabled) throw new HttpError(409, "conflict", "This agent was revoked. Request access again from the machine to restore it.");
        expectRev(body, agentRev(a));
        if (body.profile !== undefined) leaveProfile(a, profileRef(c, body.profile));
        if (body.overrides !== undefined) a.overrides = parseGrants(body.overrides, known(c));
      });
      return { ok: true };
    }

    case "POST machines/:id/agents/:sub/revoke":
      await g.revokeAgent(id, oneOf(subId, AGENTS, "Agent"));
      return { ok: true };

    case "POST machines/:id/agents/:sub/approve":
    case "POST machines/:id/agents/:sub/deny": {
      const agent = oneOf(subId, AGENTS, "Agent");
      await g.control.update((c) => {
        const m = c.machines.find((x) => x.id === id && !x.revokedAt) ?? raise("Unknown machine.");
        const r = g.request(m, agent);
        if (!r || r.id !== body.request) throw notFound("This request has expired.");
        if (r.status !== "pending" && !(r.status === "approved" && action === "deny")) throw new HttpError(409, "conflict", "This request was already decided.");
        const yes = action === "approve";
        r.status = yes ? "approved" : "denied";
        r.profile = yes ? profileRef(c, body.profile) : null;
        r.expiresAt = g.now() + (yes ? CLAIM_TTL : REQUEST_TTL);
      });
      return { ok: true };
    }

    case "POST oauth/:id":
      if (oneOf(id, ["describe", "approve", "deny"] as const, "Action") === "describe") return g.oauth.describe(body.query, origin);
      return g.oauth.decide(body.query, body.shown, origin, id === "approve", (c) => ({
        profile: profileRef(c, body.profile), name: body.name === undefined ? undefined : str(body.name, "Name", 60),
      }));

    case "PATCH clients/:id":
      await g.control.update((c) => {
        const x = c.clients?.find((y) => y.id === id && live(y, g.now())) ?? raise("Unknown app.");
        expectRev(body, agentRev(x));
        if (body.profile !== undefined) leaveProfile(x, profileRef(c, body.profile));
        if (body.overrides !== undefined) x.overrides = parseGrants(body.overrides, known(c));
      });
      return { ok: true };
    case "POST clients/:id/revoke":
      await g.oauth.revokeById(id);
      return { ok: true };

    case "POST approvals/:id/approve":
    case "POST approvals/:id/deny":
      await g.approvals.decide(id, sub === "approve");
      return { ok: true };

    case "GET activity":
      return { items: await g.activity.list() };
    case "DELETE activity":
      await g.activity.clear();
      return { ok: true };
  }
  throw notFound();
}
