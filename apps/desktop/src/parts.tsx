import { backendText, t } from "./i18n";
import type { Data } from "./app";
import { type Issue, wayOut } from "./issues";
import antigravity from "./logos/antigravity.svg";
import claude from "./logos/claude-code.svg";
import codex from "./logos/codex.svg";
import grok from "./logos/grok.svg";
import opencode from "./logos/opencode.svg";
import { link } from "./route";
import type { AgentId } from "./types";
import { Icon, Mark } from "./ui";
import { AGENT, list, number } from "./words";

const LOGO: Record<Exclude<AgentId, "fx">, { src: string; black: boolean }> = {
  claude_code: { src: claude, black: false },
  codex: { src: codex, black: true },
  grok: { src: grok, black: true },
  open_code: { src: opencode, black: true },
  antigravity: { src: antigravity, black: false },
};

/** Always beside the name of the agent, or with it for screen readers. */
export function Logo({ id, className = "size-4 text-[15px]", ground }: {
  id: AgentId;
  className?: string;
  /** What it lies on, when that does not follow the theme. */
  ground?: "white" | "black";
}) {
  if (id === "fx") {
    return (
      <i aria-hidden className={`grid shrink-0 place-items-center font-serif leading-none font-bold ${className}`}>
        fx
      </i>
    );
  }
  const { src, black } = LOGO[id];
  return <img src={src} alt="" className={`shrink-0 ${!black ? "" : ground === "black" ? "invert" : ground ? "" : "dark:invert"} ${className}`} />;
}

export function Logos({ agents }: { agents: AgentId[] }) {
  const names = list(agents.map((a) => AGENT[a]));
  return (
    <span className="flex shrink-0 gap-1.5" title={names}>
      {agents.map((agent) => (
        <Logo key={agent} id={agent} className="size-[15px] text-[14px]" />
      ))}
      <span className="sr-only">{names}</span>
    </span>
  );
}

export function IssueMark({ issue, className = "size-2.5" }: { issue: Issue; className?: string }) {
  return <Mark state={issue.effect === "blocks" ? "red" : "amber"} className={className} />;
}

export function IssueRows({ issues }: { issues: Issue[] }) {
  return (
    <ul className="@container panel overflow-hidden">
      {issues.map((issue) => (
        <li key={issue.key} className="border-t border-rule first:border-t-0">
          <a
            href={link(["repair", issue.key])}
            className="group grid min-h-12 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2 transition-colors hover:bg-hover focus-visible:-outline-offset-2 @min-[600px]:flex"
          >
            <span className={`grid size-7 shrink-0 place-items-center rounded-[8px] ${issue.effect === "blocks" ? "bg-blocked/12" : "bg-limited/12"}`}>
              <IssueMark issue={issue} className="size-3" />
            </span>
            <span className="min-w-0 flex-1 text-[14px] leading-5 font-medium">{backendText(issue.title)}</span>
            {issue.fix && <span className="order-last col-start-2 shrink-0 text-[13px] text-soft @min-[600px]:order-none">{wayOut(issue)}</span>}
            <Logos agents={issue.agents} />
            <Icon name="next" className="hidden size-3.5 shrink-0 text-soft/60 transition-[color,translate] group-hover:text-ink motion-safe:group-hover:translate-x-0.5 @min-[600px]:block" />
          </a>
        </li>
      ))}
    </ul>
  );
}

/** What each agent reads before you type anything, all on the scale of the largest. */
export function instructionRows({ scan, instructions }: Pick<Data, "scan" | "instructions">) {
  const tokens = (id: AgentId) => instructions?.agents.find((a) => a.agent === id)?.tokens;
  const most = Math.max(1, ...scan.agents.map((a) => tokens(a.id) ?? 0));
  return scan.agents.map(({ id, name }) => {
    const count = tokens(id);
    return { id, name, count, percent: count === undefined ? null : (count / most) * 100 };
  });
}

export function TokenCount({ count, percent }: { count: number | undefined; percent: number | null }) {
  return (
    <>
      <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-chosen" aria-hidden>
        {percent !== null && <span className="block h-full rounded-full bg-accent/75" style={{ width: `${Math.max(2, Math.min(100, percent))}%` }} />}
      </span>
      <span className={`min-w-11 text-right tabular-nums ${count === undefined ? "text-soft" : ""}`}>
        {count === undefined ? t("unknown") : number(count)}
      </span>
    </>
  );
}

export function Tokens({ scan, instructions, only }: Pick<Data, "scan" | "instructions"> & { only?: AgentId[] }) {
  return (
    <ul className="space-y-2.5">
      {instructionRows({ scan, instructions }).map(({ id, name, count, percent }) => {
        return (
          <li
            key={id}
            className={`grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-2.5 text-[12px] ${only && !only.includes(id) ? "text-soft" : ""}`}
          >
            <span className={`truncate ${only?.includes(id) ? "font-semibold text-ink" : ""}`}>{name}</span>
            <TokenCount count={count} percent={percent} />
          </li>
        );
      })}
    </ul>
  );
}
