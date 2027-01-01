import { composing } from "../keyboard";
import { Fragment, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { backendText, t } from "../i18n";
import { type Audit, useAudit, warningsOf, worst } from "../audit";
import { Logo } from "../parts";
import { type Route, link, replace } from "../route";
import { type Filter, cellKey, matches, sourcesOf, usesOf } from "../summary";
import { explainCell, mapCellKind, skillBand } from "../map-layout";
import { SkillMaintenance } from "./skill-maintenance";
import { MapLegend, SkillMap } from "./map";
import type { AgentId, Colour, Skill, SkillCopy, Usage, Warning } from "../types";
import { SkillTile } from "../tile";
import { Button, EmptyState, Icon, Legend, Mark, type MarkState, Segmented, Title, markState } from "../ui";
import { AGENT, STATE, day, list, number, plural, order } from "../words";

const COLOURS: Colour[] = ["red", "amber", "gray"];

const VIEWS = { list: t("List"), table: t("Agents"), map: t("Map") };
type View = keyof typeof VIEWS;
/** The view you chose last, for the next time the screen opens without one. */
const VIEW = "skills-view";
const isView = (text: string | null): text is View => text === "map" || text === "table" || text === "list";
type Go = (change: Record<string, string | null>) => void;
type Chip = { key: string; text: string; mark?: MarkState; agent?: AgentId };

export function Skills(props: Data & { route: Route }) {
  const query = new URLSearchParams(props.route.query);
  if (query.get("maintenance") === "1") {
    query.delete("maintenance");
    return <SkillMaintenance scan={props.scan} usage={props.usage} back={link(["skills"], Object.fromEntries(query))} />;
  }
  return <SkillBrowser {...props} />;
}

function SkillBrowser({ scan, usage, home, issues, changes, route }: Data & { route: Route }) {
  const { api } = useMachine();
  const { query } = route;
  // The footer keeps this text itself, so that moving the pointer does not draw the screen again.
  const explain = useRef<((text: string | null) => void) | null>(null);
  const setPointed = useCallback((text: string | null) => explain.current?.(text), []);
  // An explanation belongs to the cell it came from.
  useEffect(() => setPointed(null), [query, setPointed]);
  const asked = query.get("view");
  const kept = localStorage.getItem(VIEW);
  const view: View = isView(asked) ? asked : isView(kept) ? kept : "list";
  const risky = query.get("risk") === "1";
  // The check reads every copy, so it waits until the screen is drawn.
  const [later, setLater] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setLater(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);
  const [audit, retryAudit] = useAudit(api, scan, later || risky);
  const found = audit.state === "read" ? audit.found : null;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (composing(e)) return;
      const target = e.target as HTMLElement;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || target.closest("input, textarea, select, [contenteditable], dialog")) return;
      e.preventDefault();
      field.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  const problem = issues.find((i) => i.key === query.get("problem") && i.skills.length > 0);
  const sort = query.get("sort");
  const filter: Filter = {
    text: query.get("q") ?? "",
    colour: COLOURS.find((c) => c === query.get("state")) ?? null,
    only: problem?.cells ?? null,
    agent: scan.agents.find((a) => a.id === query.get("agent"))?.id ?? null,
  };
  const go: Go = (change) => {
    setPointed(null);
    replace(link(["skills"], { ...Object.fromEntries(query), ...change }));
  };
  /** The filters go; the view and the sort stay. */
  const reset = () => {
    setPointed(null);
    replace(link(["skills"], { view: query.get("view"), sort }));
  };
  const choose = (next: View) => {
    localStorage.setItem(VIEW, next);
    go({ view: next === "list" ? null : next });
  };

  const copies = useMemo(() => new Map(scan.copies.map((c) => [c.id, c])), [scan]);
  const sources = useMemo(() => new Map(scan.skills.map((s) => [s.name, sourcesOf(s, copies)])), [scan, copies]);
  const from = query.get("from");
  const others = (skill: Skill, filter: Filter) => matches(skill, filter) && (!from || !!sources.get(skill.name)?.includes(from));
  const flags = (skill: Skill) => !!found && warningsOf(skill, found).length > 0;
  const fits = (skill: Skill, filter: Filter) => others(skill, filter) && (!risky || flags(skill));
  const base = scan.skills.filter((s) => fits(s, { ...filter, colour: null }));
  const shown = useMemo(() => {
    const found = scan.skills
      .filter((s) => fits(s, filter))
      .sort((a, b) => order(a.name, b.name));
    if (!usage || !sort) return found;
    const value = (skill: Skill) => {
      const uses = usesOf(skill, usage);
      return uses ? (sort === "last" ? uses.last : uses.count) : -1;
    };
    return found.sort((a, b) => value(b) - value(a));
  }, [scan, usage, query, problem, found]);

  const count = (colour: Colour) => base.filter((s) => fits(s, { ...filter, colour })).length;
  const agent = filter.agent;
  const chips: Chip[] = [
    ...(problem
      ? [{ key: "problem", text: backendText(problem.title), mark: problem.effect === "blocks" ? ("red" as const) : ("amber" as const) }]
      : []),
    ...(agent ? [{ key: "agent", text: t("Loaded in {agent}", { agent: AGENT[agent] }), agent }] : []),
  ];

  const chosen = Boolean(filter.text || filter.colour || from || risky || chips.length > 0);
  const flagged = scan.skills.filter((s) => flags(s) && others(s, { ...filter, colour: null })).length;
  const lit = useMemo(() => {
    if (!chosen) return null;
    const cells = shown.flatMap((s) =>
      s.cells
        .filter((c) => (!filter.agent || c.agent === filter.agent) && (!filter.colour || (c.colour === filter.colour && c.entries.length > 0)))
        .map((c) => cellKey(s.name, c.agent)),
    );
    return new Set(cells.filter((c) => !filter.only || filter.only.has(c)));
  }, [shown]);

  const hasSkipped = useMemo(
    () =>
      scan.skills.some((s) => {
        const band = skillBand(s);
        return band === "shared" && s.cells.some((c) => mapCellKind(s, c, band, copies) === "skipped");
      }),
    [scan, copies],
  );

  const point = useCallback((skill: Skill, cell: Skill["cells"][number]) => setPointed(explainCell(skill, cell, home, copies)), [home, copies, setPointed]);
  const leave = useCallback(() => setPointed(null), [setPointed]);
  const empty = shown.length === 0;
  return (
    <div className="flex h-full flex-col">
      <Title
        count={number(scan.skills.length)}
        about={t("What your agents know how to do, and where it works.")}
        aside={
          <>
            <Segmented label={t("View")} value={view} options={VIEWS} onChange={choose} />
            <Button main icon="plus" onClick={() => (location.hash = link(["discover", "skills"]))}>
              {t("Add a skill")}
            </Button>
          </>
        }
      >
        {t("Skills")}
      </Title>
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
        <NameFilter value={filter.text} go={go} field={field} />
        <div role="group" aria-label={t("Filter by state")} className="flex h-8 shrink-0 items-center rounded-control bg-field p-[3px]">
          <StateButton on={!filter.colour} onClick={() => go({ state: null })}>
            {t("All")} <Count>{number(base.length)}</Count>
          </StateButton>
          {COLOURS.map((colour) => (
            <StateButton
              key={colour}
              on={filter.colour === colour}
              onClick={() => go({ state: filter.colour === colour ? null : colour })}
            >
              <Mark state={colour} className="size-[11px]" />
              {STATE[colour]}
              <Count>{number(count(colour))}</Count>
            </StateButton>
          ))}
        </div>
        <SafetyButton audit={audit} on={risky} count={flagged} all={!chosen} go={go} retry={retryAudit} />
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            onClick={() => go({ [chip.key]: null })}
            className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-control bg-added pr-2 pl-2.5 text-[12px] font-medium text-accent transition-colors duration-100 hover:brightness-95"
          >
            {chip.mark && <Mark state={chip.mark} />}
            {chip.agent && <Logo id={chip.agent} className="size-3.5 text-[13px]" />}
            <span className="min-w-0 truncate">{chip.text}</span>
            <Icon name="close" className="size-3 shrink-0" />
            <span className="sr-only">{t(", remove this filter")}</span>
          </button>
        ))}
        {chosen && (
          <>
            <span role="status" className="text-[12px] text-soft tabular-nums">
              {t("{shown} of {total}", { shown: number(shown.length), total: plural(scan.skills.length, "skill") })}
            </span>
            <Button variant="ghost" size="sm" className="h-8 px-2.5" onClick={reset}>
              {t("Clear filters")}
            </Button>
          </>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          <a href={link(["skills"], { ...Object.fromEntries(query), maintenance: "1" })}
            className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[12px] font-medium text-accent hover:bg-hover">
            {t("Maintenance")} <Icon name="next" className="size-3" />
          </a>
          <SourceMenu sources={sources} from={from} go={go} />
          <a
            href={link(["compare"], { map: "all" })}
            className="inline-flex h-8 items-center gap-1.5 rounded-control px-2.5 text-[12px] font-medium text-soft transition-colors duration-100 hover:bg-hover hover:text-ink"
          >
            <Icon name="server" className="size-3.5" />
            {t("All machines")}
            <Icon name="next" className="size-3" />
          </a>
        </div>
      </div>
      {empty ? (
        <div className="flex min-h-0 flex-1 overflow-y-auto pb-3">
          {scan.skills.length === 0 ? (
            <EmptyState
              art="door"
              title={t("No skills yet")}
              className="m-auto"
              actions={<Button main icon="plus" onClick={() => (location.hash = link(["discover", "skills"]))}>{t("Find a skill")}</Button>}
            >
              {t("A skill teaches an agent how to do a task. Discover searches skills.sh and can install one skill for several agents at once.")}
            </EmptyState>
          ) : (
            <EmptyState
              art="search"
              title={t("No skill matches")}
              actions={
                <>
                  <Button main onClick={reset}>{t("Show all skills")}</Button>
                  {filter.text.trim() && (
                    <Button icon="compass" onClick={() => (location.hash = link(["discover", "skills"], { q: filter.text.trim() }))}>
                      {t("Search Discover")}
                    </Button>
                  )}
                </>
              }
              className="m-auto"
            >
              {risky && audit.state !== "read"
                ? t("The safety check is still reading your skills.")
                : filter.text.trim() && !filter.colour && !from && !risky && chips.length === 0
                  ? t("No skill on this machine has “{text}” in its name. It may be on skills.sh.", { text: filter.text.trim() })
                  : t("No skill on this machine fits all of these filters.")}
            </EmptyState>
          )}
        </div>
      ) : view === "map" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-3">
          <SkillMap
            scan={scan}
            copies={copies}
            sources={sources}
            lit={lit}
            point={point}
            leave={leave}
          />
          <Problems issues={issues} chosen={problem?.key} go={go} />
        </div>
      ) : (
        <div className="panel min-h-0 flex-1 overflow-auto" onMouseLeave={() => setPointed(null)}>
          <table className="w-full min-w-[480px] border-separate border-spacing-0 table-fixed tabular-nums">
            {view === "table" ? (
              <Matrix {...{ scan, copies, usage, home, changes, shown, sort, go, setPointed, found }} />
            ) : (
              <List {...{ copies, sources, usage, shown, sort, go, found }} />
            )}
          </table>
        </div>
      )}
      {!empty && view !== "list" && (
        <footer aria-live="polite" className="flex h-11 shrink-0 items-center overflow-hidden border-t border-rule text-[12px] leading-4 text-soft">
          <Explain set={explain}>
            <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-1">
              {view === "map" ? <MapLegend showSkipped={hasSkipped} /> : <Legend />}
              <span className="ml-auto shrink-0">
                {view === "map" ? t("Point at a mark to see what it means.") : t("Click a mark to turn the skill on or off. You can undo it.")}
              </span>
            </div>
          </Explain>
        </footer>
      )}
    </div>
  );
}

/** Shows what you point at, and otherwise the key. */
function Explain({ set, children }: { set: React.RefObject<((text: string | null) => void) | null>; children: React.ReactNode }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    set.current = setText;
    return () => { set.current = null; };
  }, [set]);
  return text ? <p title={text} className="line-clamp-2 w-full [overflow-wrap:anywhere]">{text}</p> : children;
}

function NameFilter({ value, go, field }: { value: string; go: Go; field: React.RefObject<HTMLInputElement | null> }) {
  return (
    <label className="flex h-8 w-44 items-center gap-2 rounded-control bg-field px-2.5 text-soft transition-colors duration-100 focus-within:bg-ground focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
      <Icon name="search" className="size-3.5 shrink-0" />
      <input
        ref={field}
        type="search"
        aria-label={t("Filter by name")}
        aria-keyshortcuts="/"
        title={t("Press / to filter")}
        placeholder={t("Filter by name")}
        value={value}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => go({ q: e.target.value })}
        onKeyDown={(e) => {
          if (composing(e.nativeEvent)) return;
          if (e.key === "Escape" && value) {
            e.preventDefault();
            go({ q: null });
          }
        }}
        className="min-w-0 flex-1 appearance-none bg-transparent text-[13px] text-ink outline-hidden placeholder:text-soft [&::-webkit-search-cancel-button]:appearance-none"
      />
      {value && (
        <button
          type="button"
          aria-label={t("Clear the name filter")}
          title={t("Clear the name filter")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => go({ q: null })}
          className="-mr-1 grid size-6 shrink-0 place-items-center rounded-[6px] text-soft transition-colors duration-100 hover:bg-chosen hover:text-ink"
        >
          <Icon name="close" className="size-3" />
        </button>
      )}
    </label>
  );
}

/** The sources with the most skills first. */
function SourceMenu({ sources, from, go }: { sources: Map<string, string[]>; from: string | null; go: Go }) {
  const counts = new Map<string, number>();
  for (const source of [...sources.values()].flat()) counts.set(source, (counts.get(source) ?? 0) + 1);
  // An address can name a source that is gone.
  if (from && !counts.has(from)) counts.set(from, 0);
  const tint = from ? "text-accent" : "text-soft";
  return (
    <span className="relative inline-flex">
      <Icon name="filter" className={`pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 ${tint}`} />
      <select
        aria-label={t("Where a skill came from")}
        title={from ?? undefined}
        value={from ?? ""}
        onChange={(e) => go({ from: e.target.value || null })}
        className={`h-8 w-52 max-w-full cursor-pointer appearance-none truncate rounded-control border pr-7 pl-8 text-[12px] transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
          from
            ? "border-transparent bg-added font-medium text-accent hover:border-accent/30"
            : "border-transparent bg-field text-ink hover:border-edge"
        }`}
      >
        <option value="">{t("From anywhere")}</option>
        {[...counts]
          .sort((a, b) => b[1] - a[1] || order(a[0], b[0]))
          .map(([source, count]) => (
            <option key={source} value={source}>
              {source} ({number(count)})
            </option>
          ))}
      </select>
      <Icon name="down" className={`pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 ${tint}`} />
    </span>
  );
}

/** Choosing one lights up its skills. */
function Problems(props: { issues: Data["issues"]; chosen: string | undefined; go: Go }) {
  const some = props.issues.filter((i) => i.skills.length > 0);
  if (some.length === 0) return null;
  return (
    <section aria-labelledby="map-problems" className="shrink-0">
      <h2 id="map-problems" className="mb-2 text-[12px] leading-4 font-semibold text-soft">
        {t("Show a problem on the map")}
      </h2>
      <div role="group" aria-labelledby="map-problems" className="flex flex-wrap gap-1.5">
        {some.map((issue) => {
          const on = issue.key === props.chosen;
          return (
            <button
              key={issue.key}
              type="button"
              aria-pressed={on}
              onClick={() => props.go({ problem: on ? null : issue.key })}
              className={`inline-flex min-h-8 max-w-full items-center gap-2 rounded-control border px-2.5 py-1 text-left text-[12px] leading-4 transition-colors duration-100 ${
                on
                  ? "border-accent/30 bg-added font-medium text-accent"
                  : "border-edge bg-ground text-ink hover:bg-hover"
              }`}
            >
              <Mark state={issue.effect === "blocks" ? "red" : "amber"} />
              <span className="text-pretty">{backendText(issue.title)}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

const HEAD =
  "sticky top-0 z-10 h-9 border-b border-rule bg-raised text-[12px] leading-4 font-medium whitespace-nowrap text-soft";
const CELL = "border-b border-rule";

function SortHead(props: { by: string; sort: string | null; go: Go; children: string; className?: string }) {
  const on = props.sort === props.by;
  return (
    <th scope="col" aria-sort={on ? "descending" : "none"} className={`${HEAD} pr-0 text-right last:pr-4 ${props.className ?? ""}`}>
      <button
        type="button"
        onClick={() => props.go({ sort: on ? null : props.by })}
        className={`-mr-1.5 inline-flex min-h-7 items-center justify-end gap-1 rounded-[6px] px-1.5 transition-colors duration-100 hover:bg-hover hover:text-ink ${
          on ? "font-semibold text-ink" : ""
        }`}
      >
        {props.children}
        {on && <Icon name="down" className="size-3" />}
      </button>
    </th>
  );
}

function Matrix(props: {
  scan: Data["scan"];
  copies: Map<string, SkillCopy>;
  usage: Usage | null;
  home: string;
  changes: Data["changes"];
  shown: Skill[];
  sort: string | null;
  go: Go;
  setPointed(text: string | null): void;
  found: Map<string, Warning[]> | null;
}) {
  return (
    <>
      <thead>
        <tr>
          <th scope="col" className={`${HEAD} pr-3 pl-4 text-left`}>
            {t("Skill")}
          </th>
          {props.scan.agents.map((agent) => (
            <th
              key={agent.id}
              scope="col"
              title={agent.name}
              className={`${HEAD} w-10 px-0 text-center align-middle @min-[760px]:w-[86px]`}
            >
              <span className="sr-only @min-[760px]:not-sr-only">{agent.name}</span>
              <span aria-hidden className="flex justify-center @min-[760px]:hidden">
                <Logo id={agent.id} className="size-4 text-[15px]" />
              </span>
            </th>
          ))}
          <SortHead by="uses" sort={props.sort} go={props.go} className="w-20 @min-[760px]:w-24">
            {t("Uses")}
          </SortHead>
        </tr>
      </thead>
      <tbody>
        {props.shown.map((skill) => (
          <tr key={skill.name} className="transition-colors duration-100 hover:bg-hover">
            <th
              scope="row"
              className={`${CELL} h-10 pr-3 pl-4 text-left font-normal`}
              onMouseEnter={() => props.setPointed(null)}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <SkillTile name={skill.name} size="sm" />
                <a
                  href={link(["skills", skill.name])}
                  title={skill.name}
                  className="min-w-0 truncate font-medium hover:underline hover:underline-offset-2"
                >
                  {skill.name}
                </a>
                {props.found && <Flag warnings={warningsOf(skill, props.found)} />}
              </span>
            </th>
            {skill.cells.map((cell) => {
              const state = markState(cell);
              const on = cell.switch.state === "on";
              const text = cell.switch.state === "none"
                  ? explainCell(skill, cell, props.home, props.copies)
                  : t(on ? "{explanation}. Click to turn it off" : "{explanation}. Click to turn it on", { explanation: explainCell(skill, cell, props.home, props.copies) });
              return (
                <td
                  key={cell.agent}
                  className={`${CELL} h-10 px-0 text-center align-middle`}
                  onMouseEnter={() => props.setPointed(text)}
                >
                  {cell.switch.state === "none" ? (
                    <>
                      <span aria-hidden className="inline-grid size-8 place-items-center align-middle">
                        <Mark state={state} />
                      </span>
                      <span className="sr-only">{text}</span>
                    </>
                  ) : (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={on}
                      aria-label={t("{skill} in {agent}", { skill: skill.name, agent: AGENT[cell.agent] })}
                      disabled={props.changes.busy}
                      onFocus={() => props.setPointed(text)}
                      onClick={() => {
                        props.setPointed(null);
                        void props.changes.make({ do: "switch", skill: skill.name, agent: cell.agent, on: !on }, null);
                      }}
                      className="inline-grid size-8 place-items-center rounded-control border border-transparent align-middle transition-colors duration-100 enabled:hover:border-edge enabled:hover:bg-ground enabled:active:bg-chosen disabled:opacity-40 focus-visible:outline-offset-0"
                    >
                      <Mark state={state} />
                    </button>
                  )}
                </td>
              );
            })}
            <td
              className={`${CELL} h-10 pr-4 text-right whitespace-nowrap`}
              onMouseEnter={() => props.setPointed(null)}
            >
              <UsesText skill={skill} usage={props.usage} />
            </td>
          </tr>
        ))}
      </tbody>
    </>
  );
}

const LIST_CELL = "border-b border-rule py-3 align-middle";

/** More rows than the tallest window shows. */
const SCREENFUL = 40;

function List(props: {
  copies: Map<string, SkillCopy>;
  sources: Map<string, string[]>;
  usage: Usage | null;
  shown: Skill[];
  sort: string | null;
  go: Go;
  found: Map<string, Warning[]> | null;
}) {
  // A screenful at once, and the rest without holding up the window.
  const [all, showAll] = useState(false);
  useEffect(() => {
    const soon = setTimeout(() => startTransition(() => showAll(true)));
    return () => clearTimeout(soon);
  }, []);
  return (
    <>
      <thead>
        <tr>
          <th scope="col" className={`${HEAD} pr-4 pl-4 text-left`}>
            {t("Skill")}
          </th>
          <th scope="col" className={`${HEAD} hidden pr-3 pl-0 text-left @min-[600px]:table-cell @min-[600px]:w-40 @min-[860px]:w-56`}>
            {t("Came from")}
          </th>
          <th scope="col" className={`${HEAD} hidden w-14 pr-2 text-right @min-[600px]:table-cell`}>
            {t("Copies")}
          </th>
          <SortHead by="uses" sort={props.sort} go={props.go} className="w-[72px] @min-[600px]:w-[84px] @min-[860px]:w-24">
            {t("Uses")}
          </SortHead>
          <SortHead by="last" sort={props.sort} go={props.go} className="w-[92px] @min-[600px]:w-[100px] @min-[860px]:w-32">
            {t("Last used")}
          </SortHead>
        </tr>
      </thead>
      <tbody>
        {(all ? props.shown : props.shown.slice(0, SCREENFUL)).map((skill) => {
          const ids = new Set(skill.cells.flatMap((c) => c.entries.flatMap((e) => e.copy ?? [])));
          const own = [...ids].flatMap((id) => props.copies.get(id) ?? []);
          const from = props.sources.get(skill.name) ?? [];
          const uses = props.usage && usesOf(skill, props.usage);
          return (
            <tr key={skill.name} className="transition-colors duration-100 hover:bg-hover">
              <th scope="row" className={`${LIST_CELL} pr-4 pl-4 text-left font-normal`}>
                <div className="flex items-center gap-3.5">
                <SkillTile name={skill.name} />
                <div className="min-w-0">
                <a
                  href={link(["skills", skill.name])}
                  className="inline-block max-w-full text-[14px] leading-5 font-semibold [overflow-wrap:anywhere] hover:underline hover:underline-offset-2"
                >
                  {skill.name}
                </a>
                {props.found && <Flag warnings={warningsOf(skill, props.found)} />}
                <p className="line-clamp-1 text-[13px] leading-[18px] break-words text-soft">
                  {own.find((c) => c.manifest.description)?.manifest.description ?? t("No description")}
                </p>
                </div>
                </div>
              </th>
              <td className={`${LIST_CELL} hidden pr-3 @min-[600px]:table-cell`} title={from.join("\n")}>
                <SourceName from={from} />
              </td>
              <td className={`${LIST_CELL} hidden pr-2 text-right @min-[600px]:table-cell`}>{number(ids.size)}</td>
              <td className={`${LIST_CELL} pr-0 text-right whitespace-nowrap`}>
                <UsesText skill={skill} usage={props.usage} />
              </td>
              <td className={`${LIST_CELL} pr-4 text-right whitespace-nowrap`}>
                {!props.usage ? (
                  ""
                ) : !uses ? (
                  <span className="text-soft">{t("unknown")}</span>
                ) : uses.count ? (
                  day(uses.last)
                ) : (
                  <span className="text-soft">{t("never seen")}</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </>
  );
}

/** Breaks at the slashes of a source first, and inside a part only when it cannot fit otherwise. */
function SourceName({ from }: { from: string[] }) {
  if (from.length === 0) return <span className="text-soft">—</span>;
  const parts = from[0]!.split(/(?<=\/)/);
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          <span className="inline-block max-w-full [overflow-wrap:anywhere]">{part}</span>
        </Fragment>
      ))}
      {from.length > 1 && (
        <>
          {" "}
          <span className="inline-block max-w-full text-soft [overflow-wrap:anywhere]">
            {t("and {count} more", { count: number(from.length - 1) })}
          </span>
        </>
      )}
    </>
  );
}

function UsesText({ skill, usage }: { skill: Skill; usage: Usage | null }) {
  if (!usage) return null;
  const uses = usesOf(skill, usage);
  if (!uses) return <span className="text-soft">{t("unknown")}</span>;
  const inferred = usage.agents.filter((a) => a.label === "inferred").map((a) => AGENT[a.agent]);
  return uses.inferred ? (
    <span title={t("Partly inferred. {agents} do not log skill calls", { agents: list(inferred) })}>
      {uses.atLeast ? t("at least {count}", { count: number(uses.count) }) : `~${number(uses.count)}`}
    </span>
  ) : (
    <>{uses.atLeast ? t("at least {count}", { count: number(uses.count) }) : number(uses.count)}</>
  );
}

/** The result of the safety check as a filter. It never calls a skill safe. */
function SafetyButton(props: { audit: Audit; on: boolean; count: number; all: boolean; go: Go; retry(): void }) {
  const { audit, on, count } = props;
  const look = `inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control px-2.5 text-[12px] whitespace-nowrap tabular-nums transition-colors duration-100`;
  if (audit.state === "failed") {
    return (
      <button type="button" onClick={props.retry} title={backendText(audit.error)} className={`${look} bg-field text-soft hover:text-ink`}>
        <Icon name="reload" className="size-3.5" />
        {t("Safety check failed. Try again")}
      </button>
    );
  }
  if (audit.state === "read" && count === 0 && props.all) {
    return (
      <span className={`${look} text-soft`} title={t("nikothine looked for risky text in every skill that does not come with an agent")}>
        <Icon name="shield" className="size-3.5 text-loaded" />
        {t("No known risky text")}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => props.go({ risk: on ? null : "1" })}
      title={t("Skills whose text downloads and runs programs, asks for passwords, or tells the agent to hide something")}
      className={`${look} ${on ? "bg-added font-medium text-accent hover:brightness-95" : "bg-field text-ink hover:bg-hover"}`}
    >
      {audit.state === "read" ? <Icon name="warning" className="size-3.5 text-limited" /> : <Icon name="reload" className={`size-3.5 ${audit.state === "reading" ? "spin-slow" : ""}`} />}
      {audit.state === "reading" ? t("Checking text…") : t("Has warnings")}
      {audit.state === "read" && <Count>{number(count)}</Count>}
    </button>
  );
}

/** A small sign beside the name of a skill with risky text. */
function Flag({ warnings }: { warnings: Warning[] }) {
  const risk = worst(warnings);
  if (!risk) return null;
  const text = t("{warnings} from the safety check", { warnings: plural(warnings.length, "warning") });
  return (
    <span title={`${text}: ${[...new Set(warnings.map((w) => backendText(w.message)))].join(", ")}`} className="ml-1.5 inline-flex align-[-2px]">
      <Icon name="warning" className={`size-3.5 ${risk === "danger" ? "text-blocked" : "text-limited"}`} />
      <span className="sr-only">{text}</span>
    </span>
  );
}

function StateButton(props: { on: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={props.on}
      onClick={props.onClick}
      className={`flex h-full shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px] whitespace-nowrap tabular-nums transition-colors duration-100 ${
        props.on ? "lifted font-medium text-ink" : "text-soft hover:text-ink"
      }`}
    >
      {props.children}
    </button>
  );
}

function Count({ children }: { children: React.ReactNode }) {
  return <span className="font-normal text-soft tabular-nums">{children}</span>;
}
