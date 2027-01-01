import { BlobError, BlobPreconditionFailedError } from "@vercel/blob";
import { describe, expect, it } from "vitest";
import { BlobStore, type BlobApi } from "../src/blob";
import { ActivityLog } from "../src/records";
import { Doc, MemoryStore } from "../src/store";

function fakeBlob() {
  const files = new Map<string, { body: string; etag: string }>();
  const log: any[] = [];
  let n = 0;
  const api = {
    async get(path: string, o: any) {
      log.push({ op: "get", ...o });
      const f = files.get(path);
      return f ? { statusCode: 200, stream: new Response(f.body).body, blob: { etag: `W/${f.etag}` } } : null;
    },
    async put(path: string, body: string, o: any) {
      log.push({ op: "put", ...o });
      const f = files.get(path);
      if (f && !o.allowOverwrite) throw new BlobError("This blob already exists");
      if (o.ifMatch && o.ifMatch !== f?.etag) throw new BlobPreconditionFailedError();
      files.set(path, { body, etag: `"${++n}"` });
      return {};
    },
    async del(path: string) {
      files.delete(path);
    },
  } as unknown as BlobApi;
  return { api, log };
}

describe.each([["memory", () => new MemoryStore()], ["blob", () => new BlobStore(fakeBlob().api)]])("%s store", (_n, make) => {
  it("swaps atomically", async () => {
    const s = make();
    expect(await s.cas("k", "1", null)).toBe(true);
    expect(await s.cas("k", "2", null)).toBe(false);
    const { etag } = (await s.get("k"))!;
    expect(await s.cas("k", "3", etag)).toBe(true);
    expect(await s.cas("k", "4", etag)).toBe(false);
    expect((await s.get("k"))!.body).toBe("3");
  });

  it("retries conflicts without losing writes", async () => {
    const d = new Doc(make(), "k", () => ({ n: 0 }), 1000);
    let runs = 0;
    await Promise.all(Array.from({ length: 6 }, () => d.update((x) => { runs++; x.n++; })));
    expect((await d.read()).n).toBe(6);
    expect(runs).toBeGreaterThan(6);
  });
});

describe("documents", () => {
  it("uses uncached private reads and conditional writes", async () => {
    const f = fakeBlob();
    const d = new Doc(new BlobStore(f.api), "k", () => ({ n: 0 }), 1000);
    await d.update((x) => void x.n++);
    await d.update((x) => void x.n++);
    expect(f.log[0]).toMatchObject({ access: "private", useCache: false });
    expect(f.log[1]).toMatchObject({ access: "private", allowOverwrite: false, addRandomSuffix: false });
    expect(f.log[3]).toMatchObject({ ifMatch: '"1"' });
  });

  it("gives up on endless conflicts and enforces size", async () => {
    const s = new MemoryStore();
    await expect(new Doc(s, "k", () => ({ v: "" }), 100).update((x) => void (x.v = "x".repeat(200)))).rejects.toMatchObject({ status: 507 });
    s.cas = async () => false;
    await expect(new Doc(s, "k", () => ({}), 100).update(() => 1)).rejects.toMatchObject({ status: 503 });
  });

  it("bounds activity", async () => {
    const log = new ActivityLog(new MemoryStore());
    await Promise.all(Array.from({ length: 600 }, (_, i) => log.add({ time: String(i), machineId: "m", machine: "m", agent: "fx", connector: "c", tool: "t", outcome: "ok", durationMs: 1 })));
    const items = await log.list();
    expect(items).toHaveLength(500);
    expect(items[0]!.time).toBe("599");
  });
});
