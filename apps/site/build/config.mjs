// Everything about the site that may change lives here: addresses, version,
// license wording, the install command and the list of pages.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = path.resolve(siteRoot, "../..");

const pkg = JSON.parse(readFileSync(path.join(siteRoot, "package.json"), "utf8"));

// The addresses written in the docs. Builds for a fork replace them.
export const upstream = {
  repo: "nicolas-webdev/nikothine",
  url: "https://nicolas-webdev.github.io/nikothine",
};

/** The one-click deploy page for the gateway in `slug` (owner/name). */
export function deployUrl(slug) {
  const source = encodeURIComponent(`https://github.com/${slug}/tree/main/apps/gateway`);
  return (
    `https://vercel.com/new/clone?repository-url=${source}` +
    "&project-name=nikothine-gateway&repository-name=nikothine-gateway" +
    "&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D" +
    "&env=GATEWAY_PASSWORD" +
    "&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway." +
    "&demo-title=nikothine%20gateway"
  );
}

/**
 * Reads SITE_URL (the public address, path included) and SITE_REPO (owner/name).
 * `base` is the path the site is served under, such as "/nikothine", or "".
 */
export function addresses(env = process.env) {
  const slug = env.SITE_REPO?.trim() || upstream.repo;
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(slug)) throw new Error(`SITE_REPO must look like owner/name, not "${slug}"`);
  const [owner, name] = slug.split("/");
  const host = `${owner.toLowerCase()}.github.io`;
  const fallback =
    slug === upstream.repo ? upstream.url : name.toLowerCase() === host ? `https://${host}` : `https://${host}/${name}`;
  const given = env.SITE_URL?.trim() || fallback;
  let parsed;
  try {
    parsed = new URL(given);
  } catch {
    throw new Error(`SITE_URL must be a full address such as ${upstream.url}, not "${given}"`);
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.search || parsed.hash || parsed.username || parsed.password) {
    throw new Error(`SITE_URL must be a plain http or https address, not "${given}"`);
  }
  const base = parsed.pathname.replace(/\/+$/, "");
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(base)) throw new Error(`SITE_URL has an unsupported path: "${base}"`);
  return { slug, name, repo: `https://github.com/${slug}`, url: `${parsed.origin}${base}`, base };
}

const { slug, name: repoName, repo, url, base } = addresses();
const install = `curl -fsSL ${repo}/releases/latest/download/install.sh | sh`;

/** The public path of a route inside the site. */
export const withBase = (route, prefix = base) => `${prefix}${route}`;

export const site = {
  name: "nikothine",
  url,
  base,
  repo,
  repoName,
  branch: "main",
  version: pkg.version,
  tagline: "One home for every coding agent's setup",
  headline: "Every coding agent. One setup.",
  subhead:
    "See, fix and sync the skills, MCP servers and instructions of Claude Code, Codex, Grok Build, OpenCode and more, on every machine you use.",
  install,
  installWith: (flags) => `${install} -s -- ${flags}`,
  releases: `${repo}/releases`,
  latest: `${repo}/releases/latest`,
  download: (asset) => `${repo}/releases/latest/download/${asset}`,
  issues: `${repo}/issues`,
  newIssue: `${repo}/issues/new/choose`,
  security: `${repo}/security/advisories/new`,
  contributing: `${repo}/blob/main/CONTRIBUTING.md`,
  deployGateway: deployUrl(slug),
  colors: { light: "#fafaf9", dark: "#161718", action: "#1a7a51" },
};

// GitHub Pages cannot send headers, so this goes in a meta tag.
// frame-ancestors is left out because browsers ignore it there.
export const csp =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";

// The only place on the site that describes the license.
export const license = {
  name: "MIT License",
  url: `${repo}/blob/main/LICENSE`,
  short: "Free and open source under the MIT license",
  kind: "Free and open source",
  question: "Is nikothine free?",
  answer:
    "Yes. nikothine is free and open source under the MIT license. You can use, change and share it, including for commercial work, as long as you keep the license notice.",
  // Used in structured data. Set to null to leave the offer out.
  offer: { price: "0", currency: "USD", description: "Free and open source under the MIT license" },
};

/** The same wording in Japanese. */
export const licenseJa = {
  short: "MIT ライセンスで公開している、無料のオープンソースソフトウェアです",
  kind: "無料・オープンソース",
  question: "nikothine は無料ですか。",
  answer:
    "はい。nikothine は MIT ライセンスで公開している、無料のオープンソースソフトウェアです。ライセンス表示を残せば、商用の仕事を含めて、利用、改変、再配布ができます。",
};

// English keeps its addresses at the root. Every other language lives under
// its prefix and reads its own copies of the markdown.
export const languages = {
  en: { code: "en", prefix: "", docsDir: "docs", changelogFile: "CHANGELOG.md" },
  ja: { code: "ja", prefix: "/ja", docsDir: "docs/ja", changelogFile: "CHANGELOG.ja.md" },
};

export const agents = {
  managed: [
    { name: "Claude Code", home: "~/.claude", skills: "~/.claude/skills", rules: "~/.claude/CLAUDE.md", mcp: "~/.claude.json" },
    { name: "Codex", home: "~/.codex", skills: "~/.codex/skills", rules: "~/.codex/AGENTS.md", mcp: "~/.codex/config.toml" },
    { name: "Grok Build", home: "~/.grok", skills: "~/.grok/skills", rules: "~/.grok/AGENTS.md", mcp: "~/.grok/config.toml" },
    { name: "OpenCode", home: "~/.config/opencode", skills: "~/.config/opencode/skills", rules: "~/.config/opencode/AGENTS.md", mcp: "~/.config/opencode/opencode.json" },
    { name: "Antigravity", home: "~/.gemini/config", skills: "~/.gemini/config/skills", rules: "~/.gemini/GEMINI.md", mcp: "~/.gemini/config/mcp_config.json" },
    { name: "fx", home: "~/.fx", skills: "~/.fx/skills", rules: "~/.fx/AGENTS.md", mcp: "~/.fx/mcp.json" },
  ],
  readOnly: ["Gemini CLI", "GitHub Copilot CLI"],
  mcpSwitching: ["Codex", "Grok Build", "OpenCode"],
};

const mac = (id, arch, chip) => ({
  id,
  icon: "laptop",
  title: chip === "Intel" ? "Intel Mac" : `Mac with ${chip}`,
  needs: "macOS 13 or later",
  includes: "Desktop app, with the command-line tool available separately or through the installer",
  files: [
    { asset: `nikothine-macos-${arch}.dmg`, label: `${chip} disk image`, note: ".dmg, drag to Applications", primary: true },
    { asset: `nikothine-macos-${arch}.app.tar.gz`, label: "App archive", note: ".app.tar.gz" },
    { asset: `nikothine-cli-macos-${arch}.tar.gz`, label: "Command-line tool only", note: ".tar.gz" },
  ],
});

export const downloads = [
  mac("mac", "arm64", "Apple silicon"),
  mac("mac-intel", "x64", "Intel"),
  {
    id: "linux",
    icon: "server",
    title: "Linux",
    needs: "arm64 or x64",
    includes: "Command-line tool and SSH helper, no desktop app",
    files: [
      { asset: "nikothine-cli-linux-arm64.tar.gz", label: "Linux arm64", note: ".tar.gz" },
      { asset: "nikothine-cli-linux-x64.tar.gz", label: "Linux x64", note: ".tar.gz" },
    ],
  },
];

export const releaseFiles = [
  { asset: "SHA256SUMS", note: "Checksums for every download" },
  { asset: "release.json", note: "Release manifest used for updates" },
  { asset: "release.json.sig", note: "ed25519 signature of the manifest" },
];

// Docs shown in the sidebar, in reading order. Titles here are short labels
// and stand in while a file is missing. Group names and the labels of other
// languages are in build/locales/.
export const docGroups = [
  { id: "start", docs: [["getting-started", "Getting started"], ["guide", "Guide"]] },
  {
    id: "setup",
    docs: [["skills", "Skills"], ["mcp-servers", "MCP servers"], ["profiles", "Profiles"], ["repair", "Repair"]],
  },
  {
    id: "machines",
    docs: [["sync", "Sync"], ["machines", "Machines"], ["gateway", "Gateway"]],
  },
  {
    id: "reference",
    docs: [["cli", "Command line"], ["updates", "Updates"], ["privacy", "Privacy"], ["faq", "FAQ"], ["troubleshooting", "Troubleshooting"]],
  },
];

export const docSlugs = docGroups.flatMap((g) => g.docs.map(([slug]) => slug));

// Rendered so that links to them work, but kept out of the sidebar.
export const contributorSlugs = ["architecture", "design", "app-data", "agent-inspection", "releasing", "localization"];

export const screenshots = ["home", "skills", "skill", "mcp", "profiles", "sync", "repair", "discover", "gateway", "dashboard"];

export const trailer = {
  video: "assets/media/trailer-web.mp4",
  poster: "assets/media/trailer-poster.jpg",
  videoUrl: "/media/trailer.mp4",
  posterUrl: "/media/trailer-poster.jpg",
};
