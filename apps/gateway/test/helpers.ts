import { createApp } from "../src/app";
import { NeedsAuthError, type ConnectAuth, type ConnectProvider } from "../src/connect";
import type { GatewayOptions } from "../src/gateway";
import { MOCK_URL, mockUpstream, type MockOptions } from "../src/mock";
import { MemoryStore } from "../src/store";

export const ORIGIN = "https://gw.example.com";
export const PASSWORD = "test-admin-password-0123456789";
export const SECRET = "test-gateway-secret-abcdefghijklmnopqrstuvwxyz";
export const KEY = "sk_upstream_SUPERSECRET_123";

interface Fake { token: string | null; calls: number; authorizations: { auth: ConnectAuth; cb: string }[]; provider: ConnectProvider }
export function fakeConnect() {
  const c: Fake = {
    token: null as string | null,
    calls: 0,
    authorizations: [] as { auth: ConnectAuth; cb: string }[],
    provider: {
      async token() {
        c.calls++;
        if (!c.token) throw new NeedsAuthError();
        return c.token;
      },
      async authorize(auth, cb) {
        c.authorizations.push({ auth, cb });
        return "https://connect.example.com/authorize";
      },
      forget() {},
    },
  };
  return c;
}

export async function setup(mock: MockOptions = {}, extra: Partial<GatewayOptions> = {}) {
  const store = new MemoryStore();
  const up = mockUpstream({ token: KEY, ...mock });
  const connect = fakeConnect();
  const clock = { t: Date.parse("2027-01-01T00:00:00Z") };
  const opts: GatewayOptions = { origin: ORIGIN, secret: SECRET, adminPassword: PASSWORD, store, transport: up.transport, connect: connect.provider, now: () => clock.t, ...extra };
  const { gateway, handle } = createApp(opts);
  const seen: string[] = [];

  const raw = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, ip = "1.1.1.1") => {
    const res = await handle(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
    seen.push(await res.clone().text());
    return res;
  };
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await raw(method, path, body, { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  };

  const login = await raw("POST", "/api/admin/login", { password: PASSWORD }, { origin: ORIGIN, "content-type": "application/json" });
  const setCookie = login.headers.get("set-cookie")!;
  const cookie = setCookie.split(";")[0]!;
  const { csrf } = await login.json();
  const adminHeaders = { cookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": csrf };
  const admin = async (method: string, path: string, body?: any): Promise<any> => {
    if (method === "PATCH" && body?.rev === undefined) {
      // Existing tests edit the latest version unless they pass a rev.
      const s = await admin("GET", "state");
      const [area, id, , agent] = path.split("/");
      const target = area === "profiles" ? s.profiles.find((x: any) => x.id === id)
        : area === "connectors" ? s.connectors.find((x: any) => x.id === id)
        : area === "clients" ? s.clients.find((x: any) => x.id === id)
        : s.machines.find((x: any) => x.id === id)?.agents.find((x: any) => x.agent === agent);
      body = { ...body, rev: target?.rev ?? "none" };
    }
    const res = await raw(method, `/api/admin/${path}`, method === "GET" ? undefined : (body ?? {}), adminHeaders);
    const data = await res.json();
    if (!res.ok) throw Object.assign(new Error(data.message), { status: res.status });
    return data;
  };

  const startPair = async (machine = "Mac") => (await call("POST", "/api/pair/start", { machine, platform: "macos" })).body;
  const poll = async (p: any) => (await call("POST", "/api/pair/poll", { pairing_id: p.pairing_id, poll_secret: p.poll_secret })).body;
  const pair = async (agents: Record<string, string | null> = { claude: "development", codex: "development" }, machine = "Mac") => {
    const p = await startPair(machine);
    await admin("POST", `pairings/${p.pairing_id}/approve`, { agents });
    return { ...(await poll(p)), pairing: p };
  };

  const addConnector = (name = "drive", auth: unknown = { kind: "bearer", token: KEY }) => admin("POST", "connectors", { name, url: MOCK_URL, auth });
  const grant = (grants: unknown, more: object = {}, profile = "development") => admin("PATCH", `profiles/${profile}`, { grants, ...more });

  let id = 0;
  const rpc = (token: string, method: string, params: unknown = {}) => call("POST", "/mcp", { jsonrpc: "2.0", id: ++id, method, params }, token);
  const tool = async (token: string, name: string, args: unknown = {}) => {
    const r = await rpc(token, "tools/call", { name, arguments: args });
    return { status: r.status, error: r.body.error, isError: !!r.body.result?.isError, text: (r.body.result?.content?.[0]?.text ?? "") as string, result: r.body.result };
  };
  const invoke = (token: string, t: string, args: unknown = {}, connector = "drive") => tool(token, "call_tool", { connector, tool: t, arguments: args });
  const calls = () => up.state.requests.filter((r) => r.method === "tools/call");
  const dump = () => [...store.docs.values()].map((d) => d.body).join("\n");

  return { store, up, connect, clock, opts, gateway, handle, seen, raw, call, admin, adminHeaders, setCookie, startPair, poll, pair, addConnector, grant, rpc, tool, invoke, calls, dump };
}
