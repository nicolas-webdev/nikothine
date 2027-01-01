import type { Issue } from "./issues";
import { type Route, link } from "./route";
import type { IconName } from "./ui";

export type Tab = {
  /** The hash route without `#/`. */
  route: string;
  label: string;
  /** The name of the screen in the window title and in search. */
  title?: string;
  /** Other routes that belong to this tab. */
  also?: string[];
};

export type SectionId = "home" | "agents" | "profiles" | "sync" | "activity";
export type Section = { id: SectionId; title: string; icon: IconName; tabs: Tab[] };

/** The five places of the sidebar, in the order of ⌘1 to ⌘5. A page below a tab's route belongs to that tab. */
export const SECTIONS: Section[] = [
  { id: "home", title: "Home", icon: "home", tabs: [{ route: "", label: "Home" }] },
  {
    id: "agents", title: "Agents", icon: "agents",
    tabs: [
      { route: "agents", label: "Overview", title: "Agents" },
      { route: "skills", label: "Skills" },
      { route: "mcp", label: "MCP servers" },
      { route: "gateway", label: "Shared connectors" },
      { route: "instructions", label: "Instructions" },
      { route: "discover", label: "Discover" },
    ],
  },
  {
    id: "profiles", title: "Profiles", icon: "profiles",
    tabs: [
      { route: "profiles", label: "Skill profiles", title: "Profiles" },
      { route: "mcp/sets", label: "Server sets" },
      { route: "setup", label: "Snapshots", also: ["project"] },
    ],
  },
  {
    id: "sync", title: "Sync", icon: "sync",
    tabs: [
      { route: "sync", label: "Between agents", title: "Sync" },
      { route: "sync/github", label: "GitHub", title: "GitHub sync" },
      { route: "sync/machines", label: "Machines", title: "Sync between machines" },
      { route: "compare", label: "Compare", title: "Compare machines" },
      { route: "library", label: "Library" },
      { route: "machines", label: "Manage machines" },
    ],
  },
  {
    id: "activity", title: "Activity", icon: "activity",
    tabs: [
      { route: "repair", label: "Problems" },
      { route: "activity", label: "History" },
      { route: "monitoring", label: "Monitoring" },
    ],
  },
];

export const hrefOf = (route: string) => link(route ? route.split("/") : []);

const under = (path: string, route: string) => path === route || (route !== "" && path.startsWith(`${route}/`));

/** The section and tab of a route. The longest match wins, so `mcp/sets` is not under `mcp`. */
export function locate(path: string[]): { section: Section; tab: Tab } | null {
  const joined = path.join("/");
  let best: { section: Section; tab: Tab; length: number } | null = null;
  for (const section of SECTIONS) {
    for (const tab of section.tabs) {
      for (const route of [tab.route, ...(tab.also ?? [])]) {
        if (under(joined, route) && (!best || route.length > best.length)) best = { section, tab, length: route.length };
      }
    }
  }
  return best && { section: best.section, tab: best.tab };
}

/** The problems you can act on. Warnings that only a skill's makers can solve are not counted. */
export function actionable(issues: Issue[]): Issue[] {
  return issues.filter((issue) => !issue.sourceOnly);
}

/** Where a section opens. Activity opens on the problems while there are any. */
export function entry(section: Section, problems: number): string {
  if (section.id === "activity") return hrefOf(problems > 0 ? "repair" : "activity");
  return hrefOf(section.tabs[0]!.route);
}

/** `⌘3` for the third section. */
export function keysOf(section: Section): string {
  return `⌘${SECTIONS.indexOf(section) + 1}`;
}

/** Screens that open without a coding agent. */
const WITHOUT_AGENTS = ["", "agents", "monitoring", "library", "machines", "machine", "compare", "sync", "profiles", "activity", "setup", "project", "settings", "gateway"];
/** Screens that show their own content without a scan. */
const WITHOUT_SCAN = ["machine", "machines", "monitoring"];
const KNOWN = new Set([...WITHOUT_AGENTS, "discover", "skills", "mcp", "instructions", "repair"]);

const TITLES: Record<string, string> = { project: "Project setup", settings: "Settings", machine: "Machine" };

/** What the window shows for a route. An unknown route shows Home. */
export function place(route: Pick<Route, "path">) {
  const path = KNOWN.has(route.path[0] ?? "") ? route.path : [];
  const [screen = "", name] = path;
  const at = locate(path);
  return {
    path,
    screen,
    name,
    at,
    title: TITLES[path.join("/")] ?? TITLES[screen] ?? at?.tab.title ?? at?.tab.label ?? "Home",
    // The tabs of these are one screen, which keeps what you pasted or chose.
    page: ["discover", "sync", "settings", "profiles"].includes(screen) ? screen : path.join("/"),
    needsAgents: screen === "agents" ? !!name : !WITHOUT_AGENTS.includes(screen),
    alone: WITHOUT_SCAN.includes(screen),
  };
}

/** Whether the bar at the bottom reports the last change. Repair and Project setup show their errors themselves. */
export function showsLastChange(screen: string, changes: { last: unknown; error: string | null }, shown: boolean): boolean {
  if (changes.last) return true;
  return !!changes.error && !(shown && (screen === "repair" || screen === "project"));
}

/** Where Undo leads, or `null` to stay. From a receipt, a repair returns to its problem and anything else to History. */
export function afterUndo(from: string[], fix: string, own: boolean, exists: boolean): string | null {
  if (!own && exists) return link(["repair", fix]);
  return from[0] === "repair" && from[1] ? hrefOf("activity") : null;
}
