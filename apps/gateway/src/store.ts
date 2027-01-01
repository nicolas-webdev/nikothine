import { randomBytes } from "node:crypto";
import { HttpError } from "./util";

export interface Stored {
  body: string;
  etag: string;
}

export interface Store {
  get(key: string): Promise<Stored | null>;
  /** Atomic compare-and-swap. `etag: null` means "only if absent". Returns false on conflict. */
  cas(key: string, body: string, etag: string | null): Promise<boolean>;
  delete(key: string): Promise<void>;
}

export class MemoryStore implements Store {
  readonly docs = new Map<string, Stored>();
  private n = 0;
  async get(key: string) {
    const d = this.docs.get(key);
    return d ? { ...d } : null;
  }
  async cas(key: string, body: string, etag: string | null) {
    if ((this.docs.get(key)?.etag ?? null) !== etag) return false;
    this.docs.set(key, { body, etag: String(++this.n) });
    return true;
  }
  async delete(key: string) {
    this.docs.delete(key);
  }
}

const SKIP = Symbol("skip");
export interface Tx {
  /** Leave the document unwritten. */
  skip(): void;
}

/** Saves storage operations. Off unless the host asks for it. */
export interface Savings {
  /** How long authentication may reuse control state read by this instance. */
  controlMs: number;
  /** How long a connected tool list stays in memory. */
  toolsMs: number;
  /** How long stored tool lists last before they are fetched again. */
  toolsTtl: number;
  /** How long the count of pending approvals shown to machines is reused. */
  approvalsMs: number;
  /** Activity is written in batches of this many entries, or after this long. */
  batch: number;
  batchMs: number;
}

export const SAVINGS: Savings = { controlMs: 3_000, toolsMs: 10 * 60_000, toolsTtl: 24 * 3600_000, approvalsMs: 15_000, batch: 25, batchMs: 30_000 };

export class Doc<T> {
  private last: { d: Stored | null; at: number } | null = null;
  private reading: Promise<Stored | null> | null = null;
  private writes = 0;

  constructor(
    private store: Store,
    readonly key: string,
    private init: () => T,
    private maxBytes: number,
    private cache?: { ms: number; now: () => number },
  ) {}

  private parse(d: Stored | null): T {
    return d ? (JSON.parse(d.body).data as T) : this.init();
  }

  private async fetch(): Promise<Stored | null> {
    const at = this.cache!.now();
    const writes = this.writes;
    const d = await this.store.get(this.key);
    if (writes === this.writes) this.last = { d, at };
    return d;
  }

  async read(): Promise<T> {
    return this.parse(this.cache ? await this.fetch() : await this.store.get(this.key));
  }

  /** Like `read`, but may answer from a copy at most `cache.ms` old. `stale` says whether it did. */
  async recent(): Promise<{ value: T; stale: boolean }> {
    if (!this.cache) return { value: await this.read(), stale: false };
    const l = this.last;
    if (l && this.cache.now() - l.at < this.cache.ms) return { value: this.parse(l.d), stale: true };
    this.reading ??= this.fetch().finally(() => (this.reading = null));
    return { value: this.parse(await this.reading), stale: false };
  }

  /** Read-modify-write with retries. `fn` may run more than once and must have no side effects. */
  async update<R>(fn: (draft: T, tx: Tx) => R): Promise<R> {
    // A write based on a recent copy is still guarded by its ETag. Anything else needs a fresh read.
    let guess = this.cache && this.last?.d && this.cache.now() - this.last.at < Math.max(this.cache.ms, 2_000) ? this.last.d : null;
    for (let attempt = 0; attempt < 12; attempt++) {
      const guessed = !!guess;
      const d = guess ?? (this.cache ? await this.fetch() : await this.store.get(this.key));
      guess = null;
      const draft = this.parse(d);
      let skipped: typeof SKIP | undefined;
      let result: R;
      try {
        result = fn(draft, { skip: () => void (skipped = SKIP) });
      } catch (e) {
        if (guessed) continue;
        throw e;
      }
      if (skipped) {
        if (guessed) continue;
        return result;
      }
      // The nonce keeps every version's ETag unique even when content repeats.
      const body = JSON.stringify({ rev: randomBytes(8).toString("hex"), data: draft });
      if (Buffer.byteLength(body) > this.maxBytes)
        throw new HttpError(507, "storage_full", "The gateway's storage limit for this data is reached.");
      if (this.cache) {
        this.writes++;
        this.last = null;
        this.reading = null;
      }
      const ok = await this.store.cas(this.key, body, d?.etag ?? null);
      if (this.cache) {
        this.writes++;
        this.last = null;
        this.reading = null;
      }
      if (ok) return result;
      if (guessed) continue;
      await new Promise((r) => setTimeout(r, Math.random() * Math.min(400, 10 * 2 ** attempt)));
    }
    throw new HttpError(503, "busy", "The gateway is busy. Try again.");
  }
}
