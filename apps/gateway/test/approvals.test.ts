import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { ORIGIN, setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
let m: any;
let tok: string;
const args = { name: "a.txt", content: "one" };
const list = async () => (await t.admin("GET", "state")).approvals as any[];
const approve = async () => t.admin("POST", `approvals/${(await list()).find((a) => a.status === "pending").id}/approve`);

beforeEach(async () => {
  t = await setup();
  await t.addConnector();
  await t.grant({ drive: { access: "write" } }, { approval: "writes" });
  m = await t.pair();
  tok = m.agents.claude;
});

describe("approvals", () => {
  it("gates, shows arguments only while pending, and is single use", async () => {
    const r = await t.invoke(tok, "write_file", args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain(`${ORIGIN}/approvals`);
    await t.invoke(tok, "write_file", args);
    expect(await list()).toHaveLength(1);
    expect((await list())[0].args).toEqual(args);
    expect(t.dump()).not.toContain("a.txt");
    expect((await t.call("GET", "/api/machine", undefined, m.machine_token)).body.pending_approvals).toBe(1);
    await approve();
    expect((await t.gateway.approvals.list())[0]!.sealedArgs).toBeNull();
    // Key order doesn't matter.
    expect((await t.invoke(tok, "write_file", { content: "one", name: "a.txt" })).isError).toBe(false);
    expect((await t.invoke(tok, "write_file", args)).isError).toBe(true);
    expect(t.calls()).toHaveLength(1);
  });

  it("binds to arguments, tool and agent", async () => {
    await t.invoke(tok, "write_file", args);
    await approve();
    expect((await t.invoke(tok, "write_file", { ...args, content: "two" })).isError).toBe(true);
    expect((await t.invoke(tok, "delete_file", args)).isError).toBe(true);
    expect((await t.invoke(m.agents.codex, "write_file", args)).isError).toBe(true);
    expect(t.calls()).toHaveLength(0);
    expect((await t.invoke(tok, "write_file", args)).isError).toBe(false);
  });

  it("expires", async () => {
    await t.invoke(tok, "write_file", args);
    const id = (await list())[0].id;
    t.clock.t += 10 * 60_000 + 1;
    await expect(t.admin("POST", `approvals/${id}/approve`)).rejects.toMatchObject({ status: 404 });
    expect(await list()).toEqual([]);
    expect(t.store.docs.get("approvals.json")!.body).not.toContain("v1.");
    await t.invoke(tok, "write_file", args);
    await approve();
    t.clock.t += 10 * 60_000 + 1;
    expect((await t.invoke(tok, "write_file", args)).isError).toBe(true);
    expect(t.calls()).toHaveLength(0);
  });

  it("is consumed once under concurrency across instances", async () => {
    await t.invoke(tok, "write_file", args);
    await approve();
    const apps = [t, createApp(t.opts), createApp(t.opts)];
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "call_tool", arguments: { connector: "drive", tool: "write_file", arguments: args } } });
    const out = await Promise.all(Array.from({ length: 9 }, async (_, i) =>
      (await (await apps[i % 3]!.handle(new Request(`${ORIGIN}/mcp`, { method: "POST", headers: { authorization: `Bearer ${tok}` }, body }))).json()).result));
    expect(out.filter((r) => !r.isError)).toHaveLength(1);
    expect(t.calls()).toHaveLength(1);
  });

  it("honours denial and connector rules", async () => {
    await t.admin("PATCH", "connectors/drive", { approval: "all" });
    expect((await t.invoke(tok, "list_files")).isError).toBe(true);
    await t.admin("POST", `approvals/${(await list())[0].id}/deny`);
    expect((await t.invoke(tok, "list_files")).text).toContain("denied");
    await t.grant({ drive: { access: "write", approval: "none" } });
    expect((await t.invoke(tok, "list_files")).isError).toBe(false);
  });

  it("bounds pending requests and clears them on revocation", async () => {
    for (let i = 0; i < 12; i++) await t.invoke(tok, "write_file", { name: String(i), content: "" });
    expect(await list()).toHaveLength(10);
    await t.admin("POST", `machines/${m.machine_id}/agents/claude/revoke`);
    expect(await list()).toEqual([]);
  });
});
