import { t } from "../i18n";
import { useMachine } from "../api";
import type { Data } from "../app";
import { type Issue, hasRepair } from "../issues";
import { address } from "../machines";
import { actionable } from "../nav";
import { IssueRows, instructionRows } from "../parts";
import { link } from "../route";
import { loadedIn } from "../summary";
import { AgentTile } from "../tile";
import { Button, Icon, Mark, type IconName } from "../ui";
import { number, plural } from "../words";

const SHOWN = 3;

const COLUMN = "mx-auto max-w-[920px]";
const TITLE = "text-[32px] leading-[38px] font-bold tracking-[-0.028em]";
const ABOUT = "mt-1 text-[14px] leading-5 text-soft";
/** GitHub answers after the scan. This row keeps its height, so that nothing below it moves. */
const STEP = "mt-4 mb-8 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2";
const GRID = "grid grid-cols-1 gap-3 @min-[420px]:grid-cols-2 @min-[680px]:grid-cols-3";

const TASKS: [text: string, href: string, icon: IconName][] = [
  [t("Add a skill"), link(["discover", "skills"]), "plus"],
  [t("Connect an MCP server"), link(["discover", "servers"]), "mcp"],
  [t("Save current as Profile"), link(["profiles", "new"], { from: "current" }), "profiles"],
];

type Step = { title: string; note: string; action?: { text: string; href: string; icon: IconName } };

/** The status of this machine and the one thing to do next. */
export function nextStep({ issues: all, scan, cloud, intent }: Pick<Data, "issues" | "scan" | "cloud" | "intent">, remote: boolean): Step {
  const issues = actionable(all);
  if (issues.length > 0) {
    return {
      title: t(issues.some(hasRepair) ? "{problems} to fix" : "{problems} to look at", { problems: plural(issues.length, "problem") }),
      note: "",
      action: { text: issues.length === 1 ? t("Review problem") : t("Review problems"), href: link(["repair"]), icon: "repair" },
    };
  }
  if (!remote && cloud.waiting > 0) {
    return {
      title: t("{changes} to review", { changes: plural(cloud.waiting, "GitHub change") }),
      note: t("No open problems."),
      action: { text: t("Review GitHub sync"), href: link(["sync", "github"]), icon: "sync" },
    };
  }
  const { changed, skillChanges } = intent.comparison;
  if (changed > 0) {
    const view = skillChanges.some((row) => row.standing === "changed") ? "skills" : "servers";
    return {
      title: t("{differences} changed", { differences: plural(changed, "kept difference") }),
      note: t("No open problems."),
      action: { text: changed === 1 ? t("Review difference") : t("Review differences"), href: link(["sync"], { view }), icon: "sync" },
    };
  }
  if (scan.problems.length > 0) return { title: t("Some settings could not be read"), note: t("No problems found in what could be read.") };
  const checking = !remote && !cloud.error && (!cloud.connection || (cloud.busy && !cloud.plan));
  return { title: t("Everything looks good"), note: checking ? t("Checking GitHub sync…") : t("Nothing urgent right now.") };
}

/** What can be repaired, and what stops a skill, comes first. */
function foremost(issues: Issue[]): Issue[] {
  const rank = (i: Issue) => (i.fix ? 0 : 2) + (i.effect === "blocks" ? 0 : 1);
  return [...issues].sort((a, b) => rank(a) - rank(b)).slice(0, SHOWN);
}

export function Home(data: Data) {
  const { changes, scan } = data;
  const issues = actionable(data.issues);
  const warnings = data.issues.length - issues.length;
  const { destination } = useMachine();
  const here = destination ? address(destination) : t("this Mac");
  if (scan.agents.length === 0) {
    return (
      <div className={COLUMN}>
        <header className="mb-6">
          <h1 className={TITLE}>{t("No coding agent found")}</h1>
          <p className={`${ABOUT} [overflow-wrap:anywhere]`}>{t("nikothine found no supported coding agent on {where}.", { where: here })}</p>
        </header>
        <div className="panel px-4 py-3">
          <h2 className="text-[15px] font-semibold">{t("Set up your first agent")}</h2>
          <p className="mt-1 text-soft">{t("nikothine manages Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx. Install one and start it once, then look again. You can also connect another machine or import profiles first.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button icon="reload" onClick={() => void data.refresh()}>{t("Look again")}</Button>
            <Button icon="server" onClick={() => (location.hash = link(["machines"]))}>{t("Connect a machine")}</Button>
            <Button icon="profiles" onClick={() => (location.hash = link(["profiles"]))}>{t("Open Profiles")}</Button>
          </div>
        </div>
      </div>
    );
  }
  const { title, note, action } = nextStep(data, !!destination);
  const top = foremost(issues);
  const hidden = issues.length - top.length + warnings;
  return (
    <div className={COLUMN}>
      <header>
        <h1 className={TITLE}>{title}</h1>
        <p className={`${ABOUT} [overflow-wrap:anywhere]`}>
          {t("{agents} on {where}", { agents: plural(scan.agents.length, "agent"), where: here })} ·{" "}
          <a href={link(["skills"])} className="hover:underline">{plural(scan.skills.length, "skill")}</a> ·{" "}
          <a href={link(["mcp"])} className="hover:underline">{plural(scan.servers.length, "MCP server")}</a>
          {scan.problems.length > 0 && t(" found so far")}
        </p>
        <div className={STEP}>
          {action && <Button main size="lg" icon={action.icon} onClick={() => (location.hash = action.href)}>{action.text}</Button>}
          {note && (
            <p className="flex items-center gap-2 text-[14px] leading-5 text-soft">
              {!action && !scan.problems.length && <Icon name="checkCircle" className="size-5 text-loaded" />}
              {note}
            </p>
          )}
          {issues.length === 0 && warnings > 0 && (
            <a href={link(["repair"])} className="inline-flex min-h-8 items-center gap-1 rounded-[7px] px-1 text-[13px] font-medium text-soft hover:text-ink">
              {t("{warnings} for skill authors", { warnings: plural(warnings, "warning") })}
              <Icon name="next" className="size-3" />
            </a>
          )}
        </div>
      </header>
      {top.length > 0 && (
        <section aria-label={t("Problems")} className="mb-8">
          <IssueRows issues={top} />
          {hidden > 0 && (
            <a href={link(["repair"])} className="mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-[7px] px-1 text-[13px] font-medium text-soft hover:text-ink">
              {t("{count} more", { count: number(hidden) })}
              <Icon name="next" className="size-3" />
            </a>
          )}
        </section>
      )}
      <h2 className="mb-3 text-[17px] leading-6 font-semibold tracking-[-0.014em]">{t("Agents")}</h2>
      <AgentGrid data={data} />
      <nav aria-label={t("Common tasks")} className="-mx-2.5 mt-5 flex flex-wrap gap-1">
        {TASKS.map(([text, href, icon]) => (
          <a key={href} href={href} className="inline-flex min-h-8 items-center gap-1.5 rounded-control px-2.5 text-[13px] font-medium text-soft transition-colors hover:bg-hover hover:text-ink">
            <Icon name={icon} className="size-3.5" />
            {text}
          </a>
        ))}
      </nav>
      {changes.busy && <p role="status" className="sr-only">{t("Making the change")}</p>}
    </div>
  );
}

/** Holds the shape of Home while the first scan runs. */
export function HomeSkeleton() {
  return (
    <div role="status" aria-label={t("Reading the folders of your agents")} className={COLUMN}>
      <div className="flex h-[38px] items-center"><div className="skeleton-line h-7 w-64 max-w-full" /></div>
      <div className="mt-1 flex h-5 items-center"><div className="skeleton-line h-3 w-56 max-w-full" /></div>
      <div className={STEP}><div className="skeleton-line h-10 w-44" /></div>
      <div className="mb-3 flex h-6 items-center"><div className="skeleton-line h-4 w-20" /></div>
      <div className={GRID}>
        {[0, 1, 2].map((i) => <div key={i} className="skeleton-line h-[104px] rounded-[14px]!" />)}
      </div>
    </div>
  );
}

/** The agents as objects: what each one has, and whether something is wrong with it. */
function AgentGrid({ data }: { data: Data }) {
  const { scan, issues } = data;
  const unread = scan.problems.length > 0;
  return (
    <section aria-label={t("Agents")} className="mb-1">
      <ul className={GRID}>
        {instructionRows(data).map(({ id, name, count, percent }) => {
          const own = actionable(issues).filter((i) => i.agents.includes(id));
          const blocks = own.some((i) => i.effect === "blocks");
          return (
            <li key={id} className="relative flex flex-col panel-link px-4 pt-4 pb-3.5">
              <div className="flex items-center gap-3">
                <AgentTile id={id} size="lg" />
                <div className="min-w-0 flex-1">
                  <a href={link(["agents", id])} className="block truncate text-[15px] leading-5 font-semibold tracking-[-0.01em] after:absolute after:inset-0 after:rounded-[14px]">{name}</a>
                  <p className="text-[13px] leading-[18px] text-soft tabular-nums">{plural(loadedIn(scan, id).length, "skill")}</p>
                </div>
                {own.length > 0 ? (
                  <span title={plural(own.length, "open problem")} className={`flex h-6 items-center gap-1.5 self-start rounded-full px-2 text-[12px] font-semibold tabular-nums ${blocks ? "bg-blocked/12 text-blocked" : "bg-limited/12 text-limited"}`}>
                    <Mark state={blocks ? "red" : "amber"} className="size-2.5" />
                    <span aria-hidden>{number(own.length)}</span><span className="sr-only">{plural(own.length, "open problem")}</span>
                  </span>
                ) : !unread && (
                  <span title={t("No open problems")} className="self-start text-loaded"><Icon name="checkCircle" className="size-5" /><span className="sr-only">{t("No open problems")}</span></span>
                )}
              </div>
              <div className="mt-3.5 flex items-center gap-2.5" title={t("Estimated tokens of the instructions it reads before you type")}>
                <span aria-hidden className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-chosen">
                  {count !== undefined && count > 0 && <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, Math.min(100, percent ?? 0))}%` }} />}
                </span>
                <span className="text-[12px] leading-4 text-soft tabular-nums">{count === undefined ? t("Instructions unknown") : t("{count} instruction tokens", { count: number(count) })}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
