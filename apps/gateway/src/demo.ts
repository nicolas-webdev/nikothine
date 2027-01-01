// Demo data for screenshots. Only the local dev server imports this file.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { admin } from "./admin";
import { CATALOG } from "./catalog";
import { ConnectFailure, type ConnectProvider } from "./connect";
import { randomId, sha256 } from "./crypto";
import type { Gateway } from "./gateway";
import { mockUpstream } from "./mock";
import { mockAuth } from "./mock-oauth";
import type { Activity, AgentId, CallerId, Grants, Machine, Outcome } from "./model";
import type { Transport } from "./net";
import { iso, type Json } from "./util";

export const DEMO_MARK = "harbor-labs";

type Spec = [name: string, kind: "r" | "w" | "d", description: string, args?: string];
const tool = ([name, kind, description, args = ""]: Spec): Json => {
  const list = args.split(" ").filter(Boolean);
  return {
    name, description,
    inputSchema: { type: "object", properties: Object.fromEntries(list.map((a) => [a, { type: "string" }])), required: list.slice(0, 1) },
    annotations: kind === "r" ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: kind === "d" },
  };
};

const SERVERS: Record<string, Spec[]> = {
  notion: [
    ["notion-search", "r", "Search pages and databases in the workspace.", "query"],
    ["notion-fetch", "r", "Read a page or database by URL or ID.", "id"],
    ["notion-get-comments", "r", "List comments on a page.", "page_id"],
    ["notion-get-users", "r", "List members of the workspace."],
    ["notion-create-pages", "w", "Create one or more pages.", "parent title content"],
    ["notion-update-page", "w", "Update a page's properties or content.", "page_id content"],
    ["notion-create-comment", "w", "Add a comment to a page.", "page_id text"],
    ["notion-move-pages", "w", "Move pages to another parent.", "page_id parent"],
  ],
  linear: [
    ["list_issues", "r", "List issues in the workspace.", "team assignee query"],
    ["get_issue", "r", "Get an issue by ID.", "id"],
    ["list_projects", "r", "List projects.", "team"],
    ["list_cycles", "r", "List cycles of a team.", "team"],
    ["list_teams", "r", "List teams in the workspace."],
    ["create_issue", "w", "Create a new issue.", "team title description"],
    ["update_issue", "w", "Update an existing issue.", "id status assignee"],
    ["create_comment", "w", "Comment on an issue.", "issueId body"],
  ],
  sentry: [
    ["find_organizations", "r", "Find organizations you can access."],
    ["find_projects", "r", "List projects in an organization.", "organizationSlug"],
    ["search_issues", "r", "Search grouped issues.", "organizationSlug query"],
    ["search_events", "r", "Search events and aggregate counts.", "organizationSlug query"],
    ["get_issue_details", "r", "Get details of an issue.", "organizationSlug issueId"],
    ["update_issue", "w", "Change an issue's status or assignee.", "organizationSlug issueId status"],
  ],
  figma: [
    ["get_design_context", "r", "Get design context for a layer or selection.", "fileKey nodeId"],
    ["get_metadata", "r", "Get the structure of a layer.", "fileKey nodeId"],
    ["get_screenshot", "r", "Render a screenshot of a layer.", "fileKey nodeId"],
    ["get_variable_defs", "r", "List variables and styles in use.", "fileKey nodeId"],
    ["whoami", "r", "Show the signed-in Figma user."],
  ],
  context7: [
    ["resolve-library-id", "r", "Find the Context7 ID of a library.", "libraryName"],
    ["query-docs", "r", "Look up documentation for a library.", "libraryId query"],
  ],
};

/** Answers every outbound request locally. Nothing leaves the machine in demo mode. */
export function demoUpstream(): { transport: Transport; connect: ConnectProvider; approve: (url: string) => string } {
  const auth = mockAuth({ issuer: "https://login.example.com", any: true, expiresIn: 30 * 86400 });
  const google = mockAuth({ issuer: "https://accounts.google.com", client: { id: "demo", secret: "demo" } });
  const open = new Set(CATALOG.filter((e) => e.auth[0] === "none").map((e) => new URL(e.url).host));
  const servers = new Map<string, Transport>();
  for (const [id, specs] of Object.entries(SERVERS)) {
    const e = CATALOG.find((x) => x.id === id)!;
    const call = (name: string) => ({ content: [{ type: "text", text: `Demo data: ${name} on ${e.name} ran without contacting ${e.name}.` }] });
    servers.set(new URL(e.url).href, mockUpstream({ tools: specs.map(tool), call }).transport);
  }
  const generic = mockUpstream().transport;
  const transport: Transport = async (url, init) => {
    const u = new URL(url);
    if (u.host === "oauth2.googleapis.com") {
      // Any client the visitor types in works here.
      const f = new URLSearchParams(String(init.body));
      google.state.clients.set(f.get("client_id") ?? "", { secret: f.get("client_secret") ?? undefined });
      return (await google.handle("https://accounts.google.com/token", init))!;
    }
    const hit0 = await auth.handle(url, init);
    if (hit0) return hit0;
    if (u.pathname.startsWith("/.well-known/")) return new Response("", { status: 404 });
    const hit = servers.get(u.href);
    if (hit) return hit(url, init);
    if (u.host === "slack.com") return Response.json({ ok: true, team: "Harbor Labs", channels: [], members: [], messages: [] });
    if (u.host === "api.github.com")
      return Response.json(u.pathname.startsWith("/installation") ? { repositories: [] } : u.pathname.includes("/search") ? { items: [] } : init.method === "GET" || !init.method ? [] : { merged: true, message: "Demo data" });
    if (u.host.endsWith("googleapis.com")) return Response.json({ emailAddress: "alex@example.com", messages: [], items: [], files: [], labels: [] });
    if (!open.has(u.host) && !new Headers(init.headers).has("authorization")) return new Response("no", { status: 401, headers: { "www-authenticate": "Bearer" } });
    return generic(url, init);
  };
  const approve = (url: string) => {
    const u = new URL(url);
    if (u.host !== "accounts.google.com") return auth.approve(url).href;
    const id = u.searchParams.get("client_id")!;
    if (!google.state.clients.has(id)) google.state.clients.set(id, {});
    return google.approve(url, { iss: null }).href;
  };
  const connect: ConnectProvider = {
    token: async () => "demo-token-not-real",
    authorize: async () => {
      throw new ConnectFailure("Sign-in is off in demo mode.");
    },
    forget() {},
  };
  return { transport, connect, approve };
}

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export async function seedDemo(g: Gateway) {
  for (const id of ["github-api", "linear", "notion", "sentry", "slack-api", "google-calendar", "figma", "context7"]) {
    const e = CATALOG.find((x) => x.id === id)!;
    const auth = e.auth[0] === "bearer" ? { kind: "bearer", token: "demo-token-not-real" }
      : e.oauth?.manual ? { kind: "oauth", clientId: "demo", clientSecret: "demo" } : { kind: e.auth[0] };
    const made = (await admin(g, "POST", ["connectors"], { catalog: id, auth, signin: true })) as { signinUrl?: string };
    if (made.signinUrl) await admin(g, "POST", ["callback"], { query: new URL(made.signinUrl).search.slice(1) });
  }

  const grants: Record<string, Grants> = {
    development: {
      "github-api": { access: "write", limits: { repo: [`${DEMO_MARK}/*`] } },
      linear: { access: "write" },
      notion: { access: "read", tools: { "notion-create-comment": "allow" } },
      sentry: { access: "read" },
      "slack-api": { access: "read", tools: { post_message: "approve" } },
      context7: { access: "read" },
    },
    design: { figma: { access: "read" }, notion: { access: "write" }, linear: { access: "read" } },
    business: { notion: { access: "read" }, "slack-api": { access: "read" }, "google-calendar": { access: "read" } },
    personal: { "google-calendar": { access: "read" }, notion: { access: "write", approval: "writes" } },
  };

  const now = g.now();
  const token = g.keys.mint("nkg_a_", "agent");
  const machine = (name: string, platform: Machine["platform"], age: number, agents: Partial<Record<AgentId, string>>): Machine => ({
    id: randomId("m"), name, platform, hash: sha256(randomId("x")), createdAt: iso(now - age), revokedAt: null,
    agents: Object.fromEntries(Object.entries(agents).map(([a, profile]) => [a, { hash: sha256(randomId("x")), profile, enabled: true, overrides: {} }])),
  });
  const mac = machine("MacBook Pro", "macos", 12 * DAY, { claude: "development", codex: "development", opencode: "design" });
  mac.agents.codex!.hash = sha256(token);
  mac.agents.claude!.overrides = { "google-calendar": { access: "read" } };
  const box = machine("build-server", "linux", 5 * DAY, { codex: "development", grok: "development" });
  box.agents.grok!.overrides = { "slack-api": { access: "none" } };
  const app = { id: randomId("oa"), name: "Claude" };
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string; y: string };

  await g.control.update((c) => {
    for (const p of c.profiles) p.grants = grants[p.id] ?? {};
    c.machines = [mac, box];
    c.clients = [{
      ...app, client: sha256("demo"), verified: "claude.ai", redirect: "https://claude.ai/api/mcp/auth_callback", resource: `${g.origin}/mcp`, issuer: g.origin,
      createdAt: iso(now - 3 * DAY), revokedAt: null, hash: sha256(randomId("x")), profile: "business", enabled: true, overrides: {},
      code: { hash: "", challenge: "", expiresAt: 0, used: true }, access: [], refresh: { hash: sha256(randomId("x")), gen: 1, expiresAt: now + 30 * DAY },
    }];
    g.account.seed(c, [{
      id: randomId("pk"), credentialId: randomBytes(16).toString("base64url"), name: "iCloud Keychain", rpId: "localhost", alg: -7, jwk,
      counter: 0, synced: true, createdAt: iso(now - 12 * DAY), usedAt: iso(now - 2 * HOUR),
    }]);
  });

  type Row = [ago: number, who: { id: string; name: string }, agent: CallerId, connector: string, tool: string, ms: number, outcome?: Outcome];
  const rows: Row[] = [
    [26 * HOUR, mac, "opencode", "figma", "get_design_context", 842],
    [25 * HOUR, mac, "opencode", "notion", "notion-update-page", 611],
    [9 * HOUR, box, "grok", "github-api", "list_workflow_runs", 388],
    [8 * HOUR, box, "grok", "slack-api", "read_channel", 4, "denied"],
    [6 * HOUR, app, "oauth", "google-calendar", "list_events", 274],
    [5 * HOUR, app, "oauth", "notion", "notion-search", 512],
    [3 * HOUR, mac, "claude", "sentry", "search_issues", 934],
    [170 * MIN, mac, "claude", "sentry", "get_issue_details", 705],
    [160 * MIN, mac, "claude", "linear", "create_issue", 456],
    [95 * MIN, box, "codex", "github-api", "get_file", 3, "denied"],
    [70 * MIN, mac, "claude", "context7", "query-docs", 1180],
    [48 * MIN, mac, "codex", "github-api", "list_pull_requests", 402],
    [41 * MIN, mac, "codex", "linear", "get_issue", 2210, "tool_error"],
    [40 * MIN, mac, "codex", "linear", "get_issue", 318],
    [22 * MIN, mac, "claude", "slack-api", "post_message", 6, "approval_required"],
    [21 * MIN, mac, "claude", "slack-api", "post_message", 367],
    [9 * MIN, mac, "codex", "github-api", "get_pull_request", 355],
  ];
  await Promise.all(rows.map(([ago, who, agent, connector, t, durationMs, outcome = "ok"]) =>
    g.activity.add({ time: iso(now - ago), machineId: who.id, machine: who.name, agent, connector, tool: t, outcome, durationMs } satisfies Activity)));

  await keepPending(g, token);
  return () => keepPending(g, token);
}

async function keepPending(g: Gateway, token: string) {
  if ((await g.approvals.list()).some((a) => a.status === "pending")) return;
  const caller = await g.authAgent(new Request(g.origin, { headers: { authorization: `Bearer ${token}` } }));
  await g.invoke(caller, "github-api", "merge_pull_request", { repo: `${DEMO_MARK}/web`, number: 482, method: "squash" });
}
