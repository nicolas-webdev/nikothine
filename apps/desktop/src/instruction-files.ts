import { number } from "./words";
import { t } from "./i18n";
import type { AgentId, AgentInstructions, InstructionFile } from "./types";

/** The tokens a file costs in every session. Off files and files that apply on demand cost none. */
export function sessionTokens(file: InstructionFile): number {
  return file.load.state === "off" || file.on_demand ? 0 : file.tokens;
}

export function weight(file: InstructionFile): string {
  if (file.load.state === "off") return t("0 tokens");
  if (file.on_demand) return t("only when it applies");
  return t(file.tokens === 1 ? "{count} token" : "{count} tokens", { count: number(file.tokens) });
}

/** One file on disk and every agent that reads it. A link counts as the file it leads to. */
export type OneFile = { target: string; path: string; file: InstructionFile; readers: AgentId[]; off: AgentId[] };

export function byFile(agents: AgentInstructions[]): OneFile[] {
  const all = new Map<string, OneFile>();
  for (const { agent, files } of agents) {
    for (const file of files) {
      const known = all.get(file.target) ?? { target: file.target, path: file.path, file, readers: [], off: [] };
      const into = file.load.state === "off" ? known.off : known.readers;
      if (!into.includes(agent)) into.push(agent);
      all.set(file.target, known);
    }
  }
  return [...all.values()].sort(
    (a, b) => b.readers.length - a.readers.length || sessionTokens(b.file) - sessionTokens(a.file) || a.path.localeCompare(b.path),
  );
}

/** The other agents that read the same file, by the file as each agent names it. */
export function alsoReadBy(agents: AgentInstructions[]): Map<string, AgentId[]> {
  const readers = new Map(byFile(agents).map((one) => [one.target, one.readers]));
  return new Map(
    agents.flatMap(({ agent, files }) =>
      files.map((file): [string, AgentId[]] => [`${agent}:${file.path}`, (readers.get(file.target) ?? []).filter((a) => a !== agent)]),
    ),
  );
}

export function budgetLimit(value: string): number | null {
  const limit = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(limit) && limit > 0 ? limit : null;
}

export function budgetReport(agent: AgentInstructions, limit: number | null) {
  const over = limit === null ? 0 : Math.max(0, agent.tokens - limit);
  const largest = agent.files.reduce<InstructionFile | null>((best, file) =>
    sessionTokens(file) > (best ? sessionTokens(best) : 0) ? file : best, null);
  return { over, largest };
}
