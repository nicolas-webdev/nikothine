import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { writeFileSync } from "node:fs";
import { ActivityLog } from "../src/records";
import { MemoryStore, SAVINGS } from "../src/store";
import { ORIGIN, setup } from "./helpers";

type T = Awaited<ReturnType<typeof setup>>;

function meter(t: T) {
  const get = vi.spyOn(t.store, "get");
  const cas = vi.spyOn(t.store, "cas");
  return async (fn: () => Promise<unknown>) => {
    get.mockClear();
    cas.mockClear();
    await fn();
    return { reads: get.mock.calls.length, writes: cas.mock.calls.length };
  };
}

async function world(extra: object = {}) {
  const t = await setup({}, extra);
  for (const n of ["a", "b", "c"]) await t.addConnector(n);
  await t.grant({ a: { access: "write" }, b: { access: "read" }, c: { access: "read" } });
  const m = await t.pair();
  return { t, m, tok: m.agents.claude as string, count: meter(t) };
}

/** A typical agent session: handshake, discovery, then 20 calls one second apart. */
async function measure(extra: object) {
  const flushAll: (() => Promise<void>)[] = [];
  const { t, m, tok, count } = await world(extra);
  const cold = createApp(t.opts);
  const rpc = (method: string, params: object = {}) =>
    cold.handle(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tok}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  const call = (name: string, args: object = {}) => rpc("tools/call", { name, arguments: args });
  const one = { connector: "a", tool: "list_files", arguments: {} };
  flushAll.push(() => cold.gateway.flush());
  const out = {
    handshake: await count(async () => { await rpc("initialize"); await rpc("tools/list"); }),
    search: await count(() => call("search_tools")),
    firstCall: await count(() => call("call_tool", one)),
    twentyCalls: await count(async () => { for (let i = 0; i < 20; i++) { t.clock.t += 1000; await call("call_tool", one); } await cold.gateway.flush(); }),
    tenCallsSpread: await count(async () => { for (let i = 0; i < 10; i++) { t.clock.t += 45_000; await call("call_tool", one); } }),
    machineStatus: await count(async () => { t.clock.t += 45_000; await t.call("GET", "/api/machine", undefined, m.machine_token); }),
    dashboard: await count(async () => { t.clock.t += 45_000; await t.admin("GET", "state"); }),
    edit: await count(() => t.admin("PATCH", "connectors/a", { rev: undefined, name: "A" })),
    flush: await count(() => Promise.all(flushAll.map((f) => f()))),
  };
  expect(await t.gateway.activity.list()).toHaveLength(31);
  return out;
}

describe("storage budget", () => {
  it("cuts reads and writes", async () => {
    const before = await measure({});
    const after = await measure({ savings: SAVINGS });
    if (process.env.BUDGET_OUT) writeFileSync(process.env.BUDGET_OUT, JSON.stringify({ before, after }, null, 1));
    const sum = (m: typeof before, k: "reads" | "writes") => Object.values(m).reduce((n, x) => n + x[k], 0);
    expect(sum(after, "writes")).toBeLessThan(sum(before, "writes") / 2);
    expect(sum(after, "reads")).toBeLessThan(sum(before, "reads") / 2);
    expect(after.dashboard.reads).toBeLessThan(before.dashboard.reads);
  });

  it("bounds how long a revocation can lag on another instance", async () => {
    expect(SAVINGS.controlMs).toBeLessThanOrEqual(5000);
    const { t, m, tok } = await world({ savings: SAVINGS });
    const other = createApp(t.opts);
    const ping = async (token: string) => (await other.handle(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }))).status;
    expect(await ping(tok)).toBe(200);
    // A token issued elsewhere works at once.
    expect(await ping((await t.pair()).agents.claude)).toBe(200);
    await t.admin("POST", `machines/${m.machine_id}/revoke`);
    expect((await t.rpc(tok, "ping")).status).toBe(401);
    t.clock.t += SAVINGS.controlMs;
    expect(await ping(tok)).toBe(401);
  });

  it("doesn't act on stale state when writing", async () => {
    const { t } = await world({ savings: SAVINGS });
    const other = createApp(t.opts).gateway;
    await other.control.read();
    await t.gateway.control.update((c) => void (c.epoch = 7));
    expect(await other.control.update((c) => c.epoch)).toBe(7);
    await other.control.read();
    await t.gateway.control.update((c) => void (c.epoch = 8));
    expect(await other.control.update((c, tx) => (tx.skip(), c.epoch))).toBe(8);
  });

  it("batches activity and flushes on a timer", async () => {
    vi.useFakeTimers();
    try {
      const store = new MemoryStore();
      const cas = vi.spyOn(store, "cas");
      const held: Promise<void>[] = [];
      const log = new ActivityLog(store, { size: 5, ms: 30_000, now: Date.now, background: (p) => void held.push(p) });
      const e = () => ({ time: new Date().toISOString(), machineId: "m", machine: "m", agent: "fx" as const, connector: "c", tool: "t", outcome: "ok" as const, durationMs: 1 });
      await log.add(e());
      expect(cas).toHaveBeenCalledTimes(1);
      await log.add(e());
      await log.add(e());
      expect(cas).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30_000);
      await held[0];
      expect(cas).toHaveBeenCalledTimes(2);
      for (let i = 0; i < 5; i++) await log.add(e());
      expect(cas).toHaveBeenCalledTimes(3);
      await log.add(e());
      expect(await log.list()).toHaveLength(9);
      await log.add(e());
      await log.clear();
      expect(await log.list()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
