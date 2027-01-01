import type { Api } from "../api";
import { gatewayAddress } from "../gateway";
import type { AgentId, Edit, GatewayAgent, GatewayCommand, GatewayConnector, GatewayPairing, GatewayStatus, Preview, Receipt } from "../types";
import { AGENT, list } from "../words";

const FILES: Record<AgentId, string> = {
  claude_code: ".claude.json", codex: ".codex/config.toml", grok: ".grok/config.toml",
  open_code: ".config/opencode/opencode.json", antigravity: ".gemini/config/mcp_config.json", fx: ".fx/mcp.json",
};

const COMMAND: Record<AgentId, string> = {
  claude_code: "claude", codex: "codex", grok: "grok", open_code: "opencode", antigravity: "agy", fx: "fx",
};

/** The address of the made-up gateway. */
export const FAKE_GATEWAY = "https://gateway.example.com";
export const FAKE_MACHINE = "MacBook Pro";
export const FAKE_CODE = "KQTM-WXRB";

// The same setup as scripts/media/gateway-demo.mjs, so that both look alike.
const TOOLS = { Development: 101, Research: 61, Design: 39 };
const CONNECTORS: GatewayConnector[] = ([
  ["github", "GitHub", 26], ["linear", "Linear", 18], ["notion", "Notion", 15], ["sentry", "Sentry", 13],
  ["figma", "Figma", 9], ["atlassian", "Atlassian", 10], ["supabase", "Supabase", 13], ["context7", "Context7", 2],
] as const).map(([id, name, tools]) => ({ id, name, status: "connected", tools }));
const granted = (agent: AgentId, profile: keyof typeof TOOLS, setup: GatewayAgent["setup"]): GatewayAgent =>
  ({ agent, profile, enabled: true, tools: TOOLS[profile], setup });

/**
 * A made-up gateway for the browser. `?state=gateway` starts disconnected and approves a pairing
 * after a few seconds. `gateway-owned` starts disconnected with a saved owner key.
 * `gateway-pairing`, `gateway-connected`, `gateway-revoked` and `gateway-unreachable` open those
 * states. `gateway-mixed` is connected with troubled connectors and agents still to set up.
 * `gateway-old` is the same on a gateway from before 0.2. Nothing is written.
 */
export function fakeGateway(state: string, real: Api): Api {
  let home = "/Users/you";
  let url = FAKE_GATEWAY;
  const modern = state !== "gateway-old";
  const mixed = state === "gateway-mixed" || !modern;
  const owned = state === "gateway-owned" ? [FAKE_GATEWAY] : [];
  const asked = new Map<AgentId, number>();
  const machine = FAKE_MACHINE;
  let now: GatewayStatus["state"] = state === "gateway-connected" || mixed ? "connected"
    : state === "gateway-revoked" ? "revoked" : state === "gateway-unreachable" ? "unreachable" : "disconnected";
  const pairing = (): GatewayPairing => ({ url, code: FAKE_CODE, verify_url: `${url}/pair?code=${FAKE_CODE}`, expires_in: 600, interval: 2 });
  let waiting = state === "gateway-pairing" ? pairing() : null;
  let polls = 0;
  let agents: GatewayAgent[] = !mixed ? [
    granted("claude_code", "Development", "added"),
    granted("codex", "Development", "added"),
    granted("grok", "Research", "added"),
    granted("open_code", "Design", "missing"),
  ] : [
    { agent: "claude_code", profile: "Development", enabled: true, tools: 42, setup: "added" },
    { agent: "codex", profile: "Development", enabled: true, tools: 42, setup: "missing" },
    { agent: "grok", profile: "Read only", enabled: true, tools: 18, setup: "missing" },
    { agent: "fx", profile: null, enabled: false, tools: null, setup: "missing" },
  ];
  const made = new Map<string, { receipt: Receipt; before: GatewayAgent[] }>();
  const having = () => agents.filter((a) => a.setup === "added" || a.setup === "off").map((a) => a.agent);
  const record = (title: string, ids: AgentId[], after: GatewayAgent["setup"]) => {
    const receipt: Receipt = { id: `fake-${made.size + 1}`, fix: "mcp-server", skill: null, title, at: Date.now() / 1000, undone: false, files: [] };
    made.set(receipt.id, { receipt, before: agents.filter((a) => ids.includes(a.agent)) });
    mark(ids, after);
    return receipt;
  };
  const mark = (ids: AgentId[], setup: GatewayAgent["setup"]) => {
    agents = agents.map((a) => (ids.includes(a.agent) ? { ...a, setup } : a));
  };
  const status = (): GatewayStatus => {
    if (now === "revoked") return { state: now, url, machine };
    if (now === "unreachable") return { state: now, url, machine, reason: "The gateway did not answer in time" };
    if (now === "disconnected") return { state: now };
    return {
      state: "connected", url, machine, machine_id: "m_7Hq2vXk9LpTa", dashboard_url: `${url}/`, approvals_url: `${url}/approvals`, pending_approvals: 2, agents,
      can_add: modern, pending_agents: [...asked.keys()], claimable_agents: [],
      connectors: !mixed ? CONNECTORS : [
        { id: "notion", name: "Notion", status: "connected", tools: 24 },
        { id: "github", name: "GitHub", status: "connected", tools: 18 },
        { id: "linear", name: "Linear", status: "needs_auth", tools: null },
        { id: "sentry", name: "Sentry", status: "error", tools: 6 },
      ],
    };
  };
  const program = () => `${home}/.local/bin/nikothine`;
  const edit = (id: AgentId, side: "first" | "second"): Edit => {
    const args = ["gateway", "serve", "--agent", COMMAND[id]];
    const list = JSON.stringify(args).replaceAll(",", ", ");
    const lines = FILES[id].endsWith(".toml")
      ? ["[mcp_servers.nikothine]", `command = "${program()}"`, `args = ${list}`]
      : ['"nikothine": {', `  "command": "${program()}",`, `  "args": ${list}`, "}"];
    return { path: `${home}/${FILES[id]}`, what: { kind: "edit" }, lines: [{ line: 12, lines: lines.map((text) => ({ side, text })) }] };
  };
  const preview = (ids: AgentId[]): Preview => ({
    title: `Add shared connectors to ${list(ids.map((id) => AGENT[id]))}`,
    notes: [
      `Adds the MCP server \`nikothine\`, which connects each agent to ${new URL(url).host} with its own access`,
      `Runs \`${program()} gateway serve --agent <agent>\`. No token goes into the settings`,
      "Undo restores these settings. The machine stays connected",
    ],
    edits: ids.map((id) => edit(id, "second")),
    stamp: ids.join(),
  });
  const removal = (): Preview => ({
    title: `Remove shared connectors from ${list(having().map((id) => AGENT[id]))}`,
    notes: [
      "Removes the MCP server `nikothine` that connects agents to your gateway. Other servers stay",
      "Undo puts these entries back. Access at the gateway does not change",
    ],
    edits: having().map((id) => edit(id, "first")),
    stamp: `remove:${having().join()}`,
  });
  const answer = (c: GatewayCommand): unknown => {
    switch (c.op) {
      case "status": return status();
      case "owned": return owned;
      case "pairing": return waiting;
      case "connect": {
        const address = gatewayAddress(c.url);
        const parsed = URL.canParse(address) && address.includes("://") ? new URL(address) : null;
        if (!parsed) throw "Enter the full address of the gateway, such as https://gateway.example.com";
        if (!(parsed.protocol === "https:" || (parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname)))) {
          throw "The address of the gateway must start with https://";
        }
        if (parsed.username || parsed.password) throw "Leave the user name and password out of the address";
        if (["vercel.com", "www.vercel.com"].includes(parsed.hostname)) {
          throw "This is a page of Vercel, not your gateway. Copy the address that ends in .vercel.app, or your own domain";
        }
        url = parsed.origin;
        polls = 0;
        return (waiting = pairing());
      }
      case "poll":
        if (!waiting) return "expired";
        if (state === "gateway-pairing" || ++polls < 3) return "pending";
        waiting = null;
        now = "connected";
        return "approved";
      case "cancel": waiting = null; return null;
      case "disconnect": now = "disconnected"; return null;
      case "preview": return preview(c.agents);
      case "install": return record(preview(c.agents).title, c.agents, "added");
      case "installed": return having();
      case "preview_uninstall": return removal();
      case "uninstall": return record(removal().title, having(), "missing");
      case "request":
        if (!modern) throw "This gateway is too old to add one agent";
        asked.set(c.agent, 0);
        return { status: "pending", approvals_url: `${url}/approvals` };
      case "claim": {
        const tries = asked.get(c.agent);
        if (tries === undefined) return { status: "none" };
        if (tries < 1) {
          asked.set(c.agent, tries + 1);
          return { status: "pending", approvals_url: `${url}/approvals` };
        }
        asked.delete(c.agent);
        const old = agents.find((a) => a.agent === c.agent);
        const given = { ...granted(c.agent, "Development", old?.setup ?? "missing"), ...(mixed ? { tools: 42 } : {}) };
        const order = Object.keys(AGENT);
        agents = [...agents.filter((a) => a !== old), given].sort((a, b) => order.indexOf(a.agent) - order.indexOf(b.agent));
        return { status: "approved" };
      }
    }
  };
  return {
    ...real,
    scan: async () => {
      const found = await real.scan();
      home = found.home;
      return found;
    },
    gateway: async <T,>(c: GatewayCommand) => answer(c) as T,
    openGateway: async () => {},
    undo: async (id) => {
      const change = made.get(id);
      if (!change) return real.undo(id);
      for (const a of change.before) mark([a.agent], a.setup);
      return { ...change.receipt, undone: true };
    },
  };
}
