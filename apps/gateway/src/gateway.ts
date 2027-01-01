import { Account } from "./account";
import type { VercelTarget } from "./config";
import type { ConnectProvider } from "./connect";
import { CallError, ConnectorError, Connectors, genKey } from "./connectors";
import { Keys, pairingCode, passwordBindingSync, randomId, safeEqual, sha256, type ScryptCost } from "./crypto";
import {
  AGENTS, MAX, seedControl,
  type AgentGrant, type AgentId, type AgentRequest, type ArgLimits, type CallerId, type Connector, type Control, type Machine, type Outcome, type Tool, type ToolClass,
} from "./model";
import { Grants } from "./grants";
import type { Transport } from "./net";
import { OAuth, isAccessToken, live } from "./oauth";
import { brokenLimit, decide, limitable, limitsOf, mayAccess, type Subject } from "./policy";
import { ActivityLog, Approvals, RateLimiter } from "./records";
import { Doc, type Savings, type Store } from "./store";
import { UpstreamError, type Limits } from "./upstream";
import { HttpError, clip, iso, oneOf, str, type Json } from "./util";

export interface GatewayOptions {
  origin: string;
  /** When set, `origin` is the fixed dashboard origin and this host serves MCP. */
  mcpOrigin?: string;
  vercel?: VercelTarget;
  /** Other origins known to serve this gateway. */
  aliases?: string[];
  secret: string;
  adminPassword?: string;
  /** GATEWAY_PASSWORD. */
  password?: string;
  binding?: string;
  /** Hides Vercel Connect, for hosts outside Vercel. */
  noConnect?: boolean;
  savings?: Savings;
  background?: (p: Promise<void>) => void;
  store: Store;
  transport: Transport;
  connect: ConnectProvider;
  now?: () => number;
  limits?: Limits;
  /** Tests lower the cost of password hashing. */
  scrypt?: ScryptCost;
  /** Only the local dev server sets this. */
  dev?: { autoPair: boolean; authorize?: (url: string) => string };
}

export interface Caller {
  control: Control;
  machine: { id: string; name: string };
  agent: CallerId;
  grant: AgentGrant;
  subject: Subject;
}

export interface Visible {
  tool: Tool;
  approve: boolean;
  toolClass: ToolClass;
  limits: ArgLimits;
}

export const REQUEST_TTL = 3600_000;
export const CLAIM_TTL = 24 * 3600_000;
/** How long gated calls wait for an unfinished sign-in. */
export const REAUTH_TTL = 15 * 60_000;
const PAIR_BUDGET = { perIp: 10, total: 60, span: 600_000, perDay: 300 };

export const PAIR_TTL = 600;
const unauthorized = () => new HttpError(401, "unauthorized", "A valid token is required.", { "www-authenticate": "Bearer" });
const revoked = () => new HttpError(401, "revoked", "This access was revoked.", { "www-authenticate": "Bearer" });

export function bearer(req: Request): string | null {
  const m = /^Bearer +(\S{1,200})$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1]! : null;
}

export const textResult = (text: string, isError = false): Json => ({ content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) });
export const UNKNOWN_TOOL = "Unknown tool. It doesn't exist or isn't available to this agent.";

export class Gateway {
  readonly origin: string;
  readonly keys: Keys;
  readonly now: () => number;
  readonly control: Doc<Control>;
  readonly connectors: Connectors;
  readonly approvals: Approvals;
  readonly activity: ActivityLog;
  readonly limiter: RateLimiter;
  readonly oauth: OAuth;
  readonly account: Account;
  readonly grants: Grants;

  constructor(readonly o: GatewayOptions) {
    this.origin = o.origin;
    if (!o.adminPassword && !o.password) throw new Error("A password or owner key is required.");
    const binding = o.password ? (o.binding ?? passwordBindingSync(o.secret, o.adminPassword, o.password, o.scrypt)) : undefined;
    this.keys = new Keys(o.secret, o.adminPassword ?? "", binding);
    this.now = o.now ?? Date.now;
    const s = o.savings;
    this.control = new Doc(o.store, "control.json", seedControl, 1_000_000, s ? { ms: s.controlMs, now: this.now } : undefined);
    this.grants = new Grants(this);
    this.connectors = new Connectors({ store: o.store, keys: this.keys, transport: o.transport, connect: o.connect, now: this.now, limits: o.limits, savings: s, grants: this.grants });
    this.approvals = new Approvals(o.store, this.keys, this.now, s?.approvalsMs);
    this.activity = new ActivityLog(o.store, s ? { size: s.batch, ms: s.batchMs, now: this.now, background: o.background } : undefined);
    this.limiter = new RateLimiter(this.keys, this.now);
    this.oauth = new OAuth(this);
    this.account = new Account(this);
  }

  /** Where dashboard links point. Without split origins, the host that was called. */
  dashboard(self: string, legacy = false) {
    return this.o.mcpOrigin && !legacy ? this.origin : self;
  }

  // ---- Pairing ----

  async startPairing(body: Json, ip: string, origin = this.origin, legacy = false) {
    const machine = str(body.machine, "machine", 64);
    const platform = oneOf(body.platform, ["macos", "linux"] as const, "platform");
    const budget = this.o.dev?.autoPair ? null : this.limiter.budget("pair", ip, PAIR_BUDGET);
    budget?.admit();
    const id = this.keys.mint("pair_", "pair-id", 12);
    const secret = this.keys.mint("nkg_p_", `pair-secret:${id}`);
    const code = await this.control.update((c) => {
      const now = this.now();
      budget?.charge((c.pairBudget ??= {}));
      c.pairings = c.pairings.filter((p) => p.expiresAt > now);
      if (c.pairings.length >= MAX.pairings) {
        const i = c.pairings.findIndex((p) => p.status === "used" || p.status === "denied");
        if (i < 0) {
          budget?.pause(30_000);
          throw new HttpError(429, "rate_limited", "Too many pairings are waiting. Try again later.", { "retry-after": "30" });
        }
        c.pairings.splice(i, 1);
      }
      let code = pairingCode();
      while (c.pairings.some((p) => p.code === code)) code = pairingCode();
      const auto = this.o.dev?.autoPair === true;
      const profile = c.profiles[0]?.id ?? null;
      c.pairings.push({
        id, secretHash: sha256(secret), code, machine, platform, createdAt: now, expiresAt: now + PAIR_TTL * 1000,
        status: auto ? "approved" : "pending",
        agents: auto ? Object.fromEntries(AGENTS.map((a) => [a, profile])) : {},
      });
      return code;
    });
    const dash = this.dashboard(origin, legacy);
    return { pairing_id: id, poll_secret: secret, code, verify_url: `${dash}/pair?code=${code}`, dashboard_origin: dash, expires_in: PAIR_TTL, interval: 3 };
  }

  async pollPairing(body: Json, ip: string) {
    const id = str(body.pairing_id, "pairing_id", 100);
    const given = str(body.poll_secret, "poll_secret", 200);
    this.limiter.soft("poll", ip, 120, 60_000);
    if (!this.keys.genuine(id, "pair_", "pair-id") || !this.keys.genuine(given, "nkg_p_", `pair-secret:${id}`)) return { status: "expired" };
    const secret = sha256(given);
    const find = (c: Control) => {
      const p = c.pairings.find((x) => x.id === id);
      return p && safeEqual(p.secretHash, secret) && p.expiresAt > this.now() && p.status !== "used" ? p : null;
    };
    const p = find(await this.control.read());
    if (!p) return { status: "expired" };
    if (p.status !== "approved") return { status: p.status };

    // Tokens are minted here, inside the swap, so they are delivered once and never stored.
    return this.control.update((c) => {
      const p = find(c);
      if (!p || p.status !== "approved") return { status: "expired" };
      if (c.machines.filter((m) => !m.revokedAt).length >= MAX.machines)
        throw new HttpError(409, "too_many_machines", "Revoke an unused machine first.");
      const token = this.keys.mint("nkg_m_", "machine");
      const m: Machine = { id: randomId("m"), name: p.machine, platform: p.platform, hash: sha256(token), createdAt: iso(this.now()), revokedAt: null, agents: {} };
      const agents: Record<string, string> = {};
      for (const a of AGENTS) {
        if (!Object.hasOwn(p.agents, a)) continue;
        const t = this.keys.mint("nkg_a_", "agent");
        const profile = c.profiles.some((x) => x.id === p.agents[a]) ? p.agents[a]! : null;
        m.agents[a] = { hash: sha256(t), profile, enabled: true, overrides: {} };
        agents[a] = t;
      }
      c.machines.push(m);
      p.status = "used";
      return { status: "approved", machine_id: m.id, machine_token: token, agents };
    });
  }

  /** Writes out anything still held in memory. */
  flush() {
    return this.activity.flush();
  }

  // ---- Authentication ----

  /**
   * Control state for authentication: fresh, or with savings at most a few seconds old.
   * A refusal is never based on an old copy, so newly issued tokens work at once.
   */
  private async check<T>(fn: (c: Control) => T): Promise<T> {
    const { value, stale } = await this.control.recent();
    if (!stale) return fn(value);
    try {
      return fn(value);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return fn(await this.control.read());
    }
  }

  async authMachine(req: Request) {
    const t = bearer(req);
    if (!t || !this.keys.genuine(t, "nkg_m_", "machine")) throw unauthorized();
    const hash = sha256(t);
    return this.check((control) => {
      const machine = control.machines.find((m) => m.hash === hash);
      if (!machine) throw unauthorized();
      if (machine.revokedAt) throw revoked();
      return { control, machine };
    });
  }

  async authAgent(req: Request): Promise<Caller> {
    const t = bearer(req);
    if (t && isAccessToken(t)) {
      const seen = this.oauth.inspect(t);
      if (!seen) throw unauthorized();
      return this.check((control) => {
        const grant = this.oauth.find(control, seen, new URL(req.url).origin);
        if (grant === "revoked") throw revoked();
        if (!grant) throw unauthorized();
        return this.caller(control, grant.hash);
      });
    }
    if (!t || !this.keys.genuine(t, "nkg_a_", "agent")) throw unauthorized();
    return this.check((control) => this.caller(control, sha256(t)));
  }

  private caller(control: Control, hash: string): Caller {
    for (const machine of control.machines)
      for (const agent of AGENTS) {
        const grant = machine.agents[agent];
        if (grant?.hash !== hash) continue;
        if (machine.revokedAt || !grant.enabled) throw revoked();
        return { control, machine, agent, grant, subject: subjectOf(control, grant) };
      }
    const client = control.clients?.find((x) => x.hash === hash);
    if (client) {
      if (!live(client, this.now())) throw revoked();
      return { control, machine: { id: client.id, name: client.name }, agent: "oauth", grant: client, subject: subjectOf(control, client) };
    }
    throw unauthorized();
  }

  async revokeMachine(id: string) {
    await this.control.update((c) => {
      const m = c.machines.find((x) => x.id === id);
      if (!m) throw new HttpError(404, "not_found", "Unknown machine.");
      m.revokedAt ??= iso(this.now());
      delete m.requests;
      for (const g of Object.values(m.agents)) {
        g.enabled = false;
        g.overrides = {};
      }
      const old = c.machines.filter((x) => x.revokedAt);
      const drop = new Set(old.slice(0, Math.max(0, old.length - MAX.revokedMachines)));
      c.machines = c.machines.filter((x) => !drop.has(x));
    });
    await this.approvals.purge((a) => a.machineId === id);
  }

  async revokeAgent(id: string, agent: AgentId) {
    await this.control.update((c) => {
      const m = c.machines.find((x) => x.id === id);
      const g = m?.agents[agent];
      if (!g) throw new HttpError(404, "not_found", "Unknown agent.");
      g.enabled = false;
      if (m!.requests?.[agent]?.status === "approved") delete m!.requests[agent];
    });
    await this.approvals.purge((a) => a.machineId === id && a.agent === agent);
  }

  // ---- Adding or restoring one agent on a paired machine ----

  request(m: Machine, agent: AgentId): AgentRequest | null {
    const r = m.requests?.[agent];
    return r && r.expiresAt > this.now() ? r : null;
  }

  private active(c: Control, id: string) {
    const m = c.machines.find((x) => x.id === id);
    if (!m || m.revokedAt) throw revoked();
    return m;
  }

  async requestAgent(machine: Machine, body: Json, origin = this.origin) {
    const agent = oneOf(body.agent, AGENTS, "agent");
    const out = { status: "pending", approvals_url: `${this.dashboard(origin)}/approvals` };
    const waiting = (m: Machine) => ["pending", "approved"].includes(this.request(m, agent)?.status ?? "");
    if (waiting(machine)) return out;
    this.limiter.soft("agent-request", machine.id, 20, 3600_000);
    await this.control.update((c, tx) => {
      const m = this.active(c, machine.id);
      if (waiting(m)) return tx.skip();
      const now = this.now();
      const auto = this.o.dev?.autoPair === true;
      (m.requests ??= {})[agent] = {
        id: randomId("r"), status: auto ? "approved" : "pending", profile: auto ? (c.profiles[0]?.id ?? null) : null,
        createdAt: now, expiresAt: now + (auto ? CLAIM_TTL : REQUEST_TTL),
      };
    });
    return out;
  }

  async claimAgent(machine: Machine, body: Json) {
    const agent = oneOf(body.agent, AGENTS, "agent");
    this.limiter.soft("agent-claim", machine.id, 120, 60_000);
    const seen = this.request(machine, agent);
    if (seen?.status !== "approved") return { status: seen?.status ?? "none" };
    const out = await this.control.update((c, tx) => {
      const m = this.active(c, machine.id);
      const r = this.request(m, agent);
      if (r?.status !== "approved") return tx.skip(), { status: r?.status ?? "none" };
      const token = this.keys.mint("nkg_a_", "agent");
      const profile = c.profiles.some((x) => x.id === r.profile) ? r.profile : null;
      m.agents[agent] = { hash: sha256(token), profile, enabled: true, overrides: {} };
      delete m.requests![agent];
      return { status: "approved", token };
    });
    if (out.status === "approved") await this.approvals.purge((a) => a.machineId === machine.id && a.agent === agent).catch(() => {});
    return out;
  }

  /** Ends a sign-in. Everything approved while it was under way stops matching. */
  async finishReauth(conn: Connector, id?: string): Promise<Connector> {
    if (!conn.reauth || (id !== undefined && conn.reauth.id !== id)) return conn;
    const { next, old } = await this.control.update((c, tx) => {
      const now = c.connectors.find((x) => x.uid === conn.uid);
      if (!now) throw new HttpError(404, "not_found", "Unknown connector.");
      if (now.reauth?.id !== conn.reauth!.id) return tx.skip(), { next: now, old: null };
      const old = { ...now };
      delete now.reauth;
      now.gen = randomId("g");
      return { next: now, old };
    });
    if (old) await Promise.allSettled([this.connectors.drop(old), this.approvals.purge((a) => a.connector === conn.id)]);
    return next;
  }

  async machineInfo(control: Control, machine: Machine, origin = this.origin, legacy = false) {
    const dash = this.dashboard(origin, legacy);
    const having = (s: AgentRequest["status"]) => AGENTS.filter((a) => this.request(machine, a)?.status === s);
    const [caches, approvals] = await Promise.all([
      Promise.all(control.connectors.map((c) => this.connectors.cached(c))),
      this.approvals.glance(),
    ]);
    return {
      machine: { id: machine.id, name: machine.name },
      dashboard_url: `${dash}/`,
      approvals_url: `${dash}/approvals`,
      pending_approvals: approvals.filter((a) => a.status === "pending" && a.machineId === machine.id).length,
      agents: AGENTS.filter((a) => machine.agents[a]).map((a) => {
        const g = machine.agents[a]!;
        const s = subjectOf(control, g);
        let tools: number | null = 0;
        if (g.enabled)
          for (const [i, c] of control.connectors.entries()) {
            if (!mayAccess(s, c)) continue;
            const list = caches[i]!.tools;
            if (!list) {
              tools = null;
              break;
            }
            const limits = limitsOf(s, c.id);
            tools += list.filter((t) => decide(s, c, t).allowed && limitable(limits, t.inputSchema, Connectors.rules(c, t.name))).length;
          }
        return { agent: a, profile: s.profile?.name ?? null, enabled: g.enabled, tools };
      }),
      pending_agents: having("pending"),
      claimable_agents: having("approved"),
      connectors: control.connectors.map((c, i) => ({
        id: c.id, name: c.name, status: Connectors.status(c, caches[i]!), tools: caches[i]!.tools?.length ?? null,
      })),
    };
  }

  // ---- Enforcement: the single path for both discovery and direct mode ----

  async visible(caller: Caller, c: Connector): Promise<{ status: string; tools: Visible[]; known: boolean }> {
    if (!mayAccess(caller.subject, c)) return { status: "error", tools: [], known: true };
    const cache = await this.connectors.tools(c);
    const tools: Visible[] = [];
    const limits = limitsOf(caller.subject, c.id);
    for (const tool of cache.tools ?? []) {
      const d = decide(caller.subject, c, tool);
      if (d.allowed && limitable(limits, tool.inputSchema, Connectors.rules(c, tool.name))) tools.push({ tool, approve: d.approve, toolClass: d.toolClass, limits });
    }
    return { status: cache.status, tools, known: cache.tools !== null };
  }

  reachable(caller: Caller) {
    return caller.control.connectors.filter((c) => mayAccess(caller.subject, c));
  }

  /** `null` means unknown or hidden; callers must not tell the two apart. */
  async find(caller: Caller, connector: string, tool: string): Promise<{ c: Connector; v: Visible } | { unavailable: Connector } | null> {
    const c = caller.control.connectors.find((x) => x.id === connector);
    if (!c || !mayAccess(caller.subject, c)) return null;
    const { tools, known } = await this.visible(caller, c);
    if (!known) return { unavailable: c };
    const v = tools.find((x) => x.tool.name === tool);
    return v ? { c, v } : null;
  }

  /** Records only names the gateway knows, never arbitrary caller input. */
  async deny(caller: Caller, connector: string, tool: string, start = this.now()): Promise<null> {
    const c = caller.control.connectors.find((x) => x.id === connector);
    const known = c && (await this.connectors.cached(c)).tools?.some((t) => t.name === tool);
    await this.activity.add({
      time: iso(start), machineId: caller.machine.id, machine: caller.machine.name, agent: caller.agent,
      connector: c?.id ?? "(unknown)", tool: known ? tool : "(unknown)", outcome: "denied", durationMs: Math.max(0, this.now() - start),
    });
    return null;
  }

  async invoke(caller: Caller, connector: string, tool: string, args: Json): Promise<Json | null> {
    const start = this.now();
    const log = (outcome: Outcome, conn: string, name: string) =>
      this.activity.add({
        time: iso(start), machineId: caller.machine.id, machine: caller.machine.name, agent: caller.agent,
        connector: conn, tool: name, outcome, durationMs: Math.max(0, this.now() - start),
      });
    const denied = () => this.deny(caller, connector, tool, start);

    const hit = await this.find(caller, connector, tool);
    if (!hit) return denied();
    if ("unavailable" in hit) {
      await log("error", hit.unavailable.id, "(unknown)");
      return textResult(unavailableText(hit.unavailable), true);
    }
    let { c } = hit;
    let limits = hit.v.limits;
    const limited = async () => {
      const b = brokenLimit(limits, args, hit.v.tool.inputSchema, Connectors.rules(c, tool));
      if (!b) return null;
      await log("denied", c.id, tool);
      const name = clip(b.name, 128);
      if (b.why === "extra") return textResult(`Blocked by the gateway: ${tool} doesn't accept the argument "${name}".`, true);
      if (b.why === "unsupported") return textResult(`Blocked by the gateway: ${tool} can't be held to the limit on "${name}".`, true);
      const allowed = b.allowed.slice(0, 10).join(", ") + (b.allowed.length > 10 ? ", …" : "");
      return textResult(`Blocked by the gateway: ${b.why === "missing" ? `the argument "${name}" is required` : `that value of "${name}" isn't allowed`} for this agent on ${c.name}. Allowed: ${allowed}.`, true);
    };
    const fail = async (e: unknown) => {
      await log("error", c.id, tool);
      if (e instanceof ConnectorError) return textResult(`${c.name} is unavailable. ${e.status === "needs_auth" ? "Ask the owner to reconnect it in the gateway dashboard." : e.forAgents}`, true);
      if (e instanceof CallError) return textResult(`${e.message} The call may or may not have run.`, true);
      if (e instanceof UpstreamError) return textResult(`${c.name} rejected the call${e.status !== undefined ? ` (code ${e.status})` : ""}. Check the arguments.`, true);
      if (e instanceof HttpError) return textResult(e.message, true);
      console.error("gateway: tool call failed");
      return textResult("The gateway could not complete this call.", true);
    };

    try {
      const blocked = await limited();
      if (blocked) return blocked;
      if ((await this.connectors.cached(c)).status === "needs_auth") return await fail(new ConnectorError("needs_auth", ""));
      if (hit.v.approve) {
        if (c.reauth) {
          if (this.now() - c.reauth.at < REAUTH_TTL) {
            await log("error", c.id, tool);
            return textResult(`The owner is signing in to ${c.name} again. Try again once that is finished.`, true);
          }
          c = await this.finishReauth(c);
        }
        await this.connectors.prepare(c);
        const gate = await this.approvals.gate({
          machineId: caller.machine.id, machine: caller.machine.name, agent: caller.agent, connector: c.id, connectorName: c.name,
          connectorUid: c.uid, connectorGen: genKey(c), tokenHash: caller.grant.hash, tool, toolClass: hit.v.toolClass, args,
        });
        if (gate !== "granted") {
          await log(gate === "pending" ? "approval_required" : gate === "denied" ? "approval_denied" : "denied", c.id, tool);
          const text = {
            pending: `Approval required. Ask the user to approve this call at ${this.origin}/approvals, then retry the same call with exactly the same arguments. The request expires in 10 minutes.`,
            denied: "The user denied this call. Don't retry it.",
            too_large: "This call needs approval, but its arguments are too large to review.",
            too_many: `Too many approvals are waiting. Ask the user to review them at ${this.origin}/approvals.`,
          }[gate];
          return textResult(text, true);
        }
        // Re-check access after spending the approval.
        const fresh = this.caller(await this.control.read(), caller.grant.hash);
        const now = fresh.control.connectors.find((x) => x.uid === c.uid);
        if (!now || !decide(fresh.subject, now, hit.v.tool).allowed) return await denied();
        limits = limitsOf(fresh.subject, now.id);
        const late = await limited();
        if (late) return late;
        if (genKey(now) !== genKey(c)) {
          await log("error", c.id, tool);
          return textResult(`The credentials of ${c.name} changed. Retry the call to request a new approval.`, true);
        }
      }
      const result = await this.connectors.call(c, tool, args, caller.grant.hash, limits);
      await log(result.isError ? "tool_error" : "ok", c.id, tool);
      return result;
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) throw e;
      return fail(e);
    }
  }
}

export const unavailableText = (c: Connector) => `${c.name} is unavailable right now. Ask the owner to check it in the gateway dashboard.`;

export function subjectOf(control: Control, g: AgentGrant): Subject {
  return { profile: control.profiles.find((p) => p.id === g.profile) ?? null, overrides: g.overrides };
}
