import type { AgentId, Colour, Label, OffReason, Owner, Scope, SkillCopy } from "./types";

export const AGENT: Record<AgentId, string> = {
  claude_code: "Claude Code",
  codex: "Codex",
  grok: "Grok Build",
  open_code: "OpenCode",
  antigravity: "Antigravity",
  fx: "fx",
};

/** Older helpers on other machines still send former names. */
export function currentNames<T extends { agents: { id: AgentId; name: string }[]; unsupported: { name: string }[] }>(scan: T): T {
  return {
    ...scan,
    agents: scan.agents.map((a) => (a.id === "grok" ? { ...a, name: AGENT.grok } : a)),
    unsupported: scan.unsupported.filter((u) => u.name !== "Cursor"),
  };
}

export const STATE: Record<Colour | "none", string> = {
  green: "Loaded",
  amber: "Limited",
  red: "Blocked",
  gray: "Off",
  none: "Absent",
};

export const LABEL: Record<Label, string> = {
  exact: "Counted exactly",
  inferred: "Inferred from sessions that read the skill’s file",
  unknown: "Unknown, because its logs cannot be read yet",
};

/** What a rule means, for one skill and for several. */
const SKILL_RULES: Record<string, [one: string, several: string]> = {
  "blocks:missing-server": [
    "needs a server that is not set up",
    "need a server that is not set up",
  ],
  arguments: ["never gets what you type after its name", "never get what you type after their name"],
  "broken-link": ["links to a folder that is gone", "link to folders that are gone"],
  "claude-variable": [
    "uses a variable that only Claude Code sets",
    "use a variable that only Claude Code sets",
  ],
  "foreign-folder": ["uses the folder of another agent", "use the folder of another agent"],
  "ignored-field": ["may start without being asked", "may start without being asked"],
  "long-frontmatter": [
    "has a header too long for its agent",
    "have a header too long for their agent",
  ],
  "long-text": ["is longer than its agent reads", "are longer than their agent reads"],
  "made-for-another": ["is made for another agent", "are made for another agent"],
  "missing-command": [
    "uses a command that is not installed",
    "use a command that is not installed",
  ],
  "missing-server": [
    "mentions a server that is not set up",
    "mention a server that is not set up",
  ],
  "missing-skill": ["uses a skill that is not loaded", "use a skill that is not loaded"],
  "no-description": ["has no description", "have no description"],
  "shell-line": [
    "has command lines its agent does not run",
    "have command lines their agent does not run",
  ],
  unreadable: ["cannot be read", "cannot be read"],
};

/** Why it matters, where the title does not say it. */
export const WHY: Record<string, string> = {
  "blocks:missing-server": "The skill does its work through a server that the agent does not have.",
  arguments: "The skill has a place for your words, written as $ARGUMENTS. These agents leave it as it is.",
  "broken-link": "The agent finds a link where the skill should be, and skips it.",
  "claude-variable": "The variable is empty in other agents, so a path or a value in the skill is wrong there.",
  "foreign-folder": "The skill points to files in a folder that belongs to another agent. They can be missing or old.",
  "ignored-field": "The skill asks to run only when you call it. These agents ignore that line.",
  "long-frontmatter": "The agent stops reading the header at its limit. It then shows the first lines of the text instead of the description.",
  "long-text": "The file is longer than the agent reads at once, so it may never see the end.",
  "made-for-another": "The author does not list this agent as one the skill works with.",
  "missing-command": "The skill runs a command that is not on this machine.",
  "missing-server": "The skill mentions a server that the agent does not have, so part of it may not work.",
  "missing-skill": "The skill hands work to another skill, and the agent does not have that one.",
  "no-description": "Without a description the agent cannot tell when to use the skill.",
  "shell-line": "The skill expects these lines to be replaced by their output. Here the agent sees the command.",
  unreadable: "The file is there, but it cannot be read.",
};

export function skillProblem(cause: string, count: number): string {
  const [one, several] = SKILL_RULES[cause] ?? [`has the problem ${cause}`, `have the problem ${cause}`];
  return count === 1 ? `1 skill ${one}` : `${number(count)} skills ${several}`;
}

const INSTRUCTION_RULES: Record<string, [one: string, several: string]> = {
  "differs-from-source": ["has an outdated copy of its rules", "have outdated copies of their rules"],
  "import-ignored": ["ignores an import line", "ignore an import line"],
  "loads-twice": ["reads the same rules twice", "read the same rules twice"],
  "only-mentioned": ["never loads the shared rules", "never load the shared rules"],
  "too-long": ["cuts off a file that is too long", "cut off a file that is too long"],
  "too-long-together": ["drops part of its instructions", "drop part of their instructions"],
};

export function instructionProblem(rule: string, agents: AgentId[]): string {
  const [one, several] = INSTRUCTION_RULES[rule] ?? [`has the problem ${rule}`, `have the problem ${rule}`];
  return `${list(agents.map((a) => AGENT[a]))} ${agents.length === 1 ? one : several}`;
}

export function offReason(reason: OffReason, home: string): string {
  switch (reason.kind) {
    case "shadowed":
      return `${short(reason.by, home)} is used instead`;
    case "disabled":
      return `turned off by ${reason.setting}`;
    case "excluded":
      return reason.why;
    case "hidden_folder":
      return "it is in a hidden folder";
    case "broken_link":
      return `it links to ${short(reason.target, home)}, which does not exist`;
    case "unreadable":
      return `it cannot be read: ${reason.why}`;
  }
}

export function ownerName(owner: Owner): string {
  switch (owner.kind) {
    case "installer":
      return owner.name;
    case "skills_cli":
      return "skills command";
    case "plugin":
      return `plugin ${owner.name}`;
    case "agent":
      return AGENT[owner.name];
    case "account":
      return "your account";
    case "unknown":
      return "unknown";
  }
}

export const BY_HAND = "Added by hand";

/** Where a copy came from, and how nikothine knows. */
export function originOf({ id, owner, origin }: Pick<SkillCopy, "id" | "owner" | "origin">): { from: string; how: string } {
  const { repo, marketplace, maker, claimed } = origin;
  if (id.includes("/.claude/skills/.trash/")) return { from: "Old copy", how: "In the trash folder of Claude Code" };
  switch (owner.kind) {
    case "plugin": {
      const via = marketplace ? `Plugin ${owner.name} from the marketplace ${marketplace}` : `Plugin ${owner.name}`;
      return { from: repo ?? marketplace ?? `Plugin ${owner.name}`, how: claimed ? `${via}. The plugin itself names the repository` : via };
    }
    case "skills_cli":
      return { from: repo ?? "Skills command", how: "Installed with the skills command" };
    case "installer":
      return { from: owner.name, how: "Installed by it" };
    case "agent":
      return { from: AGENT[owner.name], how: "Comes with the agent" };
    case "account":
      if (maker?.startsWith("anthropic")) return { from: "Anthropic", how: "Through your claude.ai account" };
      return {
        from: "Your claude.ai account",
        how: maker === "plugin" ? "From a plugin in your account" : "Your account does not say who made it",
      };
    case "unknown":
      if (!repo && origin.installed_from) return { from: origin.installed_from, how: "Installed from GitHub with nikothine" };
      return repo
        ? { from: repo, how: "In a clone of this repository" }
        : { from: BY_HAND, how: "No installer or repository is on record. You or an app put it there" };
  }
}

export function scopeName(scope: Scope): string {
  switch (scope.kind) {
    case "bundled":
      return "comes with the agent";
    case "user":
      return "yours";
    case "account":
      return "from your account";
    case "plugin":
      return `plugin ${scope.plugin}`;
  }
}

export function short(path: string, home: string): string {
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

// Making a formatter is slow, and a screen can need a thousand answers.
const NUMBER = new Intl.NumberFormat("en-US");
const LIST = new Intl.ListFormat("en-GB");
const ORDER = new Intl.Collator("en");

/** Sorts names as a person expects. */
export const order = (a: string, b: string): number => ORDER.compare(a, b);

export function number(value: number): string {
  return NUMBER.format(value);
}

export function plural(count: number, one: string, several = `${one}s`): string {
  return `${number(count)} ${count === 1 ? one : several}`;
}

export function list(names: string[]): string {
  return LIST.format(names);
}

/** English words in the order and clock of the reader's region. */
export function dateLocale(language: string | undefined): string {
  try {
    const region = new Intl.Locale(language ?? "en").maximize().region;
    return region ? `en-${region}` : "en";
  } catch {
    return "en";
  }
}
const DATES = dateLocale(globalThis.navigator?.language);

export function day(seconds: number): string {
  if (!seconds) return "unknown";
  return new Date(seconds * 1000).toLocaleDateString(DATES, { day: "numeric", month: "short", year: "numeric" });
}

export function time(value: Date): string {
  return value.toLocaleTimeString(DATES, { hour: "numeric", minute: "2-digit" });
}

export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
