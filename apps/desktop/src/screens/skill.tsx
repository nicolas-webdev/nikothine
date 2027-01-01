import { type ReactNode, useEffect, useMemo, useState } from "react";
import { desktop, useMachine } from "../api";
import type { Changes, Data } from "../app";
import { backendText, rich, t } from "../i18n";
import { type Audit, useAudit } from "../audit";
import { ChangeDialog, type Wish, receivers } from "../change";
import { Copy } from "../open-agent";
import { Logo } from "../parts";
import { Warnings, plain } from "../preview";
import { link } from "../route";
import { sharing } from "../share";
import { countNote, hasSource, isLoaded, isSource, labelOf, sourcesOf } from "../summary";
import type { Cell, Entry, Hunk, Skill, SkillCopy, Usage } from "../types";
import { AgentTile, SkillTile } from "../tile";
import { Badge, Button, EmptyState, Heading, Icon, Mark, Message, Path, Toggle, markState } from "../ui";
import { AGENT, STATE, day, number, offReason, originOf, plural, short } from "../words";

/** Every part of the page sits in one centered column, so the eye never crosses the whole window. */
const COLUMN = "mx-auto w-full max-w-[920px] pb-4";

export function SkillPage(props: Data & { name: string }) {
  const { api } = useMachine();
  const { scan, usage, home, changes, name } = props;
  const [wish, setWish] = useState<Wish | null>(null);
  const [audit, retryAudit] = useAudit(api, scan, true);
  const skill = scan.skills.find((s) => s.name === name);
  const copies = useMemo(() => {
    const ids = new Set(skill?.cells.flatMap((c) => c.entries.flatMap((e) => e.copy ?? [])));
    return scan.copies.filter((c) => ids.has(c.id));
  }, [scan, skill]);
  if (!skill) {
    return (
      <div className={COLUMN}>
        <header className="mb-5">
          <h1 className="text-[22px] leading-[28px] font-semibold tracking-[-0.022em] [overflow-wrap:anywhere]">{name}</h1>
        </header>
        <EmptyState
          art="door"
          title={t("This skill is gone")}
          actions={
            <Button main icon="skills" onClick={() => (location.hash = link(["skills"]))}>
              {t("Show all skills")}
            </Button>
          }
        >
          {t("No agent on this machine has a skill named {name} any more.", { name })}
        </EmptyState>
      </div>
    );
  }
  const hashes = [...new Set(copies.map((c) => c.hash))];
  const version = (copy: SkillCopy) => String.fromCharCode(65 + (hashes.indexOf(copy.hash) % 26));
  const description = copies.find((c) => c.manifest.description)?.manifest.description;
  const sources = sourcesOf(skill, new Map(copies.map((c) => [c.id, c])));
  const loading = skill.cells.filter((c) => c.entries.some(isLoaded)).length;
  const open = receivers(skill);
  const givable = hasSource(skill);
  return (
    <div className={COLUMN}>
      <nav aria-label={t("Breadcrumb")} className="mb-2.5">
        <a
          href={link(["skills"])}
          className="group -ml-0.5 inline-flex items-center gap-1 rounded-[6px] py-0.5 text-[12px] leading-4 text-soft transition-colors duration-100 hover:text-ink"
        >
          <Icon name="back" className="size-3.5 transition-transform duration-150 ease-out group-hover:-translate-x-0.5" />
          {t("Skills")}
        </a>
      </nav>
      <header className="mb-1 flex items-start gap-5">
        <SkillTile name={skill.name} size="xl" />
        <div className="min-w-0 flex-1">
        <h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.024em] [overflow-wrap:anywhere]">{skill.name}</h1>
        <p className="mt-1 max-w-[68ch] cursor-text text-[14px] leading-[21px] text-soft select-text">{description ?? (copies.length ? t("No description") : t("This is only a link to a folder that is gone. There is no skill to read or give."))}</p>
        {sources.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="text-[12px] leading-4 text-soft">{t("Came from")}</span>
            {sources.map((source) => (
              <span
                key={source}
                className="inline-flex min-h-6 max-w-full items-center rounded-[6px] bg-field px-2 py-0.5 text-[12px] leading-4 font-medium text-soft [overflow-wrap:anywhere]"
              >
                {source}
              </span>
            ))}
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {open.length > 0 && copies.length > 0 && givable && (
            <Button main icon="plus" disabled={changes.busy} onClick={() => setWish({ do: "add" })}>
              {open.length > 1 ? t("Give to more agents…") : t("Give to {agent}…", { agent: AGENT[open[0]!] })}
            </Button>
          )}
          {copies.length > 0 && <Share name={skill.name} copies={copies} />}
        </div>
        </div>
      </header>

      <Heading
        aside={
          loading === 0
            ? t("None of {agents} load it", { agents: plural(skill.cells.length, "agent") })
            : t("Loaded in {loading} of {agents}", { loading: number(loading), agents: plural(skill.cells.length, "agent") })
        }
      >
        {t("In each agent")}
      </Heading>
      <div className="card">
        {skill.cells.map((cell) => (
          <Verdict
            key={cell.agent}
            cell={cell}
            usage={usage}
            name={skill.name}
            home={home}
            changes={changes}
            add={givable ? () => setWish({ do: "add", agent: cell.agent }) : null}
          />
        ))}
      </div>

      <Places
        skill={skill}
        copies={copies}
        home={home}
        text={(copy) => (hashes.length > 1 ? t("Version {version}", { version: version(copy) }) : copies.length > 1 ? t("Same copy") : t("Only copy"))}
        want={setWish}
      />

      <Safety audit={audit} retry={retryAudit} copies={copies} home={home} text={(copy) => (hashes.length > 1 ? t("Version {version}", { version: version(copy) }) : null)} />

      {hashes.length > 1 && (
        <Differences
          key={hashes.join()}
          versions={hashes.map((hash) => {
            const copy = copies.find((c) => c.hash === hash)!;
            return { id: copy.id, name: t("Version {version}", { version: version(copy) }) };
          })}
          copies={copies.length}
        />
      )}
      {wish && <ChangeDialog {...props} skill={skill} wish={wish} close={() => setWish(null)} />}
    </div>
  );
}

/** Every folder and link of the skill. A link and the folder it points to are two places. */
function Places(props: {
  skill: Skill;
  copies: SkillCopy[];
  home: string;
  text(copy: SkillCopy): string;
  want(wish: Wish): void;
}) {
  const { api, destination } = useMachine();
  const { skill, home, want } = props;
  const [failed, setFailed] = useState<string | null>(null);
  const places = new Map(skill.cells.flatMap((c) => c.entries).map((e) => [e.path, e]));
  const others = receivers(skill).length > 0;
  // A plugin, an agent and your claude.ai account have their own skills with the same name.
  const yours = (copy: SkillCopy | undefined, entry: Entry) =>
    !!copy &&
    entry.scope.kind === "user" &&
    ["unknown", "installer", "skills_cli"].includes(copy.owner.kind) &&
    !entry.path.includes("/.trash/");
  const mine = new Set([...places.values()].filter((e) => yours(props.copies.find((c) => c.id === e.copy), e)).map((e) => e.copy));
  return (
    <>
      <Heading aside={plural(places.size, "place")}>{t("Where it is")}</Heading>
      <div className="card overflow-hidden">
        <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.72fr)_17.5rem] gap-x-4 px-4 py-2 text-[12px] leading-4 text-soft @min-[880px]:grid">
          <span>{t("Folder")}</span>
          <span>{t("Came from")}</span>
          <span>{t("Loaded by")}</span>
          <span className="sr-only">{t("Change")}</span>
        </div>
        <ul>
          {[...places.values()].map((entry) => {
            const copy = props.copies.find((c) => c.id === entry.copy);
            const by = skill.cells.filter((c) => c.entries.some((e) => isLoaded(e) && e.path === entry.path));
            return (
              <li
                key={entry.path}
                className="grid grid-cols-[68px_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 border-b border-rule px-4 py-3.5 last:border-b-0 @min-[880px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.72fr)_17.5rem] @min-[880px]:gap-x-4 @min-[880px]:gap-y-0 @min-[880px]:py-3"
              >
                <PlaceLabel>{t("Folder")}</PlaceLabel>
                <div className="min-w-0 @min-[880px]:col-start-1 @min-[880px]:row-start-1">
                  <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
                    <span className="min-w-0 font-medium">
                      <Path>{short(entry.path, home)}</Path>
                    </span>
                    {copy && <Badge>{props.text(copy)}</Badge>}
                  </div>
                  {copy && copy.id !== entry.path && (
                    <span className="mt-0.5 block text-[12px] leading-4 text-soft">
                      {rich("Link to {path}", { path: <Path>{short(copy.id, home)}</Path> })}
                    </span>
                  )}
                </div>

                <PlaceLabel>{t("Came from")}</PlaceLabel>
                <div className="min-w-0 @min-[880px]:col-start-2 @min-[880px]:row-start-1">
                  {copy ? <From copy={copy} /> : <span className="text-soft">{t("Broken link")}</span>}
                </div>

                <PlaceLabel>{t("Loaded by")}</PlaceLabel>
                <div className="min-w-0 @min-[880px]:col-start-3 @min-[880px]:row-start-1">
                  {by.length ? (
                    <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      {by.map((c) => (
                        <span key={c.agent} className="inline-flex items-center gap-1.5">
                          <Logo id={c.agent} className="size-3.5 text-[13px]" />
                          {AGENT[c.agent]}
                        </span>
                      ))}
                    </span>
                  ) : (
                    <span className="text-soft">{t("No agent")}</span>
                  )}
                </div>

                <div className="col-span-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 @min-[880px]:col-span-1 @min-[880px]:col-start-4 @min-[880px]:row-start-1 @min-[880px]:justify-self-end">
                  {!destination && desktop && (
                    <button
                      type="button"
                      aria-label={t("Show {path} in Finder", { path: short(entry.path, home) })}
                      title={t("Show in Finder")}
                      onClick={() => void api.show(entry.path).then(() => setFailed(null), (e) => setFailed(plain(e)))}
                      className="grid size-7 shrink-0 place-items-center rounded-[6px] text-soft transition-colors hover:bg-hover hover:text-ink"
                    >
                      <Icon name="folder" className="size-4" />
                    </button>
                  )}
                  {copy && others && isSource(entry) && (
                    <TextButton onClick={() => want({ do: "add", from: entry })}>
                      {entry.locked ? t("Copy…") : t("Copy or move…")}
                    </TextButton>
                  )}
                  {mine.size > 1 && mine.has(entry.copy) && (
                    <TextButton onClick={() => want({ do: "sync", from: entry })}>{t("Use everywhere…")}</TextButton>
                  )}
                  {entry.locked ? (
                    <span className="max-w-[11.5rem] text-right text-[12px] leading-4 text-soft">
                      <Message>{backendText(entry.locked)}</Message>
                    </span>
                  ) : (
                    <TextButton onClick={() => want({ do: "delete", from: entry })}>{t("Delete…")}</TextButton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {failed && <p role="alert" className="mt-2 text-[12px] leading-4 text-blocked">{t("Finder could not show it: {error}.", { error: backendText(failed) })}</p>}
    </>
  );
}

function PlaceLabel({ children }: { children: ReactNode }) {
  return <span className="text-[12px] leading-5 text-soft @min-[880px]:sr-only">{children}</span>;
}

function From({ copy }: { copy: SkillCopy }) {
  const { from, how } = originOf(copy);
  return (
    <>
      <span className="block font-medium [overflow-wrap:anywhere]">
        <Path>{from}</Path>
      </span>
      <span className="mt-0.5 block text-[12px] leading-4 text-soft [overflow-wrap:anywhere]">{how}</span>
    </>
  );
}

function TextButton(props: { onClick(): void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`inline-flex h-7 shrink-0 items-center rounded-[6px] text-[13px] leading-5 font-semibold text-accent hover:underline ${props.className ?? ""}`}
    >
      {props.children}
    </button>
  );
}

const SHOWN = 3;

function Verdict(props: {
  cell: Cell;
  usage: Usage | null;
  name: string;
  home: string;
  changes: Changes;
  add: (() => void) | null;
}) {
  const { cell, usage, home, changes, name } = props;
  const state = markState(cell);
  const entries = [...cell.entries].sort((a, b) => Number(isLoaded(b)) - Number(isLoaded(a)));
  const rest = entries.slice(SHOWN);
  const on = cell.switch.state === "on";
  const switched = cell.switch.state !== "none";
  const loaded = entries.some(isLoaded);
  const why = cell.switch.state === "none" && loaded ? cell.switch.why : null;
  return (
    <section className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-3.5 @min-[680px]:grid-cols-[136px_6.5rem_52px_minmax(0,1fr)_auto] @min-[680px]:items-start @min-[680px]:gap-y-0">
      <h3 className="flex min-h-5 min-w-0 items-center gap-2 font-medium @min-[680px]:col-start-1 @min-[680px]:row-start-1">
        <AgentTile id={cell.agent} size="sm" className="-my-1" />
        <span className="truncate">{AGENT[cell.agent]}</span>
      </h3>
      <span
        className={`col-start-1 row-start-2 flex min-h-5 items-center gap-1.5 text-[12px] leading-4 @min-[680px]:col-start-2 @min-[680px]:row-start-1 @min-[680px]:text-[13px] @min-[680px]:leading-5 ${
          state === "none" ? "text-soft" : ""
        }`}
      >
        <Mark state={state} />
        {STATE[state]}
      </span>
      <span className="col-start-2 row-start-1 flex min-h-5 items-center justify-end @min-[680px]:col-start-3 @min-[680px]:row-start-1 @min-[680px]:justify-start">
        {switched ? (
          <Toggle
            on={on}
            label={t("{skill} in {agent}", { skill: name, agent: AGENT[cell.agent] })}
            disabled={changes.busy}
            onChange={(on) => changes.make({ do: "switch", skill: name, agent: cell.agent, on }, null)}
          />
        ) : entries.length === 0 && props.add ? (
          <TextButton onClick={props.add} className="-my-1">
            {t("Add…")}
          </TextButton>
        ) : null}
      </span>
      <UsesIn
        usage={usage}
        name={name}
        cell={cell}
        className="col-start-2 row-start-2 text-right @min-[680px]:col-start-5 @min-[680px]:row-start-1 @min-[680px]:whitespace-nowrap"
      />
      {(entries.length > 0 || why) && (
        <div className="col-span-2 row-start-3 min-w-0 @min-[680px]:col-span-1 @min-[680px]:col-start-4 @min-[680px]:row-start-1">
          {entries.slice(0, SHOWN).map((entry) => (
            <EntryLines key={entry.path} entry={entry} home={home} />
          ))}
          {rest.length > 0 && (
            <details className="mt-0.5">
              <summary className="inline-flex rounded-[6px] text-[12px] leading-5 text-soft hover:text-ink">
                {plural(rest.length, "more place", "more places")}
              </summary>
              <div className="mt-1">
                {rest.map((entry) => (
                  <EntryLines key={entry.path} entry={entry} home={home} />
                ))}
              </div>
            </details>
          )}
          {why && <p className="mt-1 text-[13px] leading-[18px] text-soft">{backendText(why)}</p>}
        </div>
      )}
    </section>
  );
}

function EntryLines({ entry, home }: { entry: Entry; home: string }) {
  return (
    <div className="mb-1 text-[13px] leading-5 last:mb-0">
      <p className={`[overflow-wrap:anywhere] ${isLoaded(entry) ? "" : "text-soft"}`}>
        <Path>{short(entry.path, home)}</Path>
        {entry.load.state === "off" && <span className="text-soft">{t(": {reason}", { reason: offReason(entry.load.reason, home) })}</span>}
      </p>
      {entry.findings.map((finding, i) => (
        <p
          key={i}
          className={`flex items-start gap-1.5 [overflow-wrap:anywhere] ${
            finding.effect === "blocks" ? "text-blocked" : "text-limited"
          }`}
        >
          <Mark state={finding.effect === "blocks" ? "red" : "amber"} className="mt-1 size-2.5" />
          <span className="min-w-0">
            <Message>{backendText(finding.message)}</Message>
            {finding.line !== null && <span className="text-soft">{t(" (line {line})", { line: String(finding.line) })}</span>}
          </span>
        </p>
      ))}
    </div>
  );
}

function UsesIn(props: { usage: Usage | null; name: string; cell: Cell; className?: string }) {
  const { usage, name, cell, className = "" } = props;
  if (!usage) return null;
  const label = labelOf(usage, cell.agent);
  const count = label === "unknown" ? undefined : usage.agents.find((a) => a.agent === cell.agent)?.skills[name];
  let text = "";
  if (!count) {
    text = cell.entries.length === 0 ? "" : label === "unknown" ? t("uses unknown") : t("0 uses");
  } else {
    const total = count.uses + count.typed;
    const values = { count: `${label === "inferred" ? "~" : ""}${number(total)}`, date: count.last_used ? day(count.last_used) : "" };
    text = count.last_used
      ? t(total === 1 ? "{count} use, last {date}" : "{count} uses, last {date}", values)
      : t(total === 1 ? "{count} use" : "{count} uses", values);
  }
  if (!text) return null;
  return (
    <span className={`text-[12px] leading-5 text-soft tabular-nums ${className}`} title={countNote(usage, cell.agent)}>
      {text}
    </span>
  );
}

type Version = { id: string; name: string };

function Differences({ versions, copies }: { versions: Version[]; copies: number }) {
  const { api } = useMachine();
  const [first, setFirst] = useState(versions[0]!.id);
  const [second, setSecond] = useState(versions[1]!.id);
  const [found, setFound] = useState<{ hunks: Hunk[] } | { error: string } | null>(null);
  useEffect(() => {
    let current = true;
    setFound(null);
    api.compare(first, second).then(
      (hunks) => current && setFound({ hunks }),
      (error) => current && setFound({ error: plain(error) }),
    );
    return () => {
      current = false;
    };
  }, [api, first, second]);

  const hunks = found && "hunks" in found ? found.hunks : null;
  const lines = hunks ? hunks.flatMap((hunk) => hunk.lines) : [];
  const removed = lines.filter((line) => line.side === "first").length;
  const added = lines.filter((line) => line.side === "second").length;
  const changed = removed + added;

  let delta = 0;
  const ranges = (hunks ?? []).map((hunk) => {
    const start = { old: hunk.line, next: hunk.line + delta };
    delta += hunk.lines.filter((l) => l.side === "second").length - hunk.lines.filter((l) => l.side === "first").length;
    return start;
  });

  return (
    <>
      <Heading aside={t("Across {copies}", { copies: plural(copies, "copy", "copies") })}>{t("Differences")}</Heading>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-4 py-3">
          <Choice label={t("First version")} value={first} versions={versions} onChange={setFirst} />
          <span className="text-[12px] leading-4 text-soft">{t("against")}</span>
          <Choice label={t("Second version")} value={second} versions={versions} onChange={setSecond} />
          <span className="ml-auto flex items-center gap-1.5 text-[12px] leading-4 text-soft tabular-nums" role="status">
            {found === null && (
              <>
                <Icon name="reload" className="size-3.5 spin-slow" />
                {t("Comparing…")}
              </>
            )}
            {found && "error" in found && t("Could not compare")}
            {hunks && changed === 0 && t("Same copies")}
            {hunks && changed > 0 && (
              <>
                <span className="font-medium text-ink">
                  {t(changed === 1 ? "{count} line differs" : "{count} lines differ", { count: number(changed) })}
                </span>
                <span>
                  {t("· {removed} removed, {added} added", { removed: number(removed), added: number(added) })}
                </span>
              </>
            )}
          </span>
        </div>
        {found === null && (
          <div className="space-y-2.5 px-4 py-5" aria-hidden>
            <div className="skeleton-line h-2.5 w-2/5" />
            <div className="skeleton-line h-2.5 w-3/5" />
            <div className="skeleton-line h-2.5 w-1/2" />
          </div>
        )}
        {found && "error" in found && (
          <div role="alert" className="flex items-start gap-2.5 bg-blocked/5 px-4 py-3 text-blocked">
            <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]">
              {rich("The copies could not be compared. {error}.", { error: <Message>{backendText(found.error)}</Message> })}
            </p>
          </div>
        )}
        {hunks && changed === 0 && (
          <div className="flex items-center gap-2.5 px-4 py-4 text-[13px] leading-5 text-soft">
            <Icon name="checkCircle" className="size-4 shrink-0 text-loaded" />
            {t("These copies are the same.")}
          </div>
        )}
        {hunks && changed > 0 && hunks.map((hunk, index) => <HunkView key={hunk.line} hunk={hunk} start={ranges[index]!} />)}
      </div>
    </>
  );
}

function HunkView({ hunk, start }: { hunk: Hunk; start: { old: number; next: number } }) {
  let oldNo = start.old;
  let newNo = start.next;
  const rows = hunk.lines.map((line) => ({
    ...line,
    old: line.side === "second" ? null : oldNo++,
    next: line.side === "first" ? null : newNo++,
  }));
  const oldCount = rows.filter((row) => row.old !== null).length;
  const title = oldCount > 1
    ? t("Lines {start}–{end}", { start: String(start.old), end: String(start.old + oldCount - 1) })
    : t("Line {start}", { start: String(start.old) });
  return (
    <div>
      <div className="flex items-center justify-between gap-3 bg-side px-4 py-1.5 text-[12px] leading-4 text-soft">
        <span>{title}</span>
      </div>
      <div className="cursor-text py-1 font-mono text-[12px] leading-5 select-text">
        {rows.map((row, i) => (
          <p
            key={i}
            className={`grid grid-cols-[2.25rem_2.25rem_0.875rem_minmax(0,1fr)] gap-x-2 px-4 ${
              row.side === "first" ? "bg-removed" : row.side === "second" ? "bg-added" : ""
            }`}
          >
            <span className="text-right text-[11px] leading-5 text-soft tabular-nums select-none">{row.old ?? ""}</span>
            <span className="text-right text-[11px] leading-5 text-soft tabular-nums select-none">{row.next ?? ""}</span>
            <span
              className={`text-center leading-5 font-semibold select-none ${
                row.side === "first" ? "text-blocked" : row.side === "second" ? "text-loaded" : "text-soft"
              }`}
            >
              {row.side === "first" ? "−" : row.side === "second" ? "+" : ""}
            </span>
            <span
              className={`min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] ${row.side === "both" ? "text-soft" : "text-ink"}`}
            >
              {row.text || " "}
            </span>
          </p>
        ))}
      </div>
    </div>
  );
}

function Choice(props: { label: string; value: string; versions: Version[]; onChange(id: string): void }) {
  return (
    <select
      aria-label={props.label}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      className="field-control min-w-[7rem]"
    >
      {props.versions.map((version) => (
        <option key={version.id} value={version.id}>
          {version.name}
        </option>
      ))}
    </select>
  );
}

/** How someone else gets this skill. A skill without a repository travels in an exported profile. */
function Share({ name, copies }: { name: string; copies: SkillCopy[] }) {
  const { api, destination } = useMachine();
  const way = sharing(name, copies);
  if (way.kind === "export") {
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Button icon="share" onClick={() => (location.hash = link(["profiles", "new"], { skills: name }))}>
          {t("Share in a profile…")}
        </Button>
        <span className="text-[12px] leading-4 text-soft">{t("No repository is on record, so others get it from a file you export.")}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Copy text={way.command}>{t("Copy install command")}</Copy>
      {way.page && <Copy text={way.page}>{t("Copy skills.sh link")}</Copy>}
      {!destination && way.page && (
        <Button variant="ghost" icon="globe" onClick={() => void api.openGitHub(way.repo)}>
          {t("Open on GitHub")}
        </Button>
      )}
    </span>
  );
}

/** What the safety check found in each copy. It never calls a skill safe. */
function Safety(props: { audit: Audit; retry(): void; copies: SkillCopy[]; home: string; text(copy: SkillCopy): string | null }) {
  const { audit, copies, home } = props;
  const checked = copies.filter((c) => c.owner.kind !== "agent");
  const found = audit.state === "read" ? audit.found : null;
  const flagged = found ? checked.filter((c) => (found.get(c.id) ?? []).length > 0) : [];
  return (
    <>
      <Heading aside={found && checked.length > 0 ? (flagged.length ? t("{copies} with warnings", { copies: plural(flagged.length, "copy", "copies") }) : t("{copies} read", { copies: plural(checked.length, "copy", "copies") })) : undefined}>
        {t("Safety check")}
      </Heading>
      {copies.length === 0 ? (
        <p className="text-[13px] leading-5 text-soft">{t("There is nothing to check, because this link leads to no skill folder.")}</p>
      ) : checked.length === 0 ? (
        <p className="text-[13px] leading-5 text-soft">{t("Skills that come with an agent are not checked.")}</p>
      ) : audit.state === "failed" ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-[13px] leading-5 text-blocked">
          <span className="min-w-0 flex-1">{t("The check could not run: {error}.", { error: backendText(audit.error) })}</span>
          <Button size="sm" icon="reload" onClick={props.retry}>{t("Try again")}</Button>
        </div>
      ) : !found ? (
        <p role="status" className="flex items-center gap-2 text-[12px] text-soft">
          <Icon name="reload" className="size-3.5 spin-slow" />
          {t("Looking for risky text…")}
        </p>
      ) : flagged.length === 0 ? (
        <Warnings warnings={[]} />
      ) : (
        <div className="space-y-3">
          {flagged.map((copy) => (
            <div key={copy.id}>
              <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px] leading-[18px] text-soft">
                <span className="[overflow-wrap:anywhere]"><Path>{short(copy.id, home)}</Path></span>
                {props.text(copy) && <Badge>{props.text(copy)}</Badge>}
              </p>
              <Warnings warnings={found.get(copy.id) ?? []} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
