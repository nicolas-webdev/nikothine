import type { ServerTarget } from "./types";

/** Places to start from before you search. */
export const COLLECTIONS: { repo: string; title: string; about: string; /** Words that pick the drawings of its cover. */ topics: [string, string, string] }[] = [
  { repo: "anthropics/skills", title: "Anthropic", about: "Documents, design and presentations", topics: ["document", "design", "slides"] },
  { repo: "openai/skills", title: "OpenAI", about: "Tools and workflows for Codex", topics: ["code", "git", "docs"] },
  { repo: "github/awesome-copilot", title: "GitHub", about: "Community workflows for Copilot", topics: ["github", "people team", "test"] },
  { repo: "supabase/agent-skills", title: "Supabase", about: "Postgres and database design", topics: ["database", "security", "code"] },
  { repo: "obra/superpowers", title: "Superpowers", about: "Planning, testing and debugging", topics: ["plan", "test", "debug code"] },
  { repo: "vercel-labs/agent-skills", title: "Vercel", about: "React, web design and deployments", topics: ["web", "react", "deploy"] },
];

const web = (url: string): ServerTarget => ({ kind: "remote", url });
const npx = (name: string): ServerTarget => ({ kind: "program", command: ["npx", "-y", name] });

/** Servers that their own makers run or publish, and that need no key in a file. */
export const SERVERS: { name: string; title: string; about: string; target: ServerTarget; signIn?: true }[] = [
  { name: "notion", title: "Notion", about: "Search and edit your workspace", target: web("https://mcp.notion.com/mcp"), signIn: true },
  { name: "linear", title: "Linear", about: "Issues, projects and comments", target: web("https://mcp.linear.app/mcp"), signIn: true },
  { name: "figma", title: "Figma", about: "Designs as context for code", target: web("https://mcp.figma.com/mcp"), signIn: true },
  { name: "sentry", title: "Sentry", about: "Errors and traces of your projects", target: web("https://mcp.sentry.dev/mcp"), signIn: true },
  { name: "stripe", title: "Stripe", about: "Payments and customer records", target: web("https://mcp.stripe.com"), signIn: true },
  { name: "zapier", title: "Zapier", about: "Actions in thousands of apps", target: web("https://mcp.zapier.com/api/v1/connect"), signIn: true },
  { name: "atlassian", title: "Atlassian", about: "Jira issues and Confluence pages", target: web("https://mcp.atlassian.com/v2/mcp"), signIn: true },
  { name: "supabase", title: "Supabase", about: "Read-only access to project data", target: web("https://mcp.supabase.com/mcp?read_only=true"), signIn: true },
  { name: "context7", title: "Context7", about: "Up-to-date library documentation", target: web("https://mcp.context7.com/mcp") },
  { name: "deepwiki", title: "DeepWiki", about: "Ask about public repositories", target: web("https://mcp.deepwiki.com/mcp") },
  { name: "cloudflare-docs", title: "Cloudflare Docs", about: "Search Cloudflare documentation", target: web("https://docs.mcp.cloudflare.com/mcp") },
  { name: "hugging-face", title: "Hugging Face", about: "Models, datasets and papers", target: web("https://huggingface.co/mcp") },
  { name: "microsoft-learn", title: "Microsoft Learn", about: "Microsoft docs and code samples", target: web("https://learn.microsoft.com/api/mcp") },
  { name: "playwright", title: "Playwright", about: "Test pages in a browser", target: npx("@playwright/mcp@latest") },
  { name: "chrome-devtools", title: "Chrome DevTools", about: "Inspect and measure pages in Chrome", target: npx("chrome-devtools-mcp@latest") },
  { name: "vercel", title: "Vercel", about: "Projects, deployments and logs", target: web("https://mcp.vercel.com"), signIn: true },
];

export const SKILL_TOPICS = ["frontend design", "testing", "code review", "documents", "spreadsheets", "writing", "security", "databases", "research"];
export const SERVER_TOPICS = ["github", "browser", "database", "documentation", "calendar", "search", "email", "monitoring", "analytics"];
