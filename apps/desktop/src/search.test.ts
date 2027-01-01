import { expect, test } from "vitest";
import type { Issue } from "./issues";
import { SECTIONS, hrefOf } from "./nav";
import { parse } from "./route";
import { SCREENS, quick, search } from "./search";
import type { Scan } from "./types";

const loaded = { agent: "codex", colour: "green", entries: [{ load: { state: "loaded" } }] };
const scan = {
  agents: [{ id: "codex", name: "Codex" }],
  skills: [
    { name: "my-code", cells: [loaded] },
    { name: "code/review", cells: [] },
    { name: "docs", cells: [] },
  ],
  servers: [
    { name: "github", target: "https://api.githubcopilot.com/mcp", remote: true, places: [{ agent: "codex" }] },
    { name: "linear", target: "npx linear-mcp", remote: false, places: [{ agent: "codex" }, { agent: "claude_code" }] },
  ],
} as unknown as Scan;
const issues = [{ key: "loads-twice", title: "Codex reads the same rules twice", effect: "limits" }] as Issue[];

const local = (text: string) => search(text, scan, issues).filter((h) => h.kind !== "discover");

test("agents come first, then problems, then skills that start with the text", () => {
  expect(local(" CODE ").map((h) => h.text)).toEqual([
    "Codex",
    "Codex reads the same rules twice",
    "code/review",
    "my-code",
    "T3 Code and Orca",
  ]);
});

test("a result opens its own page, also with a slash in the name", () => {
  expect(local("review").map((h) => h.href)).toEqual(["#/skills/code%2Freview"]);
});

test("no text finds nothing", () => {
  expect(search("  ", scan, issues)).toEqual([]);
});

test("both coding apps lead to the setup guide", () => {
  for (const name of ["T3 Code", "Orca"]) {
    expect(local(name)[0]).toMatchObject({ kind: "action", href: "#/agents?view=apps" });
  }
});

test("a screen named by the text comes before problems, skills and servers", () => {
  const drift = [{ key: "drift", title: "verify-drift is out of sync", effect: "limits" }] as Issue[];
  expect(search("sync", scan, drift)[0]).toMatchObject({ kind: "screen", text: "Sync", href: "#/sync" });
  expect(search("sy", scan, drift)[0]).toMatchObject({ kind: "screen", text: "Sync" });
  expect(local("github")[0]).toMatchObject({ kind: "screen", href: "#/sync/github" });
  expect(local("machines").map((h) => h.href)).toEqual(["#/sync/machines", "#/compare", "#/machines"]);
});

test("looser screen matches come after agents, problems and skills", () => {
  const more = { ...scan, skills: [{ name: "servers-helper", cells: [] }] } as unknown as Scan;
  expect(search("servers", more, []).slice(0, 2).map((h) => [h.kind, h.text])).toEqual([["skill", "servers-helper"], ["screen", "MCP servers"]]);
});

test.each([
  ["repair", "#/repair"], ["rep", "#/repair"], ["setups", "#/setup"], ["compare machines", "#/compare"],
  ["direct transfer", "#/sync/machines"], ["transfer over ssh", "#/sync/machines"], ["sync with github", "#/sync/github"],
  ["all agents", "#/agents"], ["machines", "#/sync/machines"], ["manage machines", "#/machines"], ["history", "#/activity"], ["snapshots", "#/setup"],
])("%s opens %s", (text, href) => {
  expect(local(text)[0]).toMatchObject({ kind: "screen", href });
});

test("every tab can be found", () => {
  const found = new Set(SCREENS.map((s) => hrefOf(parse(s.href).path.join("/"))));
  for (const tab of SECTIONS.flatMap((s) => s.tabs)) expect(found).toContain(hrefOf(tab.route));
});

test("a screen keyword finds a screen that does not hold the word in its title", () => {
  expect(local("zapier").map((h) => h.text)).toEqual(["MCP servers"]);
});

test("MCP servers are found by name and open the list filtered to them", () => {
  const [hit] = local("linear");
  expect(hit).toMatchObject({ kind: "server", text: "linear", agents: ["codex", "claude_code"], href: "#/mcp?q=linear" });
  expect(local("github").find((h) => h.kind === "server")).toMatchObject({ kind: "server", href: "#/mcp/codex?q=github", sub: "MCP server · remote" });
});

test("searching Discover is offered last, also when nothing here matches", () => {
  const hits = search("pdf tools", scan, issues);
  expect(hits.map((h) => [h.kind, h.text, h.href])).toEqual([
    ["discover", "Search Discover for “pdf tools”", "#/discover/skills?q=pdf+tools"],
    ["discover", "Search MCP servers for “pdf tools”", "#/discover/servers?q=pdf+tools"],
  ]);
  expect(search("code", scan, issues).at(-1)?.kind).toBe("discover");
});

test("one letter is too little to send to Discover", () => {
  expect(search("q", scan, issues).some((h) => h.kind === "discover")).toBe(false);
});

test("common actions are found by what you want to do", () => {
  expect(local("save current")[0]).toMatchObject({ kind: "action", href: "#/profiles/new?from=current" });
  expect(local("install").filter((h) => h.kind === "action").map((h) => h.text)).toEqual(["Add a skill", "Connect an MCP server"]);
  expect(local("dark")[0]).toMatchObject({ kind: "screen", text: "Appearance", href: "#/settings/appearance" });
  expect(local("refresh")[0]).toMatchObject({ kind: "action", text: "Read again", run: "read" });
});

test("a skill says in how many agents it loads", () => {
  expect(local("my-code")[0]?.sub).toBe("Skill · loaded in 1 agent");
  expect(local("docs")[0]?.sub).toBe("Skill · not loaded");
});

test("an empty field offers the main actions, then every screen with its key", () => {
  const hits = quick();
  expect(hits.slice(0, 3).map((h) => h.text)).toEqual(["Add a skill", "Connect an MCP server", "Read again"]);
  expect(hits.slice(3, 8).map((h) => [h.text, h.keys])).toEqual([
    ["Home", "⌘1"], ["Agents", "⌘2"], ["Profiles", "⌘3"], ["Sync", "⌘4"], ["Activity", "⌘5"],
  ]);
  expect(hits.find((h) => h.text === "Skills")?.keys).toBeUndefined();
  expect(hits.at(-1)?.text).toBe("Settings");
});

test("Activity opens where the sidebar does", () => {
  expect(quick(0).find((h) => h.text === "Activity")?.href).toBe("#/activity");
  expect(local("activity")[0]?.href).toBe("#/repair");
});

test("About is found from search", () => {
  expect(local("about")[0]?.href).toBe("#/settings/about");
  expect(local("changelog")[0]?.href).toBe("#/settings/about");
});
