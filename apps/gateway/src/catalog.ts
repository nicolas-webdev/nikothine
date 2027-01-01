export type AuthKind = "oauth" | "vercel-connect" | "bearer" | "none";

export interface CatalogEntry {
  id: string;
  name: string;
  url: string;
  category: "development" | "design" | "business" | "productivity" | "research";
  /** Preferred first. */
  auth: AuthKind[];
  /** Argument for `vercel connect create`. */
  service?: string;
  /** Tools known to be read-only although the server sends no annotations. */
  readOnly?: string[];
  /** `--connection-method` for `vercel connect create`. `null` omits it. Default "mcp". */
  method?: string | null;
  /** Served by the gateway itself over the provider's REST API. */
  builtin?: Builtin;
  oauth?: OAuthInfo;
}

export interface OAuthInfo {
  /** The provider doesn't register clients itself, so the owner enters a client ID. */
  manual?: boolean;
  /** Where to create that client, and what to know. */
  setup?: string;
  note?: string;
  /** Scopes to request instead of those the server advertises. */
  scopes?: string[];
}

export interface Builtin {
  service: string;
  /** Preferred first. */
  subjects: ("user" | "app")[];
  /** Scope choices per subject, preferred first. Empty means the connector's defaults. */
  scopes: Partial<Record<"user" | "app", { label: string; scopes: string[]; own?: boolean }[]>>;
  /** Set when the managed connector accepts only the first choice. Others need the owner's own OAuth client. */
  own?: { service: string; method: string; note: string };
  note: string;
}

/** Fixed endpoints for built-in connectors that sign in with the owner's own OAuth client. */
export interface Provider {
  issuer: string;
  authorize: string;
  token: string;
  revoke?: string;
  method: "client_secret_post" | "client_secret_basic";
  params: Record<string, string>;
  issRequired: boolean;
}

const GOOGLE: Provider = {
  issuer: "https://accounts.google.com",
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  method: "client_secret_post",
  // Google issues a refresh token only with these.
  params: { access_type: "offline", prompt: "consent" },
  issRequired: false,
};

export function providerFor(service: string | undefined): Provider | null {
  return service === "gmail" || service === "google-drive" || service === "google-calendar" ? GOOGLE : null;
}

const g = (...n: string[]) => n.map((x) => `https://www.googleapis.com/auth/${x}`);
const google = (id: string, name: string, url: string, read: string[], write: string[]): CatalogEntry => ({
  id, name, url, category: "productivity", auth: ["oauth", "vercel-connect"], service: id === "gmail" ? "google-gmail" : id, method: "google-child",
  oauth: {
    manual: true, setup: "https://console.cloud.google.com/apis/credentials",
    note: `Google needs an OAuth client of your own. In Google Cloud Console, enable the ${name} API, set up the consent screen and create an OAuth client of type Web application with this redirect URL. While the consent screen is in testing, add yourself as a test user; Google then ends access after 7 days.`,
  },
  builtin: {
    service: id, subjects: ["user"],
    scopes: { user: [{ label: "Read only", scopes: g(...read) }, { label: "Read and write (your own Google OAuth client)", scopes: g(...write), own: true }] },
    own: {
      service: "google", method: "oauth",
      note: `Vercel's managed sign-in is read-only. For more, create a Web application OAuth client at console.cloud.google.com with the redirect URL https://connect.vercel.com/callback, enable the ${name} API, and save {"clientId": "…", "clientSecret": "…"} to google-oauth.json.`,
    },
    note: "Uses Vercel's managed Google sign-in, which is read-only.",
  },
});

/** The only scopes a managed connector accepts, when `scopes` asks for anything else. */
export function managedFallback(service: string | undefined, scopes: string[]): string[] | null {
  const b = CATALOG.find((e) => e.builtin && e.builtin.service === service)?.builtin;
  const only = b?.own ? b.scopes.user?.[0]?.scopes : undefined;
  if (!only || !scopes.length || scopes.includes("*") || scopes.every((s) => only.includes(s))) return null;
  return only;
}
const SLACK_READ = ["channels:read", "groups:read", "channels:history", "groups:history", "im:history", "users:read"];

type Cat = CatalogEntry["category"];
/** A server whose authorization server offers dynamic client registration. */
const oauth = (id: string, name: string, url: string, category: Cat, bearer = false, service?: string, info?: OAuthInfo): CatalogEntry => ({
  id, name, url, category,
  auth: bearer ? ["oauth", "bearer", "vercel-connect"] : ["oauth", "vercel-connect"],
  service: service ?? new URL(url).hostname,
  ...(info ? { oauth: info } : {}),
});
/** A server that needs an OAuth client registered by hand. */
const manual = (id: string, name: string, url: string, category: Cat, bearer: boolean, info: OAuthInfo): CatalogEntry => ({
  id, name, url, category,
  auth: bearer ? ["bearer", "oauth", "vercel-connect"] : ["oauth", "vercel-connect"],
  service: new URL(url).hostname,
  oauth: { manual: true, ...info },
});
const approved = (name: string): OAuthInfo => ({ note: `${name} may accept sign-in only from apps it has approved.` });
const open = (id: string, name: string, url: string, more: AuthKind[] = [], info?: OAuthInfo): CatalogEntry => ({ id, name, url, category: "research", auth: ["none", ...more], ...(info ? { oauth: info } : {}) });

const BUILTINS: CatalogEntry[] = [
  google("gmail", "Gmail", "https://gmail.googleapis.com", ["gmail.readonly"], ["gmail.modify"]),
  google("google-drive", "Google Drive", "https://www.googleapis.com/drive/v3", ["drive.readonly"], ["drive"]),
  google("google-calendar", "Google Calendar", "https://www.googleapis.com/calendar/v3", ["calendar.readonly"], ["calendar.readonly", "calendar.events"]),
  {
    id: "github-api", name: "GitHub", url: "https://api.github.com", category: "development", auth: ["bearer", "vercel-connect"], service: "github", method: null,
    builtin: { service: "github", subjects: ["app", "user"], scopes: {}, note: "Uses Vercel's managed GitHub app. Install it on your account or organization when creating the connector. Permissions are set on the GitHub app." },
  },
  {
    id: "slack-api", name: "Slack", url: "https://slack.com/api", category: "productivity", auth: ["bearer", "vercel-connect"], service: "slack", method: "slack-app",
    builtin: {
      service: "slack", subjects: ["app", "user"],
      scopes: { user: [{ label: "Read and write", scopes: [...SLACK_READ, "chat:write", "reactions:write"] }, { label: "Read only", scopes: SLACK_READ }] },
      note: "Uses Vercel's managed Slack app. Install it in your workspace when creating the connector, and invite the app to the channels it should read.",
    },
  },
];

// Every MCP URL answered an MCP initialize request (or an MCP OAuth challenge) on 2027-01-01.
// Whether a server registers OAuth clients was read from its public metadata on the same day.
const SERVERS: CatalogEntry[] = [
  oauth("notion", "Notion", "https://mcp.notion.com/mcp", "productivity", false, "notion"),
  oauth("linear", "Linear", "https://mcp.linear.app/mcp", "development", true),
  manual("github", "GitHub MCP", "https://api.githubcopilot.com/mcp/", "development", true, {
    setup: "https://github.com/settings/developers", note: "GitHub doesn't register apps automatically. A personal access token is simpler. For OAuth, create an OAuth app or GitHub App with this callback URL.",
  }),
  oauth("vercel", "Vercel", "https://mcp.vercel.com", "development", false, undefined, approved("Vercel")),
  oauth("sentry", "Sentry", "https://mcp.sentry.dev/mcp", "development"),
  oauth("neon", "Neon", "https://mcp.neon.tech/mcp", "development", true),
  oauth("supabase", "Supabase", "https://mcp.supabase.com/mcp", "development", true),
  oauth("atlassian", "Atlassian", "https://mcp.atlassian.com/v2/mcp", "development"),
  oauth("cloudflare", "Cloudflare", "https://mcp.cloudflare.com/mcp", "development", true),
  oauth("posthog", "PostHog", "https://mcp.posthog.com/mcp", "development", true),
  oauth("prisma", "Prisma", "https://mcp.prisma.io/mcp", "development"),
  oauth("stripe", "Stripe", "https://mcp.stripe.com", "business", true),
  oauth("paypal", "PayPal", "https://mcp.paypal.com/mcp", "business"),
  oauth("square", "Square", "https://mcp.squareup.com/mcp", "business", false, undefined, approved("Square")),
  manual("hubspot", "HubSpot", "https://mcp.hubspot.com", "business", false, {
    setup: "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
    note: "HubSpot doesn't register apps automatically. Create an MCP auth app in your HubSpot developer settings with this redirect URL.",
  }),
  oauth("intercom", "Intercom", "https://mcp.intercom.com/mcp", "business"),
  oauth("figma", "Figma", "https://mcp.figma.com/mcp", "design", false, undefined, approved("Figma")),
  oauth("canva", "Canva", "https://mcp.canva.com/mcp", "design", false, undefined, approved("Canva")),
  oauth("miro", "Miro", "https://mcp.miro.com", "design"),
  oauth("webflow", "Webflow", "https://mcp.webflow.com/mcp", "design"),
  oauth("zapier", "Zapier", "https://mcp.zapier.com/api/v1/connect", "productivity"),
  oauth("airtable", "Airtable", "https://mcp.airtable.com/mcp", "productivity", true),
  manual("asana", "Asana", "https://mcp.asana.com/v2/mcp", "productivity", false, {
    setup: "https://app.asana.com/0/my-apps", note: "Asana doesn't register apps automatically. Create an MCP app in the Asana developer console with this redirect URL.",
  }),
  oauth("monday", "monday.com", "https://mcp.monday.com/mcp", "productivity"),
  manual("slack", "Slack MCP", "https://mcp.slack.com/mcp", "productivity", false, {
    setup: "https://api.slack.com/apps", note: "Slack doesn't register apps automatically. Create a Slack app, enable MCP for it and add this redirect URL.",
  }),
  oauth("granola", "Granola", "https://mcp.granola.ai/mcp", "productivity"),
  { ...open("deepwiki", "DeepWiki", "https://mcp.deepwiki.com/mcp"), readOnly: ["ask_wiki_question", "read_wiki_contents", "read_wiki_structure"] },
  // These two work without an account. Signing in is optional.
  open("context7", "Context7", "https://mcp.context7.com/mcp", ["oauth", "bearer"]),
  open("huggingface", "Hugging Face", "https://huggingface.co/mcp", ["oauth", "bearer"], { scopes: ["openid", "profile", "read-mcp", "read-repos"] }),
];

export const CATALOG: CatalogEntry[] = [...BUILTINS, ...SERVERS];
