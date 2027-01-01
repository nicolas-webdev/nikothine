// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { type Api, MachineContext } from "../api";
import type { Data } from "../app";
import { FAKE_CODE, FAKE_GATEWAY, FAKE_MACHINE, fakeGateway } from "../dev/fake-gateway";
import { GATEWAY_DEPLOY, GATEWAY_DOCS, GATEWAY_EXAMPLE, gatewayAddress, hostOf } from "../gateway";
import { search } from "../search";
import type { Destination, GatewayCommand, GatewayConnection, Receipt, Scan } from "../types";
import { GatewayScreen } from "./gateway";
import { McpScreen } from "./mcp";

const scan = { agents: [{ id: "codex", name: "Codex" }], skills: [], copies: [], servers: [], problems: [], unsupported: [] } as unknown as Scan;
let host: HTMLElement;
let root: Root;
let api: Api;
let calls: GatewayCommand[];
let made: Receipt[];
let override: ((c: GatewayCommand) => unknown) | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  calls = [];
  made = [];
  override = null;
});
afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function show(state: string, destination: Destination | null = null, now = scan) {
  if (!api || now === scan) {
    const fake = fakeGateway(state, {} as Api);
    api = {
      ...fake,
      openGateway: vi.fn(async () => {}),
      gateway: async <T,>(c: GatewayCommand) => {
        calls.push(c);
        const other = override?.(c);
        return other === undefined ? fake.gateway<T>(c) : (other as T);
      },
    };
  }
  const perform = async (change: () => Promise<Receipt | null>) => { made.push((await change())!); };
  const data = { home: "/Users/you", scan: now, changes: { busy: false, perform } } as unknown as Data;
  await act(async () => root.render(
    <MachineContext.Provider value={{ session: 1, api, destination }}><GatewayScreen data={data} /></MachineContext.Provider>,
  ));
}
const button = (label: string, within: ParentNode = host) =>
  [...within.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
const click = (label: string, within?: ParentNode) => act(async () => { button(label, within)!.click(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const type = (value: string) => act(async () => {
  const input = host.querySelector("input")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const dialog = () => host.querySelector("dialog")!;
const ops = () => calls.map((c) => c.op);
const own = async () => { await show("gateway"); await click("Your own gateway"); };

test("connecting shows the code, opens the browser and waits for approval", async () => {
  await own();
  expect(host.querySelector("input")!.value).toBe("");
  expect(host.querySelector("input")!.placeholder).toBe(GATEWAY_EXAMPLE);
  expect(button("Connect")!.disabled).toBe(true);
  await type("http://example.com");
  await click("Connect");
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("https://");
  await type("other.example.com");
  await click("Connect");
  expect(calls).toContainEqual({ op: "connect", url: "https://other.example.com" });
  expect(host.textContent).toContain(FAKE_CODE);
  expect(api.openGateway).toHaveBeenCalledWith(`https://other.example.com/pair?code=${FAKE_CODE}`);
  await click("Open browser");
  expect(api.openGateway).toHaveBeenCalledTimes(2);
  await wait(6000);
  expect(host.textContent).toContain(FAKE_MACHINE);
});

test("cancelling stops asking, and a declined pairing is explained", async () => {
  await show("gateway-pairing");
  await click("Cancel");
  expect(ops()).toContain("cancel");
  const before = ops().filter((o) => o === "poll").length;
  await wait(5000);
  expect(ops().filter((o) => o === "poll").length).toBe(before);
  override = (c) => (c.op === "poll" ? "denied" : undefined);
  await type("https://other.example.com");
  await click("Connect");
  await wait(1500);
  expect(host.textContent).toContain("declined in the dashboard");
});

test("the connected view lists connectors, agents and approvals", async () => {
  await show("gateway-mixed");
  for (const text of [FAKE_MACHINE, "Notion", "24 tools", "Needs sign-in", "Not working", "Development · 42 tools", "No profile", "Access revoked", "2 approvals waiting"]) {
    expect(host.textContent).toContain(text);
  }
  await click("Review");
  await click("Open dashboard");
  expect(api.openGateway).toHaveBeenNthCalledWith(1, `${FAKE_GATEWAY}/approvals`);
  expect(api.openGateway).toHaveBeenNthCalledWith(2, `${FAKE_GATEWAY}/`);
});

test("adding to agents needs a preview and goes through the undoable change", async () => {
  await show("gateway-mixed");
  await click("Add to agents…");
  expect(button("Add to 2 agents", dialog())!.disabled).toBe(true);
  await wait(200);
  expect(calls).toContainEqual({ op: "preview", agents: ["codex", "grok"] });
  expect(dialog().textContent).toContain("~/.codex/config.toml");
  expect(ops()).not.toContain("install");
  await click("Add to 2 agents", dialog());
  expect(calls).toContainEqual({ op: "install", agents: ["codex", "grok"], stamp: "codex,grok" });
  expect(made).toHaveLength(1);
  await show("", null, { ...scan });
  expect(button("Add to agents…")!.disabled).toBe(true);
  await api.undo(made[0]!.id);
  await show("", null, { ...scan });
  expect(button("Add to agents…")!.disabled).toBe(false);
});

test("disconnecting asks first", async () => {
  await show("gateway-mixed");
  await click("Disconnect this Mac…");
  expect(ops()).not.toContain("disconnect");
  await click("Disconnect", dialog());
  expect(calls).toContainEqual({ op: "disconnect", local: false });
  expect(button("Connect")).toBeTruthy();
});

test("a revoked Mac can connect again", async () => {
  await show("gateway-revoked");
  expect(host.textContent).toContain("no longer has access");
  await click("Connect again");
  expect(calls).toContainEqual({ op: "connect", url: FAKE_GATEWAY });
  expect(host.textContent).toContain(FAKE_CODE);
});

test("an unreachable gateway can be retried or forgotten here", async () => {
  await show("gateway-unreachable");
  expect(host.textContent).toContain("The gateway did not answer in time.");
  const before = calls.length;
  await click("Try again");
  expect(calls.length).toBeGreaterThan(before);
  await click("Forget on this Mac…");
  await click("Forget", dialog());
  expect(calls).toContainEqual({ op: "disconnect", local: true });
});

test("a failure to read can be retried", async () => {
  override = () => { throw "Error: broken"; };
  await show("gateway");
  expect(host.textContent).toContain("Broken.");
  override = null;
  await click("Try again");
  expect(button("Your own gateway")).toBeTruthy();
});

test("over SSH it points to the command and asks nothing", async () => {
  await show("gateway-mixed", { host: "box", port: null });
  expect(host.textContent).toContain("nikothine gateway connect");
  expect(calls).toEqual([]);
});

test("search and the MCP servers screen lead here", async () => {
  expect(search("gateway", scan, [])[0]!.href).toBe("#/gateway");
  expect(search("shared conn", scan, [])[0]!.href).toBe("#/gateway");
  expect(gatewayAddress(" a.example ")).toBe("https://a.example");
  expect(hostOf("https://dash.example/pair?code=1")).toBe("dash.example");
  const data = { home: "/h", scan, changes: { busy: false } } as unknown as Data;
  await act(async () => root.render(
    <MachineContext.Provider value={{ session: 1, api: {} as Api, destination: null }}><McpScreen data={data} filter={undefined} /></MachineContext.Provider>,
  ));
  expect(host.querySelector('a[href="#/gateway"]')).toBeTruthy();
});

test("someone new chooses between Zapier MCP and a gateway of their own", async () => {
  await show("gateway");
  api.openZapier = vi.fn(async () => {});
  const ways = [...host.querySelectorAll('[role="group"] button')];
  expect(ways.map((w) => w.getAttribute("aria-label"))).toEqual(["Zapier MCP", "Your own gateway"]);
  expect(ways.map((w) => w.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
  expect(host.textContent).toContain("nothing to host");
  expect(host.textContent).toContain("Self-hosted");
  expect(host.querySelector("input")).toBeNull();
  await click("Zapier MCP");
  expect(host.querySelector("details")!.open).toBe(true);
  expect(host.querySelector('[aria-label="Add Zapier to Codex"]')).toBeTruthy();
  await click("Manage apps in Zapier");
  expect(api.openZapier).toHaveBeenCalled();
  expect(button("Connect")).toBeUndefined();
  await click("Your own gateway");
  expect(host.querySelector("details")).toBeNull();
  expect(button("Connect")).toBeTruthy();
});

test("Zapier MCP is open when it is already set up", async () => {
  await show("gateway-connected");
  await act(() => root.unmount());
  root = createRoot(host);
  const set = { ...scan, servers: [{ zapier: true, places: [{ agent: "codex", name: "zapier", on: true }] }] } as unknown as Scan;
  await show("", null, set);
  await click("Disconnect this Mac…");
  await click("Disconnect", dialog());
  expect(button("Connect")).toBeTruthy();
  await act(() => root.unmount());
  root = createRoot(host);
  await show("", null, set);
  expect(button("Zapier MCP")!.getAttribute("aria-pressed")).toBe("true");
  expect(host.textContent).toContain("Registered");
});

test("both ways to host a gateway are one click away", async () => {
  await own();
  expect(button("Open dashboard")).toBeUndefined();
  for (const text of ["Docker", "choose a password", "your own Vercel account"]) expect(host.textContent).toContain(text);
  const deploy = button("Deploy to Vercel")!;
  expect(deploy.compareDocumentPosition(host.querySelector("input")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await click("Deploy to Vercel");
  expect(api.openGateway).toHaveBeenCalledWith(GATEWAY_DEPLOY);
  expect(new URL(GATEWAY_DEPLOY).searchParams.get("env")).toBe("GATEWAY_PASSWORD");
  expect(ops()).not.toContain("connect");
  await click("Read the setup guide");
  expect(GATEWAY_DOCS).toBe("https://nicolas-webdev.github.io/nikothine/docs/gateway");
  expect(api.openGateway).toHaveBeenLastCalledWith(GATEWAY_DOCS);
});

test("a sloppily pasted address still connects", async () => {
  for (const typed of ["a.example/mcp", " https://a.example/ ", "HTTPS://a.example/pair?code=1#x", "a.example?next=https://b.example", "<https://a.example/mcp/>", "nikothine gateway connect https://a.example"]) {
    expect(gatewayAddress(typed)).toBe("https://a.example");
  }
  expect(gatewayAddress("a.example:8443/mcp")).toBe("https://a.example:8443");
  expect(gatewayAddress("localhost:4410/mcp")).toBe("http://localhost:4410");
  // Left for the helper to explain.
  for (const odd of ["", "nonsense", "ftp://a.example", "https://user:pw@a.example/mcp", "https://vercel.com/me/gateway", GATEWAY_DOCS]) {
    expect(gatewayAddress(odd)).toBe(odd);
  }
  await own();
  await type("https://vercel.com/me/gateway");
  await click("Connect");
  expect(host.querySelector('[role="alert"]')!.textContent).toContain("not your gateway");
  await type("other.example.com/mcp");
  await click("Connect");
  expect(calls).toContainEqual({ op: "connect", url: "https://other.example.com" });
  expect(host.textContent).toContain(FAKE_CODE);
});

test("a saved owner key offers the dashboard before connecting", async () => {
  await show("gateway-owned");
  expect(button("Deploy to Vercel")).toBeUndefined();
  expect(host.querySelector("input")!.value).toBe("");
  await click("Open dashboard");
  expect(api.openGateway).toHaveBeenCalledWith(`${FAKE_GATEWAY}/`);
  expect(ops()).not.toContain("connect");
  await click(`Connect to ${hostOf(FAKE_GATEWAY)}`);
  expect(calls).toContainEqual({ op: "connect", url: FAKE_GATEWAY });
  expect(api.openGateway).toHaveBeenLastCalledWith(`${FAKE_GATEWAY}/pair?code=${FAKE_CODE}`);
});

test("an older helper that knows no owner keys still shows the form", async () => {
  override = (c) => { if (c.op === "owned") throw "unknown variant"; return undefined; };
  await own();
  expect(button("Connect")).toBeTruthy();
});

test("a second click while signing in opens nothing more", async () => {
  await show("gateway-connected");
  let finish = () => {};
  api.openGateway = vi.fn(() => new Promise<void>((done) => { finish = done; }));
  await click("Open dashboard");
  await click("Open dashboard");
  expect(api.openGateway).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await click("Open dashboard");
  expect(api.openGateway).toHaveBeenCalledTimes(2);
});

test("the made-up setup adds up", async () => {
  await show("gateway-connected");
  for (const text of ["gateway.example.com", "GitHub", "Development · 101 tools", "Research · 61 tools", "Design · 39 tools"]) {
    expect(host.textContent).toContain(text);
  }
  const now = await api.gateway<GatewayConnection>({ op: "status" });
  const all = now.connectors.reduce((sum, c) => sum + (c.tools ?? 0), 0);
  for (const a of now.agents) expect(a.tools).toBeLessThanOrEqual(all);
});

test("one agent gets access back after approval, without pairing again", async () => {
  await show("gateway-mixed");
  await click("Restore access for fx");
  expect(calls).toContainEqual({ op: "request", agent: "fx" });
  expect(api.openGateway).toHaveBeenCalledWith(`${FAKE_GATEWAY}/approvals`);
  expect(host.textContent).toContain("Waiting for approval");
  await wait(7000);
  expect(host.textContent).not.toContain("Waiting for approval");
  expect(host.textContent).not.toContain("Access revoked");
  expect(ops()).not.toContain("connect");
});

test("an installed agent without access can ask for it, and a refusal is explained", async () => {
  const more = { ...scan, agents: [...scan.agents, { id: "open_code", name: "OpenCode" }] } as unknown as Scan;
  await show("gateway-mixed");
  await show("", null, more);
  await click("Request access for OpenCode");
  override = (c) => (c.op === "claim" ? { status: "denied" } : undefined);
  await wait(3500);
  expect(host.textContent).toContain("Access for OpenCode was declined");
});

test("access approved earlier is fetched on opening", async () => {
  const fake = fakeGateway("gateway-mixed", {} as Api);
  const now = await fake.gateway<GatewayConnection & { state: "connected" }>({ op: "status" });
  let claimed = false;
  override = (c) => {
    if (c.op === "status") return { ...now, claimable_agents: claimed ? [] : ["fx"] };
    if (c.op === "claim") { claimed = true; return { status: "approved" }; }
    return undefined;
  };
  await show("gateway-mixed");
  expect(calls).toContainEqual({ op: "claim", agent: "fx" });
});

test("an older gateway offers no single-agent access", async () => {
  await show("gateway-old");
  expect(host.textContent).toContain("Access revoked");
  expect(button("Restore access for fx")).toBeUndefined();
});

test("disconnecting can also remove the entries, after a preview", async () => {
  await show("gateway-mixed");
  await click("Disconnect this Mac…");
  expect(ops()).not.toContain("uninstall");
  await act(async () => { dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  expect(button("Disconnect and remove", dialog())!.disabled).toBe(true);
  await wait(200);
  expect(dialog().textContent).toContain("~/.claude.json");
  await click("Disconnect and remove", dialog());
  expect(ops().indexOf("disconnect")).toBeLessThan(ops().indexOf("uninstall"));
  expect(calls).toContainEqual({ op: "uninstall", stamp: "remove:claude_code" });
  expect(made).toHaveLength(1);
  expect(button("Remove entries…")).toBeUndefined();

  await api.undo(made[0]!.id);
  await show("", null, { ...scan });
  await click("Remove entries…");
  await wait(200);
  await click("Remove", dialog());
  expect(made).toHaveLength(2);
});

test("entries stay when disconnecting fails", async () => {
  await show("gateway-mixed");
  override = (c) => { if (c.op === "disconnect") throw "offline"; return undefined; };
  await click("Disconnect this Mac…");
  await act(async () => { dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  await wait(200);
  await click("Disconnect and remove", dialog());
  expect(ops()).not.toContain("uninstall");
  expect(host.textContent).toContain("Offline.");
});
