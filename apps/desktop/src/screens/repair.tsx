import { composing } from "../keyboard";
import { Fragment, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Data } from "../app";
import { useMachine } from "../api";
import { address } from "../machines";
import { AskPart, Command, askFooter, useAdvisor } from "../ask";
import { Change } from "../edits";
import { Dialog } from "../dialog";
import { backendText, rich, t } from "../i18n";
import { PreviewBox, period, useLook } from "../preview";
import { type Place, evidence } from "../evidence";
import type { Held } from "../intent";
import { type Issue, type ShowRepairs, SHOW_REPAIRS, WAYS, canApply, hasRepair, isSafe, narrow, personal, wayOut, wayOutWhy } from "../issues";
import { Copy, OpenAgent } from "../open-agent";
import { IssueMark, Logo, Logos, Tokens } from "../parts";
import { SkillTile } from "../tile";
import { promptFor, promptForAll } from "../prompt";
import { type Route, link } from "../route";
import { useStored } from "../stored";
import { cellKey } from "../summary";
import type { Preview, Receipt } from "../types";
import { Badge, Button, EmptyState, Heading, Icon, Message, Notice, Path, Segmented, Title, Tool } from "../ui";
import { AGENT, STATE, day, list, number, ownerName, plural, short } from "../words";

/** A full stop, unless the text already ends with one. */
function end(text: string): string {
  return /[.!?…。！？]$/.test(text.trimEnd()) ? "" : period(text);
}

/** A sentence that ends with a full stop, once. */
function stop(text: string): string {
  return `${text.trimEnd()}${end(text)}`;
}

/** The open problem or the repair that the address names, and the problems around it. */
function pick({ issues: all, ignored, settled, history }: Data, wanted: string | undefined) {
  const receipt = history.find((r) => !r.undone && r.id === wanted);
  const away = [...ignored, ...settled].find((i) => i.key === wanted);
  // Steps stay among the problems you can act on, or among the warnings for authors.
  const forAuthors = !!all.find((i) => i.key === wanted)?.sourceOnly;
  const issues = all.filter((i) => !!i.sourceOnly === forAuthors);
  const found = wanted !== undefined && !receipt && !away ? issues.findIndex((i) => i.key === wanted) : undefined;
  const missing = wanted !== undefined && !receipt && !away && (found === undefined || found < 0);
  const at = receipt || away ? -1 : found !== undefined && found >= 0 ? found : -1;
  const next = wanted !== undefined && !missing && issues.length > (at < 0 ? 0 : 1) ? issues[(at + 1) % issues.length] : undefined;
  const previous = next && at >= 0 ? issues[(at - 1 + issues.length) % issues.length] : undefined;
  return { receipt, issue: away ?? (at >= 0 ? issues[at] : undefined), next, previous, missing, at, count: issues.length };
}

export function Repair(data: Data & { route: Route }) {
  const wanted = data.route.path[1];
  const { receipt, issue, next, previous, missing, at, count } = pick(data, wanted);
  if (wanted === undefined) return <Overview {...data} />;
  if (receipt) return <Done key={receipt.id} {...data} receipt={receipt} next={next} />;
  if (issue) return <Open key={issue.key} {...data} issue={issue} next={next} previous={previous} at={at} count={count} />;
  if (missing) {
    return (
      <div className="mx-auto w-full max-w-[920px] px-6 pt-4">
        <Title>{t("Problems")}</Title>
        <EmptyState
          art="search"
          title={t("This problem is gone")}
          actions={<Button main icon="repair" onClick={() => { location.hash = link(["repair"]); }}>{t("Show all problems")}</Button>}
        >
          {t("It was repaired, ignored, or cleared by a newer scan.")}
        </EmptyState>
      </div>
    );
  }
  return <Overview {...data} />;
}

const TONE: Record<string, "neutral" | "loaded" | "limited"> = { [t("Safe to apply")]: "loaded", [t("Look first")]: "limited", [t("Review copies")]: "limited" };

/** Every open problem, to narrow down by agent and by repair, and those you ignored. */
function Overview(data: Data) {
  const { ignored, settled, history, changes, scan } = data;
  const issues = data.issues.filter((i) => !i.sourceOnly);
  const warnings = data.issues.filter((i) => i.sourceOnly);
  const ids = useMemo(() => ["", ...scan.agents.map((a) => a.id)], [scan]);
  const [agent, setAgent] = useStored<string>("repair-agent", ids, "");
  const [show, setShow] = useStored<ShowRepairs>("repair-show", SHOW_REPAIRS, "all");
  const [text, setText] = useState("");
  const chosen = scan.agents.find((a) => a.id === agent)?.id ?? null;
  const shown = narrow(issues, chosen, show, text);
  const safe = issues.filter(isSafe);
  const blocked = issues.filter((i) => i.effect === "blocks").length;
  const repairable = issues.filter(hasRepair).length;
  const kept = history.filter((r) => !r.undone);

  const narrowed = chosen !== null || show !== "all" || text.trim() !== "";
  const reset = () => {
    setAgent("");
    setShow("all");
    setText("");
  };
  return (
    <div className="h-full overflow-y-auto px-8 pt-3 pb-8">
      <div className="mx-auto w-full max-w-[920px]">
        <Title
          about={t("What stops or limits your skills. Every repair shows its changes first and can be undone.")}
          aside={
            safe.length > 0 && (
              <Button main icon="check" disabled={changes.busy} title={t("Each one can be undone")} onClick={() => changes.apply(safe)}>
                {changes.busy ? t("Applying…") : t("Apply {repairs}", { repairs: plural(safe.length, "safe repair") })}
              </Button>
            )
          }
        >
          {t("Problems")}
        </Title>
        {changes.error && (
          <p role="alert" className="mb-3 text-[13px] leading-5 text-blocked">{t("Not everything was repaired. {error}", { error: stop(backendText(changes.error)) })}</p>
        )}
        {issues.length === 0 ? (
          <Notice good title={t("There is nothing to repair")}>
            {kept.length > 0
              ? t("What you changed is listed below and in History. You can take each change back.")
              : t("nikothine found no problems in your skills and instructions. It lists a problem here when a later scan finds one.")}
          </Notice>
        ) : (
          <>
            <p className="mb-3 text-[13px] leading-5">
              <b className="font-semibold">{plural(issues.length, "open problem")}</b>
              <span className="text-soft">
                {blocked > 0 && <>{" · "}<span className="text-blocked">{blocked === 1 ? t("{count} blocks", { count: number(blocked) }) : t("{count} block", { count: number(blocked) })}</span></>}
                {" · "}{t("{count} with a repair from nikothine", { count: number(repairable) })}
                {ignored.length > 0 && ` · ${t("{count} ignored", { count: number(ignored.length) })}`}
              </span>
            </p>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <label className="relative shrink-0">
                <span className="sr-only">{t("Agent")}</span>
                <select value={chosen ?? ""} onChange={(e) => setAgent(e.target.value)} className="field-control cursor-pointer appearance-none pr-7">
                  <option value="">{t("All agents")}</option>
                  {scan.agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({number(issues.filter((i) => i.agents.includes(a.id)).length)})</option>
                  ))}
                </select>
                <Icon name="down" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-soft" />
              </label>
              <Segmented<ShowRepairs>
                label={t("Repair")}
                value={show}
                options={{ all: t("All"), repair: t("Has a repair ({count})", { count: number(repairable) }), none: t("No repair yet ({count})", { count: number(issues.length - repairable) }) }}
                onChange={setShow}
              />
              <div className="relative min-w-[150px] flex-1 sm:max-w-[240px]">
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-soft" />
                <input
                  type="search"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (composing(e.nativeEvent)) return;
                    if (e.key === "Escape" && text) {
                      e.preventDefault();
                      setText("");
                    }
                  }}
                  aria-label={t("Filter problems by title or skill")}
                  placeholder={t("Filter by title or skill")}
                  className="quiet-input w-full pl-8 [&::-webkit-search-cancel-button]:hidden"
                />
              </div>
              {narrowed && <span role="status" className="ml-auto text-[12px] text-soft tabular-nums">{t("{shown} of {total}", { shown: number(shown.length), total: number(issues.length) })}</span>}
            </div>
            {shown.length === 0 ? (
              <EmptyState art="search" title={t("No problem fits")} actions={<Button onClick={reset}>{t("Show all problems")}</Button>}>
                {chosen ? t("{agent} has no open problem of this kind.", { agent: AGENT[chosen] }) : t("Change the filter to see more.")}
              </EmptyState>
            ) : (
              <ul className="card @container overflow-hidden">
                {shown.map((issue) => (
                  <li key={issue.key} className="[contain-intrinsic-size:auto_56px] [content-visibility:auto]">
                    <ProblemRow issue={issue} />
                  </li>
                ))}
              </ul>
            )}
            <Together {...data} issues={issues} />
          </>
        )}
        <PluginAction {...data} />
        {warnings.length > 0 && (
          <section aria-labelledby="authors">
            <Heading aside={number(warnings.length)}><span id="authors">{t("Warnings for skill authors")}</span></Heading>
            <p className="mb-2.5 max-w-[70ch] text-[13px] leading-[18px] text-soft">
              {t("These concern skills that a plugin, an installer or an agent maintains. Only their authors can solve them, so they are not counted as open problems.")}
            </p>
            <ul className="card @container overflow-hidden">
              {warnings.map((issue) => <li key={issue.key}><ProblemRow issue={issue} /></li>)}
            </ul>
          </section>
        )}
        {issues.length > 0 && <Ways />}
        {ignored.length > 0 && (
          <section aria-labelledby="ignored">
            <Heading aside={number(ignored.length)}><span id="ignored">{t("Ignored by you")}</span></Heading>
            <p className="mb-2.5 max-w-[70ch] text-[13px] leading-[18px] text-soft">
              {t("They are not counted here or on Home. One comes back by itself when it touches another skill or agent, or when it starts to block.")}
            </p>
            <ul className="card">
              {ignored.map((issue) => (
                <li key={issue.key} className="flex min-h-10 items-center gap-3 px-3.5 py-1.5">
                  <IssueMark issue={issue} />
                  <a href={link(["repair", issue.key])} className="min-w-0 flex-1 text-[13px] leading-5 hover:underline">{backendText(issue.title)}</a>
                  <Button size="sm" variant="ghost" onClick={() => data.heed(issue)}>{t("Stop ignoring")}</Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {settled.length > 0 && (
          <section aria-labelledby="settled">
            <Heading aside={number(settled.length)}><span id="settled">{t("Kept as is")}</span></Heading>
            <p className="mb-2.5 max-w-[70ch] text-[13px] leading-[18px] text-soft">
              {t("You decided on these differences in Sync or in the Library. They are not counted here or on Home, and the repair for skills that are out of sync leaves them alone.")}
            </p>
            <ul className="card">
              {settled.map((issue) => (
                <li key={issue.key} className="flex min-h-10 items-center gap-3 px-3.5 py-1.5">
                  <Icon name="check" className="size-3.5 shrink-0 text-soft" />
                  <a href={link(["repair", issue.key])} className="min-w-0 flex-1 text-[13px] leading-5 hover:underline">{backendText(issue.title)}</a>
                  <Logos agents={issue.agents} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {kept.length > 0 && (
          <section aria-labelledby="recent">
            <Heading aside={kept.length > 5 ? <a href={link(["activity"])} className="font-medium text-accent hover:underline">{t("See all in History")}</a> : undefined}><span id="recent">{t("Done recently")}</span></Heading>
            <ul className="card">
              {kept.slice(0, 5).map((r) => (
                <li key={r.id}>
                  <a href={link(["repair", r.id])} className="flex min-h-10 items-center gap-3 px-3.5 py-1.5 hover:bg-hover">
                    <Icon name="check" className="size-3.5 shrink-0 text-loaded" />
                    <span className="min-w-0 flex-1 text-[13px] leading-5">{backendText(r.title)}</span>
                    <span className="shrink-0 text-[12px] text-soft tabular-nums">{day(r.at)}</span>
                    <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

const fixWith = (agent: string) => t("Fix with {agent}", { agent });

/** One session with an agent for everything that is open. */
function Together({ scan, instructions, issues, home }: Data) {
  const [said, say] = useState<string | null>(null);
  const { destination } = useMachine();
  const text = () =>
    promptForAll(issues.map((issue) => ({ issue, places: evidence(issue, scan, instructions, home) })), home, destination && address(destination));
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex flex-wrap gap-2">
        <OpenAgent label={fixWith} scan={scan} text={text} say={say} />
        <Copy text={text}>{t("Copy prompt")}</Copy>
      </div>
      <p role="status" className="min-w-[225px] flex-1 text-[12px] leading-4 text-soft">
        {destination ? t("Use this prompt with an agent on the selected machine.") : said ?? (scan.agents.some((a) => a.binary) ? t("One prompt for every open problem. Review the plan in Terminal before edits.") : t("One prompt for every open problem."))}
      </p>
    </div>
  );
}

function PluginAction({ scan, changes, fixes, home }: Data) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const flagged = new Set(scan.skills.flatMap((s) => s.cells.flatMap((c) => c.entries.flatMap((e) =>
    e.scope.kind === "plugin" && e.findings.length ? [c.agent + "/" + e.scope.plugin] : []))));
  const older = fixes.some((f) => f.id.startsWith("older-plugin-"));
  if (!flagged.size && !older) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3 panel px-4 py-3.5">
      <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-limited/10 text-limited">
        <Icon name="warning" className="size-4" />
      </span>
      <div className="min-w-[200px] flex-1">
        <h2 className="text-[15px] leading-5 font-semibold">{t("Flagged plugins")}</h2>
        <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
          {t("Some flagged skills or older copies come from plugins. Turning one off also turns off its healthy skills and servers.")}
        </p>
        {error && <p role="alert" className="mt-1 text-[12px] leading-4 text-blocked">{backendText(error)}</p>}
      </div>
      <Button
        disabled={changes.busy}
        onClick={() => {
          setError("");
          api.previewPlugins().then(setPlan, (e) => setError(String(e)));
        }}
      >
        {older ? t("Disable flagged plugins…") : t("Disable flagged plugins ({count})…", { count: flagged.size })}
      </Button>
      {plan && (
        <Dialog
          frame={frame}
          title={backendText(plan.title)}
          onClose={() => setPlan(null)}
          confirm={t("Disable plugins")}
          onConfirm={!plan.edits.length || changes.busy ? null : () => {
            setPlan(null);
            void changes.perform(() => api.disablePlugins(plan.stamp));
          }}
        >
          <p className="my-3 text-soft">{t("This turns off the whole plugin, including healthy skills and servers. You can undo it afterwards.")}</p>
          {plan.notes.map((note) => <p key={note}>{backendText(note)}</p>)}
          {plan.edits.map((edit) => <p className="mt-2 text-soft" key={edit.path}><Path>{short(edit.path, home)}</Path></p>)}
        </Dialog>
      )}
    </div>
  );
}

function ProblemRow({ issue }: { issue: Issue }) {
  const chip = outlook(issue);
  return (
    <a
      href={link(["repair", issue.key])}
      className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-1.5 px-4 py-3 transition-colors duration-100 hover:bg-hover focus-visible:-outline-offset-2 @min-[620px]:grid-cols-[auto_minmax(0,1fr)_auto]"
    >
      <span className={`grid size-9 place-items-center rounded-[10px] ${issue.effect === "blocks" ? "bg-blocked/12" : "bg-limited/12"}`}><IssueMark issue={issue} className="size-3.5" /></span>
      <span className="min-w-0">
        <span className="block text-[14px] leading-5 font-semibold">{backendText(issue.title)}</span>
        {issue.why && <span className="mt-0.5 line-clamp-1 text-[13px] leading-[18px] text-soft"><Message>{backendText(issue.why)}</Message></span>}
      </span>
      <span className="col-start-2 flex items-center gap-2.5 @min-[620px]:col-start-3 @min-[620px]:justify-end">
        <Badge tone={chip.tone}>{chip.text}</Badge>
        <Logos agents={issue.agents} />
      </span>
    </a>
  );
}

/** What "Safe to apply", "Look first" and the other labels promise. */
function Ways() {
  return (
    <section aria-labelledby="ways" className="mt-4 panel px-4 py-3.5">
      <h2 id="ways" className="text-[15px] leading-5 font-semibold">{t("What the labels mean")}</h2>
      <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[12px] leading-[18px] @min-[560px]:grid-cols-[auto_minmax(0,1fr)]">
        {WAYS.map(([label, meaning]) => (
          <Fragment key={label}>
            <dt className="pt-px"><Badge tone={TONE[label] ?? "neutral"}>{label}</Badge></dt>
            <dd className="mb-1.5 text-soft @min-[560px]:mb-0">{meaning}</dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}

/** What the evidence pane holds for a problem. */
function panes(issue: Issue, places: Place[]) {
  const { skills } = issue;
  const files = places.filter((p) => p.skill === null);
  return {
    skills,
    files,
    places: skills.length > 0 || files.length > 0,
    tokens: skills.length === 0 || issue.tokens !== null,
  };
}

/** The panes beside an open problem: where it is, and for instructions what each agent reads. */
export function RepairPanes(data: Data & { route: Route }) {
  const { issue } = pick(data, data.route.path[1]);
  const { scan, instructions, home } = data;
  const places = useMemo(
    () => (issue ? evidence(issue, scan, instructions, home) : []),
    [issue, scan, instructions, home],
  );
  if (!issue) return null;
  const view = panes(issue, places);
  if (!view.places && !view.tokens) return null;
  return (
    <aside aria-label={t("Evidence")} className="hidden w-[248px] shrink-0 flex-col gap-2 min-[1100px]:flex xl:w-[300px]">
      <EvidencePanes data={data} issue={issue} places={places} />
    </aside>
  );
}

function EvidencePanes({
  data,
  issue,
  places,
  flat = false,
}: {
  data: Data;
  issue: Issue;
  places: Place[];
  flat?: boolean;
}) {
  const view = panes(issue, places);
  const some = view.places;
  return (
    <div className={flat ? "flex flex-col gap-5" : "flex min-h-0 flex-1 flex-col gap-2"}>
      {some && (
        <section key={issue.key} className={flat ? "" : "sheet flex min-h-0 flex-1 flex-col"}>
          {view.skills.length > 0 ? (
            <PaneHead
              flat={flat}
              title={plural(view.skills.length, "skill")}
              to={link(["skills"], { problem: issue.key, view: "map" })}
              action={t("Show on map")}
            />
          ) : (
            <PaneHead flat={flat} title={plural(view.files.length, "place")} to={link(["instructions"])} action={t("All files")} />
          )}
          <PlaceList
            issue={issue}
            places={places}
            home={data.home}
            flat={flat}
            className={
              flat
                ? "card"
                : "min-h-0 flex-1 divide-y divide-rule overflow-y-auto border-t border-rule px-3.5"
            }
          />
        </section>
      )}
      {view.tokens && (
        <section className={flat ? "" : `sheet pb-3.5 ${some ? "" : "flex-1"}`}>
          <PaneHead flat={flat} title={t("Read before you type")} to={link(["instructions"])} action={t("Files")} />
          <div className={flat ? "card px-3.5 py-3" : "px-3.5"}>
            <Tokens {...data} only={issue.agents} />
          </div>
        </section>
      )}
    </div>
  );
}

function PlaceList({
  issue,
  places,
  home,
  flat,
  className,
}: {
  issue: Issue;
  places: Place[];
  home: string;
  flat: boolean;
  className: string;
}) {
  const { skills, files } = panes(issue, places);
  const cell = flat ? "px-3.5 py-3" : "py-2.5";
  return (
    <ul className={className}>
      {skills.map((skill) => (
        <li key={skill} className={cell}>
          <a
            href={link(["skills", skill])}
            className="flex items-center gap-2.5 text-[13px] leading-5 font-medium hover:underline"
          >
            <SkillTile name={skill} size="sm" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{skill}</span>
          </a>
          {places
            .filter((p) => p.skill === skill)
            .map((place) => (
              <PlaceLines key={`${place.path}:${place.line}:${place.message}`} place={place} home={home} />
            ))}
        </li>
      ))}
      {files.map((place) => (
        <li key={`${place.path}:${place.line}:${place.message}`} className={cell}>
          <p className="text-[13px] leading-5 font-medium">
            <Path>{short(place.path, home)}</Path>
          </p>
          <PlaceLines place={place} home={home} />
        </li>
      ))}
    </ul>
  );
}

function PlaceLines({ place, home }: { place: Place; home: string }) {
  const { api, destination } = useMachine();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const show = () => (destination ? navigator.clipboard.writeText(place.path) : api.show(place.path))
    .then(
      () => {
        setError(null);
        setCopied(true);
      },
      (e) => setError(String(e)),
    );
  const remote = !!destination;
  return (
    <div className="mt-1.5 text-[13px] leading-[19px] text-soft">
      <p>
        <Message>{backendText(place.message)}</Message>
      </p>
      {place.owner && place.owner.kind !== "unknown" && (
        <p className="mt-1 text-[12px] leading-4">{t("Managed by {owner}", { owner: ownerName(place.owner) })}</p>
      )}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <Logos agents={place.agents} />
        {place.line !== null && (
          <span className="text-[12px] leading-4 whitespace-nowrap tabular-nums">{t("line {line}", { line: number(place.line) })}</span>
        )}
        <button
          type="button"
          title={short(place.path, home)}
          onClick={show}
          className="-mr-1.5 ml-auto inline-flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-[12px] leading-4 whitespace-nowrap text-soft transition-colors duration-100 hover:bg-hover hover:text-ink"
        >
          <Icon name={remote ? (copied ? "check" : "copy") : "folder"} className="size-3.5" />
          {remote ? (copied ? t("Path copied") : t("Copy remote path")) : t("Show in Finder")}
          <span className="sr-only">: {short(place.path, home)}</span>
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-[12px] leading-4 text-blocked [overflow-wrap:anywhere]">
          {stop(backendText(error))}
        </p>
      )}
    </div>
  );
}

function PaneHead({ title, to, action, flat = false }: { title: string; to: string; action: string; flat?: boolean }) {
  return (
    <header className={`flex shrink-0 items-center justify-between gap-3 ${flat ? "pb-2" : "h-11 px-3.5"}`}>
      <h2 className="truncate text-[15px] leading-5 font-semibold">{title}</h2>
      <a
        href={to}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] text-[12px] leading-4 font-medium text-accent hover:underline"
      >
        {action}
        <Icon name="next" className="size-3" />
      </a>
    </header>
  );
}

/** The panes in a sheet, for windows too narrow to hold them beside the problem. */
function EvidenceDialog({
  data,
  issue,
  places,
  title,
  onClose,
}: {
  data: Data;
  issue: Issue;
  places: Place[];
  title: string;
  onClose(): void;
}) {
  const frame = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => frame.current?.showModal(), [frame]);
  return (
    <dialog
      ref={frame}
      onClose={onClose}
      aria-labelledby={label}
      className="m-auto max-h-[calc(100%-32px)] w-[min(560px,calc(100%-32px))] flex-col overflow-hidden panel p-0 text-ink shadow-[var(--dialog-shadow)] open:flex"
    >
      <header className="flex shrink-0 items-start gap-3 px-5 pt-4 pb-2">
        <div className="min-w-0 flex-1">
          <h2 id={label} className="text-[17px] leading-6 font-semibold">
            {title}
          </h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">{backendText(issue.title)}</p>
        </div>
        <Tool icon="close" label={t("Close")} onClick={() => frame.current?.close()} className="-mt-1 -mr-2" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5">
        <EvidencePanes data={data} issue={issue} places={places} flat />
      </div>
    </dialog>
  );
}

/** The buttons never move, whatever is above them. */
function Frame({
  steps,
  children,
  note,
  extra,
  buttons,
}: {
  steps?: ReactNode;
  children: ReactNode;
  note: ReactNode;
  extra?: ReactNode;
  buttons: ReactNode;
}) {
  return (
    <section className="flex h-full flex-col">
      {steps && <div className="shrink-0 px-6 pt-2"><div className="mx-auto w-full max-w-[760px]">{steps}</div></div>}
      <div className={`min-h-0 flex-1 overflow-y-auto px-6 pb-6 ${steps ? "pt-2" : "pt-4"}`}>
        <div className="mx-auto w-full max-w-[760px]">{children}</div>
      </div>
      <footer className="m-2.5 shrink-0 panel p-2.5 pl-3.5">
        <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center gap-x-4 gap-y-2.5">
          <div className="flex min-w-0 flex-1 basis-[260px] items-center gap-3">
            <div className="min-w-0 flex-1 text-[12px] leading-[18px] text-soft">{note}</div>
            {extra}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{buttons}</div>
        </div>
      </footer>
    </section>
  );
}

function Next({ to }: { to: Issue | undefined }) {
  return (
    to && (
      <Button onClick={() => (location.hash = link(["repair", to.key]))}>
        {t("Next")}
        <Icon name="next" className="size-3.5" />
      </Button>
    )
  );
}

/** The way back to the list, and through the problems one after another. */
function Steps({ at, count, previous, next }: { at: number; count: number; previous: Issue | undefined; next: Issue | undefined }) {
  const go = (to: Issue | undefined) => { if (to) location.hash = link(["repair", to.key]); };
  return (
    <nav aria-label={t("Problem navigation")} className="flex min-h-8 items-center gap-1 text-[13px] leading-[18px] text-soft">
      <a href={link(["repair"])} className="-ml-2 mr-auto inline-flex h-7 items-center gap-1 rounded-control px-2 font-medium transition-colors hover:bg-hover hover:text-ink">
        <Icon name="back" className="size-3.5" />
        {t("All problems")}
      </a>
      {at >= 0 && next && <span className="mr-1 tabular-nums">{t("{current} of {total}", { current: number(at + 1), total: number(count) })}</span>}
      {previous && <Button size="sm" variant="ghost" icon="back" title={backendText(previous.title)} onClick={() => go(previous)}>{t("Previous")}</Button>}
      {next && (
        <Button size="sm" variant="ghost" title={backendText(next.title)} onClick={() => go(next)}>
          {t("Next")}
          <Icon name="next" className="size-3.5" />
        </Button>
      )}
    </nav>
  );
}

/** What the top row says can be done about a problem, and how it reads. */
function outlook(issue: Issue): { text: string; tone: "neutral" | "loaded" | "limited" } {
  if (issue.sourceOnly) return { text: t("Managed copy"), tone: "neutral" };
  const said = wayOut(issue);
  if (said === t("Safe to apply")) return { text: said, tone: "loaded" };
  if (said === t("Look first") || said === t("Review copies")) return { text: said, tone: "limited" };
  return { text: said, tone: "neutral" };
}

function Open({ issue, next, previous, at, count, ...data }: Data & { issue: Issue; next: Issue | undefined; previous: Issue | undefined; at: number; count: number }) {
  const { destination } = useMachine();
  const { home, changes, scan, instructions } = data;
  const advisor = useAdvisor(data);
  const safe = data.issues.filter(isSafe);
  const ignored = data.ignored.includes(issue);
  const { fix } = issue;
  const blocks = issue.effect === "blocks";
  const { held, settled = false } = issue;
  // An agent can still help where nikothine could not have made the repair anyway.
  const gated = !!held && !fix?.error;
  const askable = !issue.sourceOnly && !canApply(issue) && !fix?.command && !gated && !settled;
  const ask = askable ? askFooter(data, issue) : null;
  const places = useMemo(() => evidence(issue, scan, instructions, home), [issue, scan, instructions, home]);
  const text = promptFor(issue, places, home, destination && address(destination));
  const [said, say] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const view = panes(issue, places);
  const hasPane = view.places || view.tokens;
  const able = advisor.able.length > 0;
  const canAsk = askable && able;
  const openable = !destination && scan.agents.some((a) => a.binary);
  const chip = outlook(issue);
  const note = changes.error
    ? stop(backendText(changes.error))
    : settled
      ? t("Nothing changes. In Sync you can review it again.")
      : ignored
      ? t("You ignored this. It comes back when it touches another skill or agent.")
      : gated
      ? t("Preview changes before syncing. One Undo restores the original copies.")
      : issue.sourceOnly
        ? t("Read again after the source update reaches this machine.")
        : canApply(issue)
          ? t("The original is kept, so you can undo this.")
          : fix?.command
            ? destination
              ? t("Run the command on the selected machine, then read again.")
              : t("It runs in a terminal window that you can see. Read again when it is done.")
            : (ask?.note ??
              (said
                ? stop(said)
                : destination
                  ? t("Use the prompt on the selected machine.")
                  : t("An agent can fix this with you. It opens in a terminal, told to ask before it edits.")));
  return (
    <Frame
      steps={<Steps at={at} count={count} previous={previous} next={next} />}
      note={note}
      extra={
        hasPane && (
          <Button size="sm" icon="inspector" className="min-[1100px]:hidden" onClick={() => setSheet(true)}>
            {view.places ? t("Evidence") : t("Tokens")}
          </Button>
        )
      }
      buttons={
        <>
          {safe.length > 0 && (safe.length > 1 || !isSafe(issue)) && (
            <Button
              disabled={changes.busy}
              title={isSafe(issue) ? t("Also applies the other safe repairs") : t("Applies every safe repair in this scan")}
              onClick={() => changes.apply(safe)}
            >
              {safe.length === 1 ? t("Apply 1 safe repair") : t("Apply all {repairs}", { repairs: plural(safe.length, "safe repair") })}
            </Button>
          )}
          {(gated || settled) && (
            <Button main icon="sync" onClick={() => (location.hash = link(["sync"], { view: "skills" }))}>{t("Review in Sync")}</Button>
          )}
          {canApply(issue) && (
            <Button main disabled={changes.busy} onClick={() => changes.apply([issue])}>
              <Icon name="check" className="size-3.5" />
              {changes.busy ? t("Applying…") : t("Apply repair")}
            </Button>
          )}
          {fix?.command && !destination && <Copy main text={fix.command}>{t("Copy command")}</Copy>}
          {askable && !ask && (
            <>
              <Copy main={!canAsk && (!!destination || !openable)} text={text}>
                {t("Copy prompt")}
              </Copy>
              <OpenAgent main={!canAsk && !destination} label={fixWith} scan={scan} text={text} say={say} />
            </>
          )}
          {ask?.buttons}
        </>
      }
    >
      <header>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {!settled && (
            <span className={`inline-flex items-center gap-2 text-[13px] leading-5 font-semibold ${blocks ? "text-blocked" : "text-limited"}`}>
              <IssueMark issue={issue} className="size-3" />
              {STATE[blocks ? "red" : "amber"]}
            </span>
          )}
          <span title={wayOutWhy(issue) || undefined}><Badge tone={chip.tone}>{chip.text}</Badge></span>
          {!settled && <button
            type="button"
            title={ignored ? t("Count it again and show it on Home") : t("Hide it until it touches another skill or agent. You find it again under Ignored.")}
            onClick={() => {
              if (ignored) return data.heed(issue);
              data.ignore(issue);
              location.hash = link(next ? ["repair", next.key] : ["repair"]);
            }}
            className="-mr-2 ml-auto inline-flex h-7 items-center rounded-control px-2 text-[12px] leading-4 font-medium text-soft transition-colors duration-100 hover:bg-hover hover:text-ink"
          >
            {ignored ? t("Stop ignoring") : t("Ignore")}
          </button>}
        </div>
        <h1 className="mt-2 text-[28px] leading-[34px] font-bold tracking-[-0.022em] text-balance">{backendText(issue.title)}</h1>
        {issue.why && (
          <p className="mt-2 max-w-[62ch] text-[14px] leading-[22px] text-soft">
            <Message>{backendText(issue.why)}</Message>
          </p>
        )}
        {ignored && (
          <div className="mt-4 flex max-w-[68ch] flex-wrap items-center gap-x-3 gap-y-2 rounded-[10px] bg-field px-3.5 py-2.5 text-[13px] leading-5">
            <Icon name="eye" className="size-4 shrink-0 text-soft" />
            <span className="min-w-0 flex-1">{t("You ignored this problem. It is not counted until you stop ignoring it.")}</span>
            <Button size="sm" onClick={() => data.heed(issue)}>{t("Stop ignoring")}</Button>
          </div>
        )}
      </header>

      {held && <OnPurpose data={data} held={held} left={settled ? [] : issue.skills} />}
      {fix && !gated && !settled && (
        <section>
          <Part>{t("What the repair does")}</Part>
          <p className="mb-2 max-w-[62ch] text-[14px] leading-[22px] font-medium">
            <Message>{stop(backendText(fix.action))}</Message>
          </p>
          {wayOutWhy(issue) && (
            <p className="mb-3 flex max-w-[62ch] items-start gap-2 text-[13px] leading-5 text-soft">
              <span className="shrink-0 pt-px"><Badge tone={chip.tone}>{chip.text}</Badge></span>
              <span>{wayOutWhy(issue)}</span>
            </p>
          )}
          {fix.note && (
            <p className="mb-3 flex max-w-[62ch] items-start gap-2 text-[13px] leading-5">
              <Icon name="info" className="mt-0.5 size-3.5 shrink-0 text-soft" />
              <span>
                <b className="font-semibold">{t("Check first:")}</b> <Message>{backendText(fix.note)}</Message>
                {end(backendText(fix.note))}
              </span>
            </p>
          )}
          {fix.tokens !== null && (
            <div className="mb-3 flex items-center justify-between gap-4 panel px-4 py-3">
              <span className="min-w-0 text-[13px] leading-5 text-soft">{t("What you save in every session")}</span>
              <span className="flex shrink-0 items-baseline gap-1.5 whitespace-nowrap">
                <b className="text-[20px] leading-6 font-semibold tracking-[-0.02em] text-ink tabular-nums">
                  {number(fix.tokens)}
                </b>
                <span className="text-[12px] leading-4 text-soft">{t("tokens")}</span>
              </span>
            </div>
          )}
          {fix.edits.map((edit) => (
            <Change key={edit.path} edit={edit} home={home} />
          ))}
          {fix.command && <Command command={fix.command} />}
          {fix.error && (
            <p
              role="alert"
              className="mt-3 flex max-w-[62ch] items-start gap-2 rounded-[10px] border border-blocked/25 bg-blocked/5 px-3.5 py-2.5 text-[13px] leading-5 text-blocked"
            >
              <Icon name="warning" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t("nikothine cannot make this change: {error}", { error: backendText(fix.error) })}
                {end(backendText(fix.error))}
              </span>
            </p>
          )}
        </section>
      )}

      {canApply(issue) && (
        <section>
          <Part>{t("How to undo it")}</Part>
          <p className="flex max-w-[62ch] items-start gap-2 text-[13px] leading-5 text-soft">
            <Icon name="info" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t("nikothine keeps a private copy of every file it changes. After you apply, Undo stands where Apply was. Later you find the repair in History, with its own Undo.")}
            </span>
          </p>
        </section>
      )}

      {issue.sourceOnly && (
        <section>
          <Part>{t("Change the source")}</Part>
          <div className="panel p-4">
            <div className="flex items-start gap-3">
              <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
              <div className="min-w-0 max-w-[62ch] space-y-2 text-[13px] leading-5 text-soft">
                <p>{t("Every affected copy is managed. A local edit can disappear at the next update.")}</p>
                <p>
                  {t("Open a skill to check its source and which agents use it. Update the source and reinstall, or choose Ignore if this limitation is acceptable. Ignoring leaves the skill unchanged.")}
                </p>
              </div>
            </div>
          </div>
          {((!destination && data.cloud.connection?.gh) || issue.skills.length > 0) && (
            <ul className="card mt-3">
              {!destination && data.cloud.connection?.gh && (
                <li>
                  <a
                    href={link(["settings", "sources"])}
                    className="group flex min-h-10 items-center gap-2 px-3.5 text-[13px] leading-5 hover:bg-hover"
                  >
                    <span className="min-w-0 flex-1 font-medium text-accent group-hover:underline">
                      {t("Open shared rules and skills")}
                    </span>
                    <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                  </a>
                </li>
              )}
              {issue.skills.map((skill) => (
                <li key={skill}>
                  <a
                    href={link(["skills", skill])}
                    className="group flex min-h-10 items-center gap-2 px-3.5 text-[13px] leading-5 hover:bg-hover"
                  >
                    <span className={"min-w-0 flex-1 font-medium text-accent [overflow-wrap:anywhere] group-hover:underline"}>
                      {skill}
                    </span>
                    <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {issue.key.endsWith("missing-server") && (
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] leading-5">
          <a className="font-medium text-accent hover:underline" href={link(["mcp"])}>
            {t("Check MCP registrations and switches")}
          </a>
          <a className="font-medium text-accent hover:underline" href={link(["compare"])}>
            {t("Compare machines")}
          </a>
        </div>
      )}

      {askable && <AskPart {...data} issue={issue} advisor={advisor} heading={(text) => <Part>{text}</Part>} />}

      {issue.agents.length > 0 && (
        <section>
          <Part>{t("Seen in")}</Part>
          <ul className="card">
            {issue.agents.map((agent) => (
              <li key={agent}>
                <a href={link(["agents", agent])} className="group flex min-h-10 items-center gap-3 px-3.5 hover:bg-hover">
                  {agent === "fx" ? (
                    <span aria-hidden className="size-[18px] shrink-0" />
                  ) : (
                    <Logo id={agent} className="size-[18px] text-[17px]" />
                  )}
                  <span className="min-w-0 flex-1 text-[13px] leading-5">{AGENT[agent]}</span>
                  {issue.skills.length > 0 && (
                    <span className="shrink-0 text-[12px] leading-4 text-soft tabular-nums">
                      {plural(issue.skills.filter((s) => issue.cells.has(cellKey(s, agent))).length, "skill")}
                    </span>
                  )}
                  <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sheet && hasPane && (
        <EvidenceDialog
          data={data}
          issue={issue}
          places={places}
          title={view.places ? t("Evidence") : t("Tokens")}
          onClose={() => setSheet(false)}
        />
      )}
    </Frame>
  );
}

function ReviewCopies({ data, names, close }: { data: Data; names: string[]; close(): void }) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [original] = useState(data.scan);
  const [skip, setSkip] = useState<string[]>([]);
  const chosen = names.filter(n => !skip.includes(n));
  const stale = original !== data.scan;
  const look = useLook(chosen.length && !stale ? JSON.stringify(chosen) : null, () => api.previewCopies(chosen));
  const plan = look && "preview" in look ? look.preview : null;
  return (
    <Dialog wide frame={frame} title={t("Review skill copies")} onClose={close}
      note={t("One undo restores the original folders.")} confirm={t("Sync {skills}", { skills: plural(chosen.length, "skill") })}
      onConfirm={!stale && plan && !data.changes.busy ? () => {
        close();
        void data.changes.repair(() => api.syncCopies(chosen, plan.stamp));
      } : null}>
      <p className="mb-3 text-[13px] text-soft">
        {t("Use the newest copy of each checked skill. An installer’s copy takes priority. Skills with a kept or excluded copy stay separate.")}
      </p>
      <ul className="card mb-3">
        {names.map(name => (
          <li key={name}>
            <label className="flex cursor-pointer items-center gap-3 px-4 py-2">
              <input type="checkbox" checked={!skip.includes(name)} className="size-4 accent-action"
                onChange={e => setSkip(e.target.checked ? skip.filter(n => n !== name) : [...skip, name])} />
              <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
            </label>
          </li>
        ))}
      </ul>
      {stale ? <p role="alert">{t("The scan changed. Close this preview and review again.")}</p>
        : !chosen.length ? <p role="status">{t("Select a skill to see what will change.")}</p>
        : <PreviewBox home={data.home} look={look} />}
    </Dialog>
  );
}

/** Only offer group changes for skills with no held copies. */
function OnPurpose({ data, held, left }: { data: Data; held: Held[]; left: string[] }) {
  const [review, setReview] = useState(false);
  const available = data.batchChanges && !data.scan.problems.length
    ? left.filter(name => !held.some(h => h.skill === name)) : [];
  const names = (h: Held) => list(h.agents.map((a) => AGENT[a]));
  const line = "group flex min-h-11 items-center gap-3 px-3.5 py-1.5 text-[13px] leading-5 hover:bg-hover";
  const mixed = new Map(held.filter((h) => !h.whole).map((h) => [h.skill, h]));
  const whole = held.filter((h) => h.whole);
  return (
    <>
      {left.length > 0 && (
        <section>
          <Part>{t("Skills to review")}</Part>
          <p className="mb-3 max-w-[62ch] text-[13px] leading-5 text-soft">
            {available.length > 0
              ? t("Preview the suggested copies together, or open a skill to choose a specific copy. Group changes skip skills with kept or excluded copies.")
              : t("Open a skill to choose which copy to use. Check any kept or excluded copies before using it everywhere.")}
          </p>
          {available.length > 0 && (
            <div className="mb-3">
              <Button icon="sync" disabled={data.changes.busy} onClick={() => setReview(true)}>
                {t("Review {skills}…", { skills: plural(available.length, "skill") })}
              </Button>
              {review && <ReviewCopies key={JSON.stringify(available)} data={data} names={available} close={() => setReview(false)} />}
            </div>
          )}
          <ul className="card">
            {left.map((skill) => {
              const part = mixed.get(skill);
              return (
                <li key={skill}>
                  <a href={link(["skills", skill])} className={line}>
                    <SkillTile name={skill} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="block font-medium">{skill}</span>
                      {part && (
                        <span className="block text-[12px] leading-4 text-limited">
                          {part.by === "kept" ? t("You kept this, and the scan is partial. Read again before you change it.") : t("Use everywhere also replaces the copy in {agents}, which the Library leaves out.", { agents: names(part) })}
                        </span>
                      )}
                    </span>
                    <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {whole.length > 0 && (
        <section>
          <Part>{t("Different on purpose")}</Part>
          <ul className="card">
            {whole.map((h) => (
              <li key={h.skill}>
                <a href={h.by === "kept" ? link(["sync"], { view: "skills" }) : link(["library"])} className={line}>
                  <SkillTile name={h.skill} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <span className="block font-medium">{h.skill}</span>
                    <span className="block text-[12px] leading-4 text-soft">{h.by === "kept" ? t("Kept as is in Sync") : t("The Library leaves out {agents}", { agents: names(h) })}</span>
                  </span>
                  <span className="shrink-0 font-medium text-accent group-hover:underline">{h.by === "kept" ? t("Open Sync") : t("Open Library")}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Part({ children }: { children: ReactNode }) {
  return (
    <h2 className="mt-6 mb-2.5 flex items-baseline justify-between gap-4 border-t border-rule pt-4 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
      {children}
    </h2>
  );
}

function Done({ receipt, next, home, changes, issues: all }: Data & { receipt: Receipt; next: Issue | undefined }) {
  const issues = all.filter((i) => !i.sourceOnly);
  const left = issues.find((i) => i.key === receipt.fix);
  const fresh = changes.fresh === receipt.id;
  return (
    <Frame
      note={changes.error ? stop(backendText(changes.error)) : t("Undo puts the original files back.")}
      buttons={
        <>
          <Next to={next} />
          <Button disabled={changes.busy} onClick={() => changes.undo(receipt)}>
            {changes.busy ? t("Undoing…") : t("Undo")}
          </Button>
        </>
      }
    >
      <header className="flex items-start gap-4">
        <span
          aria-hidden
          className="mt-0.5 grid size-11 shrink-0 place-items-center rounded-full bg-added text-loaded ring-1 ring-loaded/25"
        >
          <Icon name="check" className={`size-[22px] ${fresh ? "drawn" : ""}`} />
        </span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[13px] leading-5 font-semibold text-loaded">
            {personal(receipt) || left ? t("Done") : t("Fixed")}
            <span className="text-[12px] leading-4 font-normal text-soft tabular-nums">{day(receipt.at)}</span>
          </p>
          <h1 className="mt-1 text-[28px] leading-[34px] font-bold tracking-[-0.022em] text-balance">{backendText(receipt.title)}</h1>
        </div>
      </header>
      {left && (
        <div className="mt-4 flex max-w-[68ch] items-start gap-2.5 rounded-[10px] border border-limited/25 bg-limited/5 px-3.5 py-2.5 text-[13px] leading-5 text-limited">
          <Icon name="warning" className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {rich("This change is made, and nikothine still finds this problem: {problem}", {
              problem: (
                <a href={link(["repair", left.key])} className="font-medium text-accent underline-offset-2 hover:underline">
                  {backendText(left.title)}
                </a>
              ),
            })}
          </span>
        </div>
      )}
      <Part>{t("{items} changed", { items: plural(receipt.files.length, receipt.skill ? "place" : "file") })}</Part>
      <ul className="card">
        {receipt.files.map((file) => (
          <li key={file.path} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
            <span className="min-w-0 text-[13px] leading-5">
              <Path>{short(file.path, home)}</Path>
            </span>
            <span className="shrink-0 pt-px text-[12px] leading-5 whitespace-nowrap text-soft">
              {file.before.kind === "absent" ? t("Undo removes it") : t("Undo restores it")}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 flex max-w-[62ch] items-start gap-2 text-[13px] leading-[18px] text-soft">
        <Icon name="info" className="mt-0.5 size-3.5 shrink-0" />
        {t("Agents that are open now use the change from their next session.")}
      </p>
      <Part>{t("What next")}</Part>
      <ul className="card">
        {next ? (
          <li>
            <a href={link(["repair", next.key])} className="group flex min-h-11 items-center gap-3 px-3.5 py-2 hover:bg-hover">
              <IssueMark issue={next} />
              <span className="min-w-0 flex-1 text-[13px] leading-5">
                <span className="block text-[12px] leading-4 text-soft">{t("Next problem")}</span>
                {backendText(next.title)}
              </span>
              <Icon name="next" className="size-3.5 shrink-0 text-soft" />
            </a>
          </li>
        ) : (
          <li className="flex min-h-11 items-center gap-3 px-3.5 py-2 text-[13px] leading-5">
            <Icon name="checkCircle" className="size-4 shrink-0 text-loaded" />
            <span className="min-w-0 flex-1">{issues.length === 0 ? t("No open problem is left.") : t("This was the last problem in the list.")}</span>
          </li>
        )}
        <li>
          <button
            type="button"
            disabled={changes.busy}
            onClick={() => window.dispatchEvent(new Event("read-again"))}
            className="flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left text-[13px] leading-5 hover:bg-hover disabled:opacity-50"
          >
            <Icon name="reload" className="size-4 shrink-0 text-soft" />
            <span className="min-w-0 flex-1">{t("Read the folders again, to check that the problem is gone")}</span>
          </button>
        </li>
        <li>
          <a href={link(issues.length ? ["repair"] : [])} className="flex min-h-11 items-center gap-3 px-3.5 py-2 text-[13px] leading-5 hover:bg-hover">
            <Icon name={issues.length ? "repair" : "home"} className="size-4 shrink-0 text-soft" />
            <span className="min-w-0 flex-1">{issues.length ? t("All problems ({count} open)", { count: number(issues.length) }) : t("Back to Home")}</span>
            <Icon name="next" className="size-3.5 shrink-0 text-soft" />
          </a>
        </li>
      </ul>
    </Frame>
  );
}
