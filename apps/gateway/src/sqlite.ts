import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { Store, Stored } from "./store";

/** Durable storage in one SQLite file, for the self-hosted server. */
export class SqliteStore implements Store {
  private db: DatabaseSync;
  private q: Record<"get" | "add" | "swap" | "del", StatementSync>;

  constructor(file: string) {
    if (file !== ":memory:") {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      // The file holds the gateway's secret, so only this user may read it.
      closeSync(openSync(file, "a", 0o600));
      chmodSync(file, 0o600);
    }
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA secure_delete = ON;");
    this.db.exec("CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, body TEXT NOT NULL, etag TEXT NOT NULL) WITHOUT ROWID");
    this.q = {
      get: this.db.prepare("SELECT body, etag FROM docs WHERE key = ?"),
      add: this.db.prepare("INSERT INTO docs (key, body, etag) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING"),
      swap: this.db.prepare("UPDATE docs SET body = ?, etag = ? WHERE key = ? AND etag = ?"),
      del: this.db.prepare("DELETE FROM docs WHERE key = ?"),
    };
  }

  async get(key: string): Promise<Stored | null> {
    const r = this.q.get.get(key) as { body: string; etag: string } | undefined;
    return r ? { body: r.body, etag: r.etag } : null;
  }

  async cas(key: string, body: string, etag: string | null) {
    const next = randomBytes(12).toString("hex");
    const r = etag === null ? this.q.add.run(key, body, next) : this.q.swap.run(body, next, key, etag);
    return Number(r.changes) === 1;
  }

  async delete(key: string) {
    this.q.del.run(key);
  }

  close() {
    this.db.close();
  }
}
