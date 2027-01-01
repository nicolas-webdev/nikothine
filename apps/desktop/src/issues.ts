import { backendText, t } from "./i18n";
import type { Held } from "./intent";
import { cellKey, faults, problems } from "./summary";
import type { AgentId, Effect, Fix, Instructions, Receipt, Scan } from "./types";

/** A problem on this Mac, with its repair when nikothine knows one. */
export type Issue = {
  key: string;
  effect: Effect;
  title: string;
  why: string;
  agents: AgentId[];
  skills: string[];
  /** `skill/agent` for every place this touches. */
  cells: Set<string>;
  tokens: number | null;
  fix: Fix | null;
  /** All affected copies are maintained elsewhere, and this rule concerns their text. */
  sourceOnly?: boolean;
  /** Copies that you keep different on purpose, and that `fix` would replace with the others. */
  held?: Held[];
  /** All of it is on purpose, so it is no open problem. */
  settled?: boolean;
};

/** The rules behind each repair, so that one problem is not shown twice. */
const RULES: [fix: string, rules: string[]][] = [
  ["blocked-skills", ["blocks:missing-server"]],
  ["broken-links", ["broken-link"]],
  ["loads-twice", ["instructions:loads-twice"]],
  ["missing-rules-", ["instructions:only-mentioned", "instructions:import-ignored"]],
  ["outdated-copy-", ["instructions:differs-from-source"]],
  ["missing-command-", ["missing-command"]],
];

function solves(fix: Fix, rule: string): boolean {
  return RULES.some(([id, rules]) => fix.id.startsWith(id) && rules.includes(rule));
}

/** The rules that found this problem. */
export function rulesOf(issue: Issue): string[] {
  if (!issue.fix) return [issue.key];
  return RULES.filter(([id]) => issue.key.startsWith(id)).flatMap(([, rules]) => rules);
}

function ofFix(fix: Fix): Issue {
  const cells = fix.skills.flatMap((s) => fix.agents.map((a) => cellKey(s, a)));
  return { ...fix, key: fix.id, cells: new Set(cells), fix };
}

/** Blocked first, then what has a repair, then the rest. */
export function issues(scan: Scan, instructions: Instructions | null, fixes: Fix[]): Issue[] {
  const known = fixes.map(ofFix);
  const others = problems(scan, instructions).filter((problem) => {
    const by = known.filter((i) => solves(i.fix!, problem.key));
    const left = [...problem.cells].some((cell) => !by.some((i) => i.cells.has(cell)));
    const agentLeft = problem.agents.some((a) => !by.some((i) => i.agents.includes(a)));
    return by.length === 0 || left || agentLeft;
  });
  const managed = new Set(scan.copies.filter(c => c.owner.kind !== "unknown").map(c => c.id));
  const all = [...known, ...others.map((p): Issue => {
    const issue = { ...p, tokens: null, fix: null };
    if (!textRules.has(p.key)) return issue;
    const entries = scan.skills.flatMap(s => s.cells
      .filter(c => p.cells.has(cellKey(s.name, c.agent)))
      .flatMap(c => faults(c, "").filter(f => f.cause === p.key)));
    return { ...issue, sourceOnly: entries.length > 0 && entries.every(({ entry }) => !!entry.copy && managed.has(entry.copy)) };
  })];
  const rank = (issue: Issue) => (issue.effect === "blocks" ? 0 : 1);
  return all.sort((a, b) => rank(a) - rank(b));
}

export function isSafe(issue: Issue): boolean {
  return issue.fix?.mode === "automatic" && !issue.fix.error && !issue.held;
}

/** Whether the app itself can make the repair. */
export function canApply(issue: Issue): boolean {
  return !!issue.fix && issue.fix.mode !== "by_you" && !issue.fix.error && !issue.held;
}

export function wayOut(issue: Issue): string {
  if (issue.settled) return t("Kept as is");
  if (!issue.fix) return t("No repair yet");
  if (issue.fix.error) return t("Repair it elsewhere");
  if (issue.held) return t("Review copies");
  if (issue.fix.mode === "by_you" && !issue.fix.command) return t("Repair it elsewhere");
  return { automatic: t("Safe to apply"), review: t("Look first"), by_you: t("Run a command") }[issue.fix.mode];
}

/** What each label of `wayOut` means, in one or two sentences. */
export const WAYS: [label: string, meaning: string][] = [
  [t("Safe to apply"), t("The repair takes nothing away that works. nikothine keeps the original, and Undo puts it back.")],
  [t("Look first"), t("The repair can remove something you may want, such as a copy of a skill. Read the lines that change before you apply. Undo puts it back.")],
  [t("Review copies"), t("Group changes skip skills with copies you kept in Sync or excluded in the Library. Open a skill to choose a specific copy.")],
  [t("Run a command"), t("You run the command yourself in a terminal. nikothine cannot undo a command.")],
  [t("No repair yet"), t("nikothine has no repair of its own. An agent can propose one, and you see it before anything changes.")],
  [t("Repair it elsewhere"), t("The files belong to a plugin or an installer, or nikothine cannot write them. Change them at their source.")],
];

export function wayOutWhy(issue: Issue): string {
  const said = wayOut(issue);
  return WAYS.find(([label]) => label === said)?.[1] ?? "";
}

/** nikothine knows a repair, and nothing stops it from being used. */
export function hasRepair(issue: Issue): boolean {
  return !!issue.fix && !issue.fix.error;
}

export const SHOW_REPAIRS = ["all", "repair", "none"] as const;
export type ShowRepairs = (typeof SHOW_REPAIRS)[number];

/** The problems of one agent, with or without a repair, whose title or skills contain the text. */
export function narrow(all: Issue[], agent: AgentId | null, show: ShowRepairs, text = ""): Issue[] {
  const needle = text.trim().toLowerCase();
  return all.filter(
    (issue) =>
      (!agent || issue.agents.includes(agent)) &&
      (show === "all" || (show === "repair") === hasRepair(issue)) &&
      (!needle || [issue.title, backendText(issue.title), ...issue.skills].some((word) => word.toLowerCase().includes(needle))),
  );
}

// A missing command, skill or server can be repaired independently of whoever
// maintains the skill. Only compatibility findings about the text belong here.
const textRules = new Set([
  "no-description", "long-frontmatter", "long-text", "ignored-field", "shell-line",
  "arguments", "claude-variable", "foreign-folder", "made-for-another",
]);

/** Compare occurrences, not grouped titles. Moving a line is not a repair. */
export function skillFindings(scan: Scan): Set<string> {
  return new Set(scan.skills.flatMap(s => s.cells.flatMap(c =>
    faults(c, "").map(f => JSON.stringify([s.name, c.agent, f.entry.copy ?? f.entry.path, f.cause, f.message])))));
}

export function scanChange(before: Set<string>, after: Set<string>): string {
  const same = [...before].filter(key => after.has(key)).length;
  const gone = before.size - same;
  const added = after.size - same;
  if (!gone && !added) return t("Nothing changed since the last read.");
  return t("Re-read complete: {gone} resolved · {same} still present · {added} new", { gone, same, added });
}

/** User-directed changes have no repair rule to return to after undo. */
export function personal(receipt: Receipt) {
  return !!receipt.skill || ["mcp-server", "machine-copy", "library", "install", "environment", "project-instructions"].includes(receipt.fix);
}
