import { randomId, type Keys } from "./crypto";
import { MAX, type Activity, type Approval, type Window } from "./model";
import { Doc, type Store } from "./store";
import { HttpError, canonical, type Json } from "./util";

export const APPROVAL_TTL = 10 * 60_000;

export type ApprovalRequest = Pick<Approval, "machineId" | "machine" | "agent" | "connector" | "connectorName" | "tool" | "toolClass"> & {
  tokenHash: string;
  connectorUid: string;
  connectorGen: string;
  args: Json;
};
export type Gate = "granted" | "pending" | "denied" | "too_large" | "too_many";

export class Approvals {
  private doc: Doc<{ items: Approval[] }>;
  constructor(store: Store, private keys: Keys, private now: () => number, cacheMs = 0) {
    this.doc = new Doc(store, "approvals.json", () => ({ items: [] }), 2_500_000, cacheMs ? { ms: cacheMs, now } : undefined);
  }

  /** For counts shown to machines only. Decisions always read fresh. */
  async glance(): Promise<Approval[]> {
    const { value, stale } = await this.doc.recent();
    const now = this.now();
    if (value.items.every((a) => a.expiresAt > now)) return value.items;
    return stale ? value.items.filter((a) => a.expiresAt > now) : this.list();
  }

  /** Consumes a matching approval atomically, or files a request for one. */
  async gate(r: ApprovalRequest): Promise<Gate> {
    const args = canonical(r.args);
    if (Buffer.byteLength(args) > MAX.approvalArgs) return "too_large";
    const binding = this.keys.digest("approval", canonical([r.tokenHash, r.connector, r.connectorUid, r.connectorGen, r.tool, args]));
    return this.doc.update<Gate>((d, tx) => {
      const now = this.now();
      d.items = d.items.filter((a) => a.expiresAt > now);
      const found = d.items.find((a) => a.binding === binding && a.status !== "used");
      if (found?.status === "approved") {
        found.status = "used";
        return "granted";
      }
      if (found) {
        tx.skip();
        return found.status === "denied" ? "denied" : "pending";
      }
      const mine = d.items.filter((a) => a.status === "pending" && a.machineId === r.machineId && a.agent === r.agent);
      if (mine.length >= MAX.pendingPerAgent) {
        tx.skip();
        return "too_many";
      }
      if (d.items.length >= MAX.approvals) {
        const i = d.items.findIndex((a) => a.status !== "pending" && a.status !== "approved");
        if (i < 0) {
          tx.skip();
          return "too_many";
        }
        d.items.splice(i, 1);
      }
      const id = randomId("apr");
      d.items.push({
        id, binding, machineId: r.machineId, machine: r.machine, agent: r.agent, connector: r.connector,
        connectorName: r.connectorName, tool: r.tool, toolClass: r.toolClass,
        sealedArgs: this.keys.encrypt(args, `approval:${id}`), status: "pending", createdAt: now, expiresAt: now + APPROVAL_TTL,
      });
      return "pending";
    });
  }

  /** Live approvals. Expired ones, and their arguments, are erased on sight. */
  async list(): Promise<Approval[]> {
    const now = this.now();
    const { items } = await this.doc.read();
    if (items.every((a) => a.expiresAt > now)) return items;
    return this.doc.update((d) => (d.items = d.items.filter((a) => a.expiresAt > this.now())));
  }

  args(a: Approval): unknown {
    if (a.status !== "pending" || !a.sealedArgs) return null;
    try {
      return JSON.parse(this.keys.decrypt(a.sealedArgs, `approval:${a.id}`));
    } catch {
      return null;
    }
  }

  async decide(id: string, approve: boolean) {
    await this.doc.update((d) => {
      const now = this.now();
      d.items = d.items.filter((a) => a.expiresAt > now);
      const a = d.items.find((x) => x.id === id);
      if (!a) throw new HttpError(404, "not_found", "This request has expired.");
      if (a.status !== "pending") throw new HttpError(409, "conflict", "This request was already decided.");
      a.status = approve ? "approved" : "denied";
      a.sealedArgs = null;
      a.expiresAt = now + APPROVAL_TTL;
    });
  }

  async purge(match: (a: Approval) => boolean) {
    await this.doc.update((d, tx) => {
      const keep = d.items.filter((a) => !match(a));
      if (keep.length === d.items.length) tx.skip();
      d.items = keep;
    });
  }
}

export interface Batching {
  size: number;
  ms: number;
  now: () => number;
  /** Keeps a serverless instance alive while a batch waits. */
  background?: (p: Promise<void>) => void;
}

export class ActivityLog {
  private doc: Doc<{ items: Activity[] }>;
  private queue: Activity[] = [];
  private flushing: Promise<void> | null = null;
  private wroteAt = -Infinity;
  private timer: { id: ReturnType<typeof setTimeout>; done: () => void } | null = null;
  constructor(store: Store, private batching?: Batching) {
    this.doc = new Doc(store, "activity.json", () => ({ items: [] }), 600_000);
  }

  /**
   * Best effort: concurrent entries in one instance share a write. With batching, the first
   * entry after a quiet spell is written at once and later ones wait for a full batch.
   */
  async add(e: Activity) {
    const { time, machineId, machine, agent, connector, tool, outcome, durationMs } = e;
    this.queue.push({ time, machineId, machine, agent, connector, tool, outcome, durationMs });
    const b = this.batching;
    if (b) {
      const since = b.now() - this.wroteAt;
      if (this.queue.length < b.size && (since < b.ms || this.flushing)) {
        if (!this.timer) {
          let done!: () => void;
          const waiting = new Promise<void>((r) => (done = r));
          const id = setTimeout(() => void this.flush(), Math.max(1000, b.ms - since));
          id.unref?.();
          this.timer = { id, done };
          b.background?.(waiting);
        }
        return;
      }
    }
    await this.flush();
  }

  async flush() {
    if (this.timer) {
      clearTimeout(this.timer.id);
      const { done } = this.timer;
      this.timer = null;
      void this.write().finally(done);
    }
    await this.write();
  }

  private async write() {
    while (this.queue.length) {
      this.flushing ??= (async () => {
        await null;
        const batch = this.queue.splice(0);
        if (this.batching) this.wroteAt = this.batching.now();
        try {
          await this.doc.update((d) => {
            const all = [...d.items, ...batch];
            // Batches from several instances can arrive out of order.
            if (this.batching) all.sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0));
            d.items = all.slice(-MAX.activity);
          });
        } catch {
          console.error("gateway: could not record activity");
        } finally {
          this.flushing = null;
        }
      })();
      await this.flushing;
    }
  }

  async list() {
    if (this.batching) await this.flush();
    return (await this.doc.read()).items.reverse();
  }

  async clear() {
    if (this.batching) {
      this.queue = [];
      await this.flush();
    }
    await this.doc.update((d) => void (d.items = []));
  }
}

const DAY = 24 * 3600_000;

export interface Budget {
  perIp: number;
  total: number;
  span: number;
  perDay: number;
  /** Prefix length that groups IPv6 addresses. Default 64. */
  v6?: 48 | 56 | 64;
}

/** One IPv6 subscriber usually holds a whole /64, and often a /56 or /48. */
export function network(ip: string, bits: 48 | 56 | 64 = 64) {
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head = "", tail] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [];
  const z = tail ? tail.split(":") : [];
  const groups = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - z.length)).fill("0"), ...z];
  const g = groups.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, ""));
  if (bits === 48) return `${g.slice(0, 3).join(":")}::/48`;
  if (bits === 56) return `${g.slice(0, 3).join(":")}:${((parseInt(g[3]!, 16) || 0) & 0xff00).toString(16)}::/56`;
  return `${g.join(":")}::/64`;
}

export class RateLimiter {
  private local = new Map<string, Window>();
  /** Set where storage is local and another process may lift a lockout. */
  recheck = false;
  constructor(private keys: Keys, private now: () => number) {}

  private static hit(w: Window | undefined, now: number, span: number): Window {
    return !w || now - w.start >= span ? { start: now, count: 1 } : { start: w.start, count: w.count + 1 };
  }
  private static fail(w: Window, now: number, span: number): never {
    const retry = Math.max(1, Math.ceil((w.start + span - now) / 1000));
    throw new HttpError(429, "rate_limited", "Too many attempts. Try again later.", { "retry-after": String(retry) });
  }

  /** Per-instance check that doesn't count. */
  guard(bucket: string, who: string, max: number, span: number) {
    const now = this.now();
    const w = this.local.get(`${bucket}:${who}`);
    if (w && now - w.start < span && w.count >= max) RateLimiter.fail(w, now, span);
  }

  /** Per-instance limit for cheap, frequent requests. */
  soft(bucket: string, who: string, max: number, span: number) {
    const now = this.now();
    const key = `${bucket}:${who}`;
    if (this.local.size > 5000) this.local.clear();
    const w = RateLimiter.hit(this.local.get(key), now, span);
    if (w.count > max) RateLimiter.fail(w, now, span);
    this.local.set(key, w);
  }

  /**
   * Durable budget for unauthenticated writes, kept inside the document being written.
   * `admit` refuses locally what is known to be over budget; `charge` counts inside the
   * transaction and throws when over, remembering that so retries never reach storage.
   */
  budget(bucket: string, ip: string, b: Budget, alone?: string) {
    const who = alone ?? network(ip, b.v6);
    const id = this.keys.digest("ip", who).slice(0, 20);
    // `alone` names one party whose budget is shared with nobody.
    const rules: [string, string, number, number][] = alone ? [
      [`${b.span}:${id}`, who, b.perIp, b.span],
      [`${DAY}:${id}`, `${who}:day`, b.perDay, DAY],
    ] : [
      [`${b.span}:${id}`, who, b.perIp, b.span],
      [`${b.span}:*`, "*", b.total, b.span],
      [`${DAY}:*`, "*day", b.perDay, DAY],
    ];
    const local = (name: string) => `${bucket}:${name}`;
    return {
      admit: () => {
        for (const [, name, max, span] of rules) this.guard(bucket, name, max, span);
        for (const [, name, max, span] of rules) this.soft(bucket, name, max, span);
      },
      charge: (windows: Record<string, Window>) => {
        const now = this.now();
        for (const [k, w] of Object.entries(windows)) if (now - w.start >= Number(k.split(":")[0])) delete windows[k];
        const next = rules.map(([k, name, max, span]) => ({ k, name, max, span, w: RateLimiter.hit(windows[k], now, span) }));
        const over = next.find((n) => n.w.count > n.max);
        if (over) {
          this.local.set(local(over.name), { start: over.w.start, count: over.max });
          RateLimiter.fail(over.w, now, over.span);
        }
        for (const n of next) windows[n.k] = n.w;
      },
      /** Gives back one charge, for an attempt that turned out to be legitimate. */
      refund: (windows: Record<string, Window>) => {
        for (const [k] of rules) {
          const w = windows[k];
          if (w && w.count > 0) w.count--;
        }
      },
      /** The same for this instance's counters. Call once, outside the transaction. */
      forgive: () => {
        for (const [, name] of rules) {
          const w = this.local.get(local(name));
          if (w && w.count > 0) w.count--;
        }
      },
      /** Remembers a refusal for everyone, e.g. a full queue. */
      pause: (ms: number) => {
        const now = this.now();
        this.local.set(local("*"), { start: now - b.span + ms, count: b.total });
      },
    };
  }

  /** Forgets every local counter of a bucket. */
  forget(bucket: string) {
    for (const k of this.local.keys()) if (k.startsWith(`${bucket}:`)) this.local.delete(k);
  }

  reset(bucket: string, who: string) {
    this.local.delete(`${bucket}:${who}`);
  }
}
