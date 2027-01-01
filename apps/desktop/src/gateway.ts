import type { AgentId, GatewayAccess, GatewayAgent, GatewayCommand, GatewayConnection, GatewayConnectorStatus, GatewayPairing, GatewayPoll, GatewaySetup, GatewayStatus } from "./types";
import { AGENT } from "./words";
import { t } from "./i18n";

export type GatewayCall = <T>(request: GatewayCommand) => Promise<T>;

export const gatewayStatus = (call: GatewayCall) => call<GatewayStatus>({ op: "status" });
export const gatewayPairing = (call: GatewayCall) => call<GatewayPairing | null>({ op: "pairing" });
export const gatewayPoll = (call: GatewayCall) => call<GatewayPoll>({ op: "poll" });

/** The gateways whose owner key is saved on this Mac. Only their addresses. */
export const ownedGateways = (call: GatewayCall) =>
  call<string[]>({ op: "owned" }).then((all) => (Array.isArray(all) ? all : []), () => [] as string[]);

/** How to set up a gateway. The same address as `DOCS_URL` in the helper. */
export const GATEWAY_DOCS = "https://nicolas-webdev.github.io/nikothine/docs/gateway";
/** The one-click cloud deploy of a gateway. The same address as `DEPLOY_URL` in the helper. */
export const GATEWAY_DEPLOY = "https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway";
export const GATEWAY_EXAMPLE = "https://gateway.example.com";

export const requestAccess = (call: GatewayCall, agent: AgentId) => call<GatewayAccess>({ op: "request", agent });
export const claimAccess = (call: GatewayCall, agent: AgentId) => call<GatewayAccess>({ op: "claim", agent });

/** The status, after fetching access that the owner approved meanwhile. */
export async function settledStatus(call: GatewayCall): Promise<GatewayStatus> {
  const now = await gatewayStatus(call);
  if (now.state !== "connected" || !now.claimable_agents.length) return now;
  await Promise.allSettled(now.claimable_agents.map((agent) => claimAccess(call, agent)));
  return gatewayStatus(call);
}

const ELSEWHERE = ["vercel.com", "www.vercel.com", new URL(GATEWAY_DOCS).hostname];

/**
 * The origin of a pasted address. `gateway.example.com` means HTTPS, and a path such as `/mcp` is
 * dropped. Anything doubtful goes on unchanged, so that the helper explains what is wrong.
 */
export function gatewayAddress(typed: string): string {
  const given = typed.trim();
  const text = given.replace(/^nikothine gateway connect\s+/, "").replace(/^(["'`])(.*)\1$|^<(.*)>$/, "$2$3").trim();
  const found = /^(?:(https?):\/\/|\/\/)?([^/?#]*)/i.exec(text);
  if (!found || /[\s\\]/.test(text)) return given;
  const [, scheme, authority = ""] = found;
  if (!authority || authority.includes("@")) return given;
  const host = authority.split(":")[0]!.toLowerCase();
  const here = host === "127.0.0.1" || host === "localhost";
  if (!scheme && !here && !/^[^.:]+\..*[^.:]$/.test(host)) return given;
  const origin = `${scheme?.toLowerCase() ?? (here ? "http" : "https")}://${authority}`;
  if (!URL.canParse(origin) || ELSEWHERE.includes(new URL(origin).hostname)) return given;
  return origin;
}

export const hostOf = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/.*$/, "");

export const HEALTH: Record<GatewayConnectorStatus, { text: string; mark: "green" | "amber" | "red" | "gray" }> = {
  connected: { text: t("Connected"), mark: "green" },
  needs_auth: { text: t("Needs sign-in"), mark: "amber" },
  error: { text: t("Not working"), mark: "red" },
  disabled: { text: t("Off"), mark: "gray" },
  unknown: { text: t("Unknown"), mark: "gray" },
};

export const SETUP: Record<GatewaySetup, string> = {
  added: t("Added"),
  off: t("Turned off in the agent"),
  missing: t("Not added"),
  absent: t("Not installed"),
  no_access: t("No access"),
};

export const addable = (connection: GatewayConnection): GatewayAgent[] =>
  connection.agents.filter((a) => a.setup === "missing" && a.enabled);

/** Whether this agent can be given access, or get it back, without connecting again. */
export const restorable = (connection: GatewayConnection, a: GatewayAgent) =>
  connection.can_add && (!a.enabled || a.setup === "no_access") && a.setup !== "absent";

/** Installed agents that the gateway does not list for this Mac. */
export function unlisted(connection: GatewayConnection, installed: AgentId[]): AgentId[] {
  const open = connection.can_add ? installed : [];
  const wanted = [...open, ...connection.pending_agents, ...connection.claimable_agents];
  return (Object.keys(AGENT) as AgentId[]).filter((id) => wanted.includes(id) && !connection.agents.some((a) => a.agent === id));
}

export const accessEnded = (agent: AgentId, how: "denied" | "none") =>
  how === "denied" ? t("Access for {agent} was declined in the dashboard.", { agent: AGENT[agent] }) : t("The request for {agent} expired. Ask again.", { agent: AGENT[agent] });

export const ENDED: Record<"denied" | "expired", string> = {
  denied: t("The connection was declined in the dashboard."),
  expired: t("The code expired. Connect again to get a new one."),
};
