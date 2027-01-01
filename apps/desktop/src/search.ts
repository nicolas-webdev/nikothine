import { backendText, label, t } from "./i18n";
import { order, plural } from "./words";
import type { Issue } from "./issues";
import { SECTIONS, type SectionId, actionable, entry, keysOf } from "./nav";
import { link } from "./route";
import { isLoaded } from "./summary";
import type { AgentId, Scan } from "./types";
import type { IconName } from "./ui";

/** Something the toolbar does itself instead of opening a page. */
export type Command = "read" | "shortcuts";

export type Hit = { href: string; text: string; sub?: string; keys?: string | undefined } & (
  | { kind: "agent"; agent: AgentId }
  | { kind: "problem"; issue: Issue }
  | { kind: "skill" }
  | { kind: "server"; agents: AgentId[] }
  | { kind: "action"; icon: IconName; run?: Command }
  | { kind: "screen"; icon: IconName }
  | { kind: "discover"; icon: IconName }
);

/** `also` holds other names of a screen, such as the ones it had before. */
type Place = { section?: SectionId; text: string; sub: string; href: string; icon: IconName; words: string; keys?: string | undefined; also?: string[] };

const EACH = 6;

const section = (id: SectionId) => SECTIONS.find((s) => s.id === id)!;
const main = (id: SectionId, sub: string, words: string, also: string[] = []): Place => {
  const s = section(id);
  return { section: id, text: s.title, sub, href: entry(s, 0), icon: s.icon, words, keys: keysOf(s), also: [id, ...also] };
};

/** The five sections first, then every other screen. */
const screens: Place[] = [
  main("home", "What needs you next, and your agents", "overview status start"),
  main("agents", "Every coding agent on this machine", "all list every coding agent installed", ["All agents", "Overview", "Installed"]),
  main("profiles", "Sets of skills switched together", "preset import export share", ["Skill profiles"]),
  main("sync", "Compare skills and MCP servers across agents", "configuration settings copy same everywhere harness", ["Between agents", "Share"]),
  main("activity", "Problems, changes and monitoring", "timeline undo", ["Health"]),
  { text: "Skills", sub: "Agents · Every skill, its copies and use", href: link(["skills"]), icon: "skills", words: "map table list copies usage" },
  { text: "MCP servers", sub: "Agents · Which agent has which server", href: link(["mcp"]), icon: "mcp", words: "connectors zapier tools" },
  { text: "Shared connectors", sub: "Agents · Sign in once for every agent", href: link(["gateway"]), icon: "globe", words: "gateway oauth approvals pair dashboard integrations", also: ["Gateway"] },
  { text: "Instructions", sub: "Agents · What each agent reads before you type", href: link(["instructions"]), icon: "instructions", words: "rules tokens agents.md claude.md" },
  { text: "Discover", sub: "Agents · Find skills and MCP servers to add", href: link(["discover"]), icon: "compass", words: "add install new find marketplace browse github directory store registry" },
  { text: "Server sets", sub: "Profiles · Save and switch groups of MCP servers", href: link(["mcp", "sets"]), icon: "profiles", words: "MCP tools profile task preset batch toggle on off" },
  { text: "Snapshots", sub: "Profiles · Combine skill profiles, server switches and Library copies", href: link(["setup"]), icon: "profiles", words: "sync all restore baseline", also: ["Setups", "Setup"] },
  { text: "Project setup", sub: "Profiles · Choose instructions for one Git checkout", href: link(["project"]), icon: "folder", words: "repository Claude local" },
  { text: "GitHub sync", sub: "Sync · See what goes up and what comes down", href: link(["sync", "github"]), icon: "globe", words: "backup cloud repository upload download push pull", also: ["GitHub", "Sync with GitHub"] },
  { text: "Sync between machines", sub: "Sync · Check other machines and copy over SSH", href: link(["sync", "machines"]), icon: "server", words: "configuration settings ssh copy", also: ["Machines", "Direct transfer", "Transfer over SSH", "Set up a machine"] },
  { text: "Compare machines", sub: "Sync · Skills, instructions and servers across Macs", href: link(["compare"]), icon: "server", words: "diff copies fleet swap", also: ["Compare"] },
  { text: "Library", sub: "Sync · Your own copies, updates and who gets them", href: link(["library"]), icon: "folder", words: "master source upstream drift" },
  { text: "Manage machines", sub: "Sync · SSH machines and their installations", href: link(["machines"]), icon: "laptop", words: "ssh remote host update install latest version app add connect" },
  { text: "Problems", sub: "Activity · What is broken and how to repair it", href: link(["repair"]), icon: "repair", words: "fix broken issues", also: ["Repair", "Repairs"] },
  { text: "History", sub: "Activity · Changes, restarts and undo", href: link(["activity"]), icon: "clock", words: "timeline undo log recently fixed", also: ["Undo"] },
  { text: "Monitoring", sub: "Activity · Watched folders and automatic checks", href: link(["monitoring"]), icon: "activity", words: "watch notify automatic repair", also: ["Notifications"] },
  { text: "Settings", sub: "Appearance, updates and GitHub sync", href: link(["settings"]), icon: "settings", words: "preferences options", keys: "⌘," },
  { text: "Machine details", sub: "CPU, memory and disk of this machine", href: link(["machine"]), icon: "laptop", words: "cpu memory disk resources hostname", also: ["Machine"] },
  { text: "Appearance", sub: "Settings · Light, dark or follow macOS", href: link(["settings", "appearance"]), icon: "settings", words: "theme dark light mode colour color language locale english", also: ["Display language", "Language", "Theme", "日本語", "English"] },
  { text: "App updates", sub: "Settings · Update nikothine everywhere", href: link(["settings", "updates"]), icon: "download", words: "update upgrade version latest build", also: ["Updates"] },
  { text: "Command-line tools", sub: "Settings · Versions and update commands", href: link(["settings", "tools"]), icon: "terminal", words: "cli version channel prerelease update agents" },
  { text: "Shared rules and skills", sub: "Settings · Propose changes to a team repository", href: link(["settings", "sources"]), icon: "share", words: "pull request repository team share" },
  { text: "About nikothine", sub: "Settings · Version, documentation and support", href: link(["settings", "about"]), icon: "info", words: "website changelog license licence bug feedback support", also: ["About"] },
];

/** Things you come to do, wherever you are. */
const actions: (Place & { run?: Command })[] = [
  { text: "Add a skill", sub: "Search skills.sh or paste a repository", href: link(["discover", "skills"]), icon: "plus", words: "install new skill find get download skills.sh" },
  { text: "Connect an MCP server", sub: "Search the registry or paste a setup", href: link(["discover", "servers"]), icon: "mcp", words: "add install new server connect tool registry json" },
  { text: "Read again", sub: "Read every agent folder from disk", href: "", run: "read", icon: "reload", words: "refresh rescan scan reload again", also: ["Refresh", "Scan"], keys: "⌘R" },
  { text: "Save current as Profile", sub: "Start with the skills your agents load now", href: link(["profiles", "new"], { from: "current" }), icon: "profiles", words: "snapshot loaded skills" },
  { text: "Save snapshot", sub: "Keep today's skill and server switches", href: link(["setup"], { save: "1" }), icon: "profiles", words: "baseline setup backup" },
  { text: "Keyboard shortcuts", sub: "Every key the window answers to", href: "", run: "shortcuts", icon: "keyboard", words: "keys help hotkeys", keys: "?" },
  { text: "T3 Code and Orca", sub: "See which settings come from your agents", href: link(["agents"], { view: "apps" }), icon: "agents", words: "coding apps providers t3code" },
];

/** Search accepts the original name as well as the localized label. */
function localize<T extends Place>(item: T): T {
  const aliases = item.also ?? [];
  return {
    ...item, text: label(item.text), sub: label(item.sub),
    also: [...new Set([item.text, ...aliases, ...aliases.map(label)])],
  };
}

export const SCREENS = screens.map(localize);
export const ACTIONS = actions.map(localize);

function screenHit(s: Place, problems: number): Hit {
  const activity = section("activity");
  const href = s.section === "activity" ? entry(activity, problems) : s.href;
  return { kind: "screen", icon: s.icon, text: s.text, sub: s.sub, href, keys: s.keys };
}

/** What the field offers before you type: what to do, then where to go. */
export function quick(problems = 0): Hit[] {
  return [
    ...ACTIONS.slice(0, 3).map(actionHit),
    ...SCREENS.slice(0, SCREENS.findIndex((s) => s.href === link(["settings"])) + 1).map((s) => screenHit(s, problems)),
  ];
}

function actionHit(a: (typeof ACTIONS)[number]): Hit {
  return { kind: "action", icon: a.icon, text: a.text, sub: a.sub, href: a.href, keys: a.keys, ...(a.run ? { run: a.run } : {}) };
}

// Accept full-width Latin input and half-width katakana from a Japanese IME.
const searchKey = (value: string) => value.normalize("NFKC").toLowerCase();

/** 0 for the exact name, 1 for an exact other name, 2 for the start of the name, 3 for the start of another. */
function named(s: Place, wanted: string): number | null {
  const name = searchKey(s.text);
  const others = (s.also ?? []).map(searchKey);
  if (name === wanted) return 0;
  if (others.includes(wanted)) return 1;
  if (name.startsWith(wanted)) return 2;
  return others.some((other) => other.startsWith(wanted)) ? 3 : null;
}

/**
 * Screens whose name is or starts with the text, then agents, problems, skills, servers, actions and
 * other screens. A name that starts with the text comes before one that holds it. Searching Discover is always the last offer.
 */
export function search(text: string, scan: Scan, issues: Issue[]): Hit[] {
  const raw = text.trim();
  const wanted = searchKey(raw);
  if (!wanted) return [];
  const best = <T,>(all: T[], name: (one: T) => string, extra: (one: T) => string = () => ""): T[] => {
    const places = new Map<T, number>();
    for (const one of all) {
      const at = searchKey(name(one)).indexOf(wanted);
      const place = at >= 0 ? at : searchKey(extra(one)).indexOf(wanted) >= 0 ? Infinity : -1;
      if (place >= 0) places.set(one, place);
    }
    return [...places.keys()]
      .sort((a, b) => Number(places.get(a)! > 0) - Number(places.get(b)! > 0) || order(name(a), name(b)))
      .slice(0, EACH);
  };
  const first = SCREENS.flatMap((s) => {
    const rank = named(s, wanted);
    return rank === null ? [] : [{ s, rank }];
  }).sort((a, b) => a.rank - b.rank).slice(0, EACH).map(({ s }) => s);
  const problems = actionable(issues).length;
  const local: Hit[] = [
    ...first.map((s) => screenHit(s, problems)),
    ...best(scan.agents, (a) => a.name).map(
      (a): Hit => ({ kind: "agent", agent: a.id, text: a.name, sub: t("Agent"), href: link(["agents", a.id]) }),
    ),
    ...best(issues, (i) => backendText(i.title), (i) => i.title).map(
      (issue): Hit => ({ kind: "problem", issue, text: backendText(issue.title), sub: issue.effect === "blocks" ? t("Problem · blocks") : t("Problem · limits"), href: link(["repair", issue.key]) }),
    ),
    ...best(scan.skills, (s) => s.name).map((s): Hit => {
      const loaded = s.cells.filter((c) => c.entries.some(isLoaded)).length;
      return { kind: "skill", text: s.name, sub: loaded ? t("Skill · loaded in {agents}", { agents: plural(loaded, "agent") }) : t("Skill · not loaded"), href: link(["skills", s.name]) };
    }),
    ...best(scan.servers ?? [], (s) => s.name, (s) => s.target ?? "").map((s): Hit => {
      const agents = [...new Set(s.places.map((p) => p.agent))];
      const only = agents.length === 1 ? agents : [];
      return { kind: "server", agents, text: s.name, sub: s.remote ? t("MCP server · remote") : t("MCP server"), href: link(["mcp", ...only], { q: s.name }) };
    }),
    ...best(ACTIONS, (a) => a.text, (a) => `${a.sub} ${a.words} ${(a.also ?? []).join(" ")}`).map(actionHit),
    ...best(SCREENS.filter((s) => named(s, wanted) === null), (s) => s.text, (s) => `${(s.also ?? []).join(" ")} ${s.words}`)
      .map((s) => screenHit(s, problems)),
  ];
  if (wanted.length < 2) return local;
  return [
    ...local,
    { kind: "discover", icon: "compass", text: t("Search Discover for “{query}”", { query: raw }), sub: t("Skills on skills.sh"), href: link(["discover", "skills"], { q: raw }) },
    { kind: "discover", icon: "mcp", text: t("Search MCP servers for “{query}”", { query: raw }), sub: t("The official MCP registry"), href: link(["discover", "servers"], { q: raw }) },
  ];
}
