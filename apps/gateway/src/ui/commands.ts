import type { CatalogEntry } from "../catalog";

export function connectCommands(entry: CatalogEntry | null, v: { project: string | null; team: string | null }, given = "", own = false) {
  const team = v.team ? ` --scope ${v.team}` : "";
  const alt = own ? entry?.builtin?.own : undefined;
  const method = alt ? ` --connection-method ${alt.method}` : entry?.method === null ? "" : ` --connection-method ${entry?.method ?? "mcp"}`;
  const service = alt?.service ?? entry?.service ?? "<service>";
  const cid = given.trim() || (entry?.builtin ? `${service}/${entry.id}` : "<connector-id>");
  return [
    `vercel connect create ${service}${method}${entry ? ` --name ${entry.id}` : ""}${alt ? " --data @google-oauth.json" : ""}${team}`,
    `vercel connect attach ${cid} -e production${v.project ? ` --project ${v.project}` : ""}${team}`,
  ].join("\n");
}

export interface ClientHelp {
  id: string;
  name: string;
  steps: string;
  code?: string;
  link?: { label: string; href: string };
}

/** How to add the gateway to common MCP clients. */
export function clientHelp(origin: string): ClientHelp[] {
  const url = `${origin}/mcp`;
  return [
    { id: "claude", name: "Claude", steps: "In Claude, open Settings → Connectors, choose Add custom connector and paste the URL. For Claude Code, run:", code: `claude mcp add --transport http nikothine ${url}` },
    { id: "chatgpt", name: "ChatGPT", steps: "In ChatGPT, open Settings → Apps & Connectors. Turn on developer mode under Advanced settings, create a connector, paste the URL and choose OAuth." },
    { id: "grok", name: "Grok Build", steps: "Add this to ~/.grok/config.toml, then sign in from Grok Build's MCP settings.", code: `[mcp_servers.nikothine]\nurl = "${url}"` },
    { id: "vscode", name: "VS Code", steps: "Run this in a terminal, then start the server from MCP: List Servers.", code: `code --add-mcp '${JSON.stringify({ name: "nikothine", type: "http", url })}'`, link: { label: "Add to VS Code", href: `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "nikothine", type: "http", url }))}` } },
    { id: "nikothine", name: "nikothine", steps: "Connects every coding agent on a Mac or Linux computer at once. Run this there and approve the pairing here:", code: `nikothine gateway connect ${origin}` },
  ];
}

const FIRST = ["notion", "linear", "github-api", "sentry", "atlassian", "stripe", "supabase", "google-calendar", "gmail", "slack-api", "airtable", "context7"];

/** Popular services first, then those that connect in one step. */
export function ordered(list: CatalogEntry[]) {
  const rank = (e: CatalogEntry) => {
    const i = FIRST.indexOf(e.id);
    if (e.id === "vercel") return 200;
    return i >= 0 ? i : 100 + (e.oauth?.manual || e.auth[0] === "bearer" ? 1 : 0);
  };
  return [...list].sort((a, b) => rank(a) - rank(b));
}

export function howItConnects(e: CatalogEntry) {
  const k = e.auth[0];
  if (k === "none") return "No sign-in needed";
  if (k === "bearer") return "API key";
  if (k === "vercel-connect") return "Vercel Connect";
  return e.oauth?.manual ? "Your own OAuth app" : "Sign in";
}
