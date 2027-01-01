import { interpolate } from "./engine-messages";
import { backendText, countLabel, language, t, type CountNoun, type EngineMessage } from "./i18n";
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
  green: t("Loaded"),
  amber: t("Limited"),
  red: t("Blocked"),
  gray: t("Off"),
  none: t("Absent"),
};

export const LABEL: Record<Label, string> = {
  exact: t("Counted exactly"),
  inferred: t("Inferred from sessions that read the skill’s file"),
  unknown: t("Unknown, because its logs cannot be read yet"),
};

// Problem titles are also sent to the engine with accepted repairs. Keep
// their original language and formatting until they reach the display.
const SOURCE_NUMBER = new Intl.NumberFormat("en");
const SOURCE_LIST = new Intl.ListFormat("en-GB");
const SKILL_RULES: Record<string, [one: EngineMessage, several: EngineMessage]> = {
  "blocks:missing-server": ["{count} skill needs a server that is not set up", "{count} skills need a server that is not set up"],
  arguments: ["{count} skill never gets what you type after its name", "{count} skills never get what you type after their name"],
  "broken-link": ["{count} skill links to a folder that is gone", "{count} skills link to folders that are gone"],
  "claude-variable": ["{count} skill uses a variable that only Claude Code sets", "{count} skills use a variable that only Claude Code sets"],
  "foreign-folder": ["{count} skill uses the folder of another agent", "{count} skills use the folder of another agent"],
  "ignored-field": ["{count} skill may start without being asked", "{count} skills may start without being asked"],
  "long-frontmatter": ["{count} skill has a header too long for its agent", "{count} skills have a header too long for their agent"],
  "long-text": ["{count} skill is longer than its agent reads", "{count} skills are longer than their agent reads"],
  "made-for-another": ["{count} skill is made for another agent", "{count} skills are made for another agent"],
  "missing-command": ["{count} skill uses a command that is not installed", "{count} skills use a command that is not installed"],
  "missing-server": ["{count} skill mentions a server that is not set up", "{count} skills mention a server that is not set up"],
  "missing-skill": ["{count} skill uses a skill that is not loaded", "{count} skills use a skill that is not loaded"],
  "no-description": ["{count} skill has no description", "{count} skills have no description"],
  "shell-line": ["{count} skill has command lines its agent does not run", "{count} skills have command lines their agent does not run"],
  unreadable: ["{count} skill cannot be read", "{count} skills cannot be read"],
};

/** Why it matters, where the title does not say it. */
export const WHY: Record<string, string> = {
  "blocks:missing-server": t("The skill does its work through a server that the agent does not have."),
  arguments: t("The skill has a place for your words, written as $ARGUMENTS. These agents leave it as it is."),
  "broken-link": t("The agent finds a link where the skill should be, and skips it."),
  "claude-variable": t("The variable is empty in other agents, so a path or a value in the skill is wrong there."),
  "foreign-folder": t("The skill points to files in a folder that belongs to another agent. They can be missing or old."),
  "ignored-field": t("The skill asks to run only when you call it. These agents ignore that line."),
  "long-frontmatter": t("The agent stops reading the header at its limit. It then shows the first lines of the text instead of the description."),
  "long-text": t("The file is longer than the agent reads at once, so it may never see the end."),
  "made-for-another": t("The author does not list this agent as one the skill works with."),
  "missing-command": t("The skill runs a command that is not on this machine."),
  "missing-server": t("The skill mentions a server that the agent does not have, so part of it may not work."),
  "missing-skill": t("The skill hands work to another skill, and the agent does not have that one."),
  "no-description": t("Without a description the agent cannot tell when to use the skill."),
  "shell-line": t("The skill expects these lines to be replaced by their output. Here the agent sees the command."),
  unreadable: t("The file is there, but it cannot be read."),
};

export function skillProblem(cause: string, count: number): string {
  const [one, several] = SKILL_RULES[cause] ?? ["{count} skill has the problem {cause}", "{count} skills have the problem {cause}"];
  return interpolate(count === 1 ? one : several, { count: SOURCE_NUMBER.format(count), cause });
}

const INSTRUCTION_RULES: Record<string, [one: EngineMessage, several: EngineMessage]> = {
  "differs-from-source": ["{agents} has an outdated copy of its rules", "{agents} have outdated copies of their rules"],
  "import-ignored": ["{agents} ignores an import line", "{agents} ignore an import line"],
  "loads-twice": ["{agents} reads the same rules twice", "{agents} read the same rules twice"],
  "only-mentioned": ["{agents} never loads the shared rules", "{agents} never load the shared rules"],
  "too-long": ["{agents} cuts off a file that is too long", "{agents} cut off a file that is too long"],
  "too-long-together": ["{agents} drops part of its instructions", "{agents} drop part of their instructions"],
};

export function instructionProblem(rule: string, agents: AgentId[]): string {
  const [one, several] = INSTRUCTION_RULES[rule] ?? ["{agents} has the problem {rule}", "{agents} have the problem {rule}"];
  return interpolate(agents.length === 1 ? one : several, { agents: SOURCE_LIST.format(agents.map((a) => AGENT[a])), rule });
}

export function offReason(reason: OffReason, home: string): string {
  switch (reason.kind) {
    case "shadowed":
      return t("{path} is used instead", { path: short(reason.by, home) });
    case "disabled":
      return t("turned off by {setting}", { setting: backendText(reason.setting) });
    case "excluded":
      return backendText(reason.why);
    case "hidden_folder":
      return t("it is in a hidden folder");
    case "broken_link":
      return t("it links to {target}, which does not exist", { target: short(reason.target, home) });
    case "unreadable":
      return t("it cannot be read: {reason}", { reason: backendText(reason.why) });
  }
}

export function ownerName(owner: Owner): string {
  switch (owner.kind) {
    case "installer":
      return owner.name;
    case "skills_cli":
      return t("skills command");
    case "plugin":
      return t("plugin {name}", { name: owner.name });
    case "agent":
      return AGENT[owner.name];
    case "account":
      return t("your account");
    case "unknown":
      return t("unknown");
  }
}

export const BY_HAND = t("Added by hand");

/** Where a copy came from, and how nikothine knows. */
export function originOf({ id, owner, origin }: Pick<SkillCopy, "id" | "owner" | "origin">): { from: string; how: string } {
  const { repo, marketplace, maker, claimed } = origin;
  if (id.includes("/.claude/skills/.trash/")) return { from: t("Old copy"), how: t("In the trash folder of Claude Code") };
  switch (owner.kind) {
    case "plugin": {
      const via = marketplace ? t("Plugin {name} from the marketplace {marketplace}", { name: owner.name, marketplace }) : t("Plugin {name}", { name: owner.name });
      return { from: repo ?? marketplace ?? t("Plugin {name}", { name: owner.name }), how: claimed ? t("{via}. The plugin itself names the repository", { via }) : via };
    }
    case "skills_cli":
      return { from: repo ?? t("Skills command"), how: t("Installed with the skills command") };
    case "installer":
      return { from: owner.name, how: t("Installed by it") };
    case "agent":
      return { from: AGENT[owner.name], how: t("Comes with the agent") };
    case "account":
      if (maker?.startsWith("anthropic")) return { from: "Anthropic", how: t("Through your claude.ai account") };
      return {
        from: t("Your claude.ai account"),
        how: maker === "plugin" ? t("From a plugin in your account") : t("Your account does not say who made it"),
      };
    case "unknown":
      if (!repo && origin.installed_from) return { from: origin.installed_from, how: t("Installed from GitHub with nikothine") };
      return repo
        ? { from: repo, how: t("In a clone of this repository") }
        : { from: BY_HAND, how: t("No installer or repository is on record. You or an app put it there") };
  }
}

export function scopeName(scope: Scope): string {
  switch (scope.kind) {
    case "bundled":
      return t("comes with the agent");
    case "user":
      return t("yours");
    case "account":
      return t("from your account");
    case "plugin":
      return t("plugin {name}", { name: scope.plugin });
  }
}

export function short(path: string, home: string): string {
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

// Making a formatter is slow, and a screen can need a thousand answers.
const NUMBER = new Intl.NumberFormat(language);
const LIST = new Intl.ListFormat(language === "en" ? "en-GB" : language);
const ORDER = new Intl.Collator(language);

/** Sorts names as a person expects. */
export const order = (a: string, b: string): number => ORDER.compare(a, b);

export function number(value: number): string {
  return NUMBER.format(value);
}

export function plural(count: number, one: CountNoun, several = `${one}s`): string {
  return countLabel(count, number(count), one, several);
}

export function list(names: string[]): string {
  return LIST.format(names);
}

/** Keep regional date and time conventions in the chosen display language. */
export function dateLocale(preferred: string | undefined): string {
  try {
    const region = new Intl.Locale(preferred ?? language).maximize().region;
    return region ? `${language}-${region}` : language;
  } catch {
    return language;
  }
}
export const DATES = dateLocale(globalThis.navigator?.language);

export function day(seconds: number): string {
  if (!seconds) return t("unknown");
  return new Date(seconds * 1000).toLocaleDateString(DATES, { day: "numeric", month: "short", year: "numeric" });
}

export function time(value: Date): string {
  return value.toLocaleTimeString(DATES, { hour: "numeric", minute: "2-digit" });
}

export function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
