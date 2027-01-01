// A local gateway filled with demo connectors. Started by gateway-serve.mjs; never reaches the network.
import { randomBytes } from "node:crypto";
import http from "node:http";
import assets from "virtual:assets";
import { admin } from "@gw/admin";
import { createApp } from "@gw/app";
import { CATALOG } from "@gw/catalog";
import { mockUpstream } from "@gw/mock";
import { mockAuth } from "@gw/mock-oauth";
import { nodeHandler } from "@gw/node";
import { MemoryStore } from "@gw/store";

const port = Number(process.env.NIKOTHINE_MEDIA_GW_PORT || 4540);
const origin = `http://127.0.0.1:${port}`;
const shown = "https://gateway.example.com";
const password = randomBytes(24).toString("base64url");

const READ = /^(get|list|search|find|read|fetch|query|ask|resolve|whoami)/;
const GONE = /^(delete|remove|merge)/;
const tools = (names) => names.split(" ").map((name) => ({
  name, description: name.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase()) + ".",
  inputSchema: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, repo: { type: "string" }, team: { type: "string" }, body: { type: "string" } } },
  annotations: READ.test(name) ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: GONE.test(name) },
}));

// [catalog id, name, grants, tools]
const CONNECTORS = [
  ["github", "GitHub", { development: "write", research: "read" },
    "get_me search_repositories get_file_contents list_branches list_commits get_commit list_issues get_issue search_issues list_pull_requests get_pull_request get_pull_request_files search_code list_releases get_latest_release list_workflow_runs get_job_logs create_branch create_issue add_issue_comment update_issue create_pull_request update_pull_request create_pull_request_review merge_pull_request delete_branch"],
  ["linear", "Linear", { development: "write", design: "read", research: "read" },
    "list_issues get_issue list_teams get_team list_users get_user list_projects get_project list_cycles list_comments list_documents get_document search_documentation create_issue update_issue create_comment create_project delete_comment"],
  ["notion", "Notion", { development: "write", design: "write", research: "read" },
    "search fetch get_comments get_teams get_users get_user get_self query_data_sources create_pages update_page move_pages duplicate_page create_database update_data_source create_comment"],
  ["sentry", "Sentry", { development: "write", research: "read" },
    "whoami find_organizations find_teams find_projects find_releases get_issue_details search_events search_issues get_trace_details get_event_attachment list_issue_events update_issue create_project"],
  ["figma", "Figma", { design: "write", development: "read" },
    "get_design_context get_screenshot get_metadata get_variable_defs get_code_connect_map get_figjam whoami add_code_connect_map create_design_system_rules"],
  ["atlassian", "Atlassian", { development: "read", research: "read" },
    "get_user_info get_accessible_resources get_jira_issue search_jira_issues list_jira_projects get_transitions get_issue_types get_confluence_page list_confluence_spaces search_confluence"],
  ["supabase", "Supabase", { development: "read" },
    "list_projects get_project list_tables list_extensions list_migrations get_logs get_advisors get_project_url search_docs list_storage_buckets apply_migration create_branch delete_branch"],
  ["context7", "Context7", { development: "read", design: "read", research: "read" }, "resolve-library-id query-docs"],
];

let skew = -9 * 86400e3;
let tick = 180;
const upstreams = new Map();
// One stand-in authorization server signs every connector in through the gateway's own OAuth flow.
const signIn = mockAuth({ issuer: "https://login.example.com", any: true, expiresIn: 30 * 86400 });
const off = async () => { throw new Error("offline"); };
// Set up like a self-hosted gateway, with a chosen password.
const { gateway: g, handle } = createApp({
  secret: randomBytes(32).toString("base64url"), password, origin, mcpOrigin: shown,
  store: new MemoryStore(), connect: { token: off, authorize: off, forget() {} }, noConnect: true,
  now: () => Date.now() + skew,
  transport: async (url, init) => {
    const hit = await signIn.handle(url, init);
    if (hit) return hit;
    const { host, pathname } = new URL(url);
    if (pathname.startsWith("/.well-known/")) return new Response("", { status: 404 });
    const up = upstreams.get(host);
    if (!up) throw new Error("offline");
    if (up.guarded && !signIn.valid(init)) return new Response("no", { status: 401, headers: { "www-authenticate": "Bearer" } });
    return up.transport(url, init);
  },
}, assets);

const call = (method, path, body = {}) => admin(g, method, path.split("/"), body);
const research = await call("POST", "profiles", { name: "Research", approval: "writes" });
await call("DELETE", "profiles/business");
await call("DELETE", "profiles/personal");
const pid = (p) => (p === "research" ? research.id : p);

for (const [id, name, grants, names] of CONNECTORS) {
  const entry = CATALOG.find((e) => e.id === id);
  const kind = entry.auth[0];
  const auth = kind === "bearer" ? { kind, token: "demo-token-not-real" } : kind === "oauth" && entry.oauth?.manual ? { kind, clientId: "demo" } : { kind };
  const up = mockUpstream({ tools: tools(names), call: () => { skew += (tick = (tick * 7 + 113) % 900 + 120); return { content: [{ type: "text", text: "ok" }] }; } });
  upstreams.set(new URL(entry.url).host, { ...up, guarded: kind === "oauth" });
  const made = await call("POST", "connectors", { catalog: id, name, auth, signin: true, grants: Object.fromEntries(Object.entries(grants).map(([p, a]) => [pid(p), a])) });
  const ready = made.signinUrl ? await call("POST", "callback", { query: signIn.approve(made.signinUrl).search.slice(1) }) : made;
  if (ready.status !== "connected") throw new Error(`${name}: ${ready.error || ready.status}`);
}
const linear = (await call("GET", "state")).connectors.find((c) => c.id === "linear");
await call("PATCH", "connectors/linear", { rev: linear.rev, approval: "writes" });

async function pair(machine, platform, agents) {
  const p = await g.startPairing({ machine, platform }, machine);
  await call("POST", `pairings/${p.pairing_id}/approve`, { agents });
  return (await g.pollPairing({ pairing_id: p.pairing_id, poll_secret: p.poll_secret }, machine)).agents;
}
const mac = await pair("MacBook Pro", "macos", { claude: "development", codex: "development", grok: research.id, opencode: "design" });
skew = -4 * 86400e3;
const box = await pair("build-server", "linux", { codex: "development", claude: research.id });

const use = async (token, connector, tool, args = {}) =>
  g.invoke(await g.authAgent(new Request(origin + "/mcp", { headers: { authorization: `Bearer ${token}` } })), connector, tool, args);

const history = [
  [300, mac.claude, "notion", "search"], [240, mac.codex, "github", "get_pull_request"], [180, box.codex, "sentry", "search_issues"],
  [95, mac.grok, "linear", "list_issues"], [64, mac.opencode, "figma", "get_design_context"], [41, mac.claude, "atlassian", "search_jira_issues"],
  [27, mac.codex, "context7", "query-docs"], [16, mac.claude, "github", "create_pull_request"], [9, mac.codex, "sentry", "get_issue_details"],
];
for (const [min, ...rest] of history) { skew = -min * 60e3; await use(...rest); }
skew = -3 * 60e3;
await use(mac.codex, "github", "merge_pull_request", { repo: "maya-builds-demo/storefront", id: "482" });
skew = -60e3;
await use(mac.claude, "linear", "create_issue", { team: "Web", title: "Checkout button stays disabled after a failed payment" });
skew = 0;

// Sign the local browser in, so capture does not depend on the login form.
const login = await handle(new Request(origin + "/api/admin/login", { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ password }) }));
const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
if (!cookie) throw new Error(`sign-in failed: ${login.status}`);
const inner = nodeHandler(async (req, ip) => {
  const headers = new Headers(req.headers);
  headers.set("cookie", cookie);
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
  return handle(new Request(req.url, { method: req.method, headers, body }), ip);
}, { origin, trustProxy: false });
http.createServer((req, res) => {
  if (req.headers.host !== `127.0.0.1:${port}`) return res.writeHead(421).end();
  void inner(req, res);
}).listen(port, "127.0.0.1", () => console.log(`ready ${origin}`));
