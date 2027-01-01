import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { AddServerDialog } from "../add-server";
import { desktop, peer, useMachine } from "../api";
import type { Data } from "../app";
import { ChangeDialog, receivers } from "../change";
import type { Candidate } from "../discover";
import { type Kept, concerns, keptKey } from "../kept";
import { type Check, checkAge, comparisonResult, comparisonWords, recordComparison, stale } from "../machine-checks";
import type { SelectMachine } from "../machine";
import { address, type syncPeers } from "../machines";
import { preference } from "../library";
import { candidateOf } from "../mcp-list";
import { link, replace, useRoute } from "../route";
import type { Has, Row } from "../sync";
import type { AgentId, Skill } from "../types";
import { AgentTile, BrandTile, IconTile, SkillTile } from "../tile";
import { Badge, Button, EmptyState, Heading, Icon, Mark, type MarkState, Segmented, Title } from "../ui";
import { AGENT, day, list, number, plural } from "../words";
import { GitHubSync } from "./github-sync";
import { type SyncTab, SyncWays, useSyncOverview } from "./sync-ways";

export function SyncScreen({ data, choose, select }: { data: Data; choose(): void; select: SelectMachine }) {
  const { destination } = useMachine();
  const route = useRoute();
  const wanted = route.path[1];
  const tab: SyncTab = wanted === "github" || wanted === "machines" ? wanted : "agents";
  const overview = useSyncOverview(data);
  const here = destination ? address(destination) : "this Mac";
  return (
    <div className="@container mx-auto max-w-[920px]">
      <Title about="Review differences before copying settings between agents or machines.">Sync</Title>
      <SyncWays active={tab} overview={overview} />
      <div className="mt-6 pb-4">
        {tab === "agents" && <BetweenAgents data={data} overview={overview} here={here} />}
        {tab === "github" && <GitHubSync {...data} />}
        {tab === "machines" && <OverSsh key={here} stamp={overview.stamp} rows={overview.peers} checks={overview.checks} available={data.comparison} here={here} choose={choose} select={select} busy={data.changes.busy || data.asks.busy} />}
      </div>
      <Carries now={tab} />
    </div>
  );
}

const FIRST = 40;
type View = "skills" | "servers" | "instructions";
const detailsLink = "inline-flex items-center gap-1 text-[13px] font-medium text-accent hover:underline";

type Notice = { text: string; undo?: () => void; failed?: boolean };

function BetweenAgents({ data, overview, here }: {
  data: Data; overview: ReturnType<typeof useSyncOverview>; here: string;
}) {
  const { destination } = useMachine();
  const { comparison, keeping, repair } = overview;
  const { skills, servers, skillChanges, serverChanges, skillKept, serverKept } = comparison;
  const { query } = useRoute();
  const [initial] = useState<View>(!skillChanges.length && serverChanges.length ? "servers" : "skills");
  const wanted = query.get("view");
  const view = wanted === "servers" || wanted === "skills" || wanted === "instructions" ? wanted : initial;
  const all = query.get("show") === "all";
  const only = data.scan.agents.find(({ id }) => id === query.get("agent"))?.id ?? null;
  const filter = (view: View, show: boolean, agent: string | null) => {
    tell(null);
    replace(link(["sync"], { view, show: show ? "all" : "", agent }));
  };
  const [giving, give] = useState<{ skill: Skill; agent?: AgentId | undefined } | null>(null);
  const [adding, add] = useState<{ candidate: Candidate; to: AgentId[] } | null>(null);
  const [notice, tell] = useState<Notice | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const follow = useFocusAfter(area);
  const { busy } = data.changes;
  if (data.scan.agents.length < 2) {
    const agent = data.scan.agents[0];
    return (
      <EmptyState art="sync" title={agent ? `${agent.name} is the only agent here` : "No agent found"}
        actions={<Button onClick={() => void data.refresh()} icon="reload">Look again</Button>}>
        {agent ? "Install another coding agent" : "Install at least two coding agents"} on {here} to compare skills and MCP servers. To copy a setup from another computer, choose the Machines tab.
      </EmptyState>
    );
  }
  const serverHref = (name: string) => link(["mcp"], { q: name });
  const skillHref = (name: string) => link(["skills", name]);
  const focused = <T,>(rows: Row<T>[]) => (only ? rows.filter((row) => concerns(row, only)) : rows);
  // An agent that the Library leaves out still sees what it was left out of.
  const settled = <T,>(rows: Row<T>[]) => (only ? rows.filter((row) => concerns(row, only) || row.excluded?.includes(only)) : rows);
  const open = { skills: focused(skillChanges), servers: focused(serverChanges) };
  const failed = { text: "Could not save your choice on this Mac. Nothing changed.", failed: true };
  const keep = (kind: Kept["kind"], row: Row<unknown>) => {
    if (!row.seen) return;
    const key = keptKey({ kind, name: row.name });
    const before = keeping.find(key);
    const at = follow("keep");
    const undo = () => {
      follow("undo", at);
      tell(keeping.set(key, before) ? { text: `${row.name} is back in the list.` } : failed);
    };
    tell(keeping.set(key, { kind, name: row.name, seen: row.seen, at: Math.floor(Date.now() / 1000) })
      ? { text: `${row.name} stays as it is. No file was changed.`, undo }
      : failed);
  };
  const review = (kind: Kept["kind"], row: Row<unknown>) => {
    follow("review");
    tell(keeping.set(keptKey({ kind, name: row.name }), null) ? { text: `${row.name} is back in the list.` } : failed);
  };
  const shared = { only, notice, all };
  return (
    <div ref={area}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented<View> label="Compare configurations" value={view} onChange={(value) => filter(value, all, only)}
          options={{ skills: `Skills (${number(open.skills.length)})`, servers: `MCP servers (${number(open.servers.length)})`, instructions: "Instructions" }} />
        {view !== "instructions" && (
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
            <select aria-label="Show what one agent lacks or has differently" className="field-control w-auto" value={only ?? ""}
              onChange={(e) => filter(view, all, e.target.value || null)}>
              <option value="">All agents</option>
              {data.scan.agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
            <label className="flex h-8 cursor-pointer items-center gap-2 text-[12px] text-soft">
              <input className="accent-action" type="checkbox" checked={all} onChange={(e) => filter(view, e.target.checked, only)} />
              Include matching items
            </label>
          </div>
        )}
      </div>
      {!!data.scan.problems.length && view !== "instructions" && (
        <p className="mb-3 text-limited">Some settings could not be read. Check missing entries before copying. You can keep differences after a complete scan.</p>
      )}
      {view === "skills" && (
        <Grid title="Skills" {...shared} rows={open.skills} even={skills.filter((row) => row.standing === "even")} kept={settled(skillKept)}
          total={skills.length} tile={SkillTile} href={skillHref} keep={(row) => keep("skill", row)} review={(row) => review("skill", row)}
          about="Compare personal skills. Copy what an agent lacks, or keep a difference that is there on purpose."
          act={(row) => {
            if (row.differs) return <a href={repair ? link(["repair", repair]) : skillHref(row.name)} className={detailsLink}>Review versions<Icon name="next" /></a>;
            const open = receivers(row.of).filter((agent) => row.missing.includes(agent));
            if (open.length) {
              return <Button size="sm" icon="copy" disabled={busy}
                onClick={() => give({ skill: row.of, agent: only && open.includes(only) ? only : open[0] })}>Review copy…</Button>;
            }
            return <a href={skillHref(row.name)} className={detailsLink}>View skill<Icon name="next" /></a>;
          }} />
      )}
      {view === "servers" && (
        <Grid title="MCP servers" {...shared} rows={open.servers} even={servers.filter((row) => row.standing === "even")} kept={settled(serverKept)}
          total={servers.length} tile={BrandTile} href={serverHref} keep={(row) => keep("server", row)} review={(row) => review("server", row)}
          about="Connect the agents that lack a server, or keep a difference that is there on purpose. Keys stay local."
          detail={(row) => {
            if (row.differs) return row.of.target || "Compare these registrations in MCP servers.";
            if (!row.missing.length) return null;
            if (destination) return "Open the app on that machine to add this server.";
            if (row.of.needs.length) return "Enter credentials separately in each agent.";
            if (!candidateOf(row.of)) return "This setup must be added manually.";
            return null;
          }}
          act={(row) => {
            const candidate = !destination && row.missing.length && !row.differs ? candidateOf(row.of) : null;
            if (candidate) return <Button size="sm" icon="plus" disabled={busy}
              onClick={() => add({ candidate, to: only && row.missing.includes(only) ? [only] : row.missing })}>Review setup…</Button>;
            return <a href={serverHref(row.name)} className={detailsLink}>View server<Icon name="next" /></a>;
          }} />
      )}
      {view === "instructions" && <SharedInstructions data={data} />}
      {giving && <ChangeDialog {...data} skill={giving.skill} wish={giving.agent ? { do: "add", agent: giving.agent } : { do: "add" }} close={() => give(null)} />}
      {adding && <AddServerDialog data={data} choice={{ candidate: adding.candidate, about: null }} start={adding.to} remote={false} close={() => add(null)} />}
    </div>
  );
}

/** A row leaves the list when you decide about it. From the keyboard, the focus goes to the next one. */
function useFocusAfter(area: RefObject<HTMLElement | null>) {
  const pending = useRef<{ kind: string; at: number } | null>(null);
  const buttons = (kind: string) => [...(area.current?.querySelectorAll<HTMLElement>(`[data-decide="${kind}"] button`) ?? [])];
  useEffect(() => {
    const wanted = pending.current;
    if (!wanted) return;
    pending.current = null;
    const left = buttons(wanted.kind);
    (left[Math.min(wanted.at, left.length - 1)] ?? area.current?.querySelector<HTMLElement>("[data-decide=undo] button") ?? buttons("keep")[0])?.focus();
  });
  /** Returns the place of the button. An undo goes back to the one it had. */
  return (kind: "keep" | "review" | "undo", back = 0) => {
    const at = buttons(kind).findIndex((button) => button === document.activeElement);
    if (at >= 0) pending.current = kind === "undo" ? { kind: "keep", at: Math.max(back, 0) } : { kind, at };
    return at;
  };
}

function SharedInstructions({ data }: { data: Data }) {
  const { destination } = useMachine();
  const host = destination ? address(destination) : "This Mac";
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <p className="min-w-48 flex-1 text-soft">Agents can read different instruction files. Save shared rules in the Library, pick agents, then preview each update.</p>
        <Button icon="folder" onClick={() => (location.hash = link(["library"]))}>Open Library</Button>
      </div>
      <ul className="card">
        {data.scan.agents.map(({ id, name }) => {
          const info = data.instructions?.agents.find((a) => a.agent === id);
          return (
            <li key={id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <AgentTile id={id} size="sm" />
              <span className="flex-1 font-medium">{name}</span>
              {preference(host, { item: { kind: "instructions" }, agent: id })?.mode === "excluded" && <Badge>Excluded in Library</Badge>}
              <span className="text-soft tabular-nums">{info ? `${plural(info.files.length, "file")} · ${plural(info.tokens, "token")}` : "Unknown"}</span>
            </li>
          );
        })}
      </ul>
      <a className={detailsLink + " mt-3"} href={link(["instructions"])}>Inspect instruction files<Icon name="next" /></a>
    </section>
  );
}

const STATES: [Has, string, MarkState][] = [
  ["on", "On", "green"], ["off", "Off", "gray"], ["missing", "Missing", "none"],
  ["unknown", "Unknown", "amber"], ["apart", "Excluded", "none"],
];

type Rows<T> = {
  tile: typeof SkillTile; title: string;
  href(name: string): string; detail?(row: Row<T>): string | null;
};

/** One skill or server, and where each agent stands with it. */
function ItemRow<T>({ row, title, tile: Tile, href, detail, children }: Rows<T> & { row: Row<T>; children: ReactNode }) {
  const note = detail?.(row);
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 @min-[660px]:grid-cols-[minmax(0,0.9fr)_minmax(0,1.5fr)_8.5rem]">
      <div className="flex min-w-0 items-center gap-3">
        <Tile name={row.name} />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <a className="font-semibold hover:underline" href={href(row.name)}>{row.name}</a>
          {row.standing === "changed" && <div><Badge tone="limited">Changed since you kept it</Badge></div>}
          {row.differs && <div><Badge tone={row.standing === "kept" ? "neutral" : "limited"}>{title === "Skills" ? "Versions differ" : "Same name, different setup"}</Badge></div>}
          {row.changes.length > 0 && <p className="text-[12px] leading-4 text-soft">{row.changes.join(". ")}.</p>}
          {note && <p className="text-[12px] leading-4 text-soft">{note}</p>}
        </div>
      </div>
      <dl className="col-span-2 row-start-2 grid gap-y-1 text-[12px] leading-4 @min-[660px]:col-span-1 @min-[660px]:row-start-auto">
        {STATES.map(([state, label, mark]) => {
          const names = row.states.flatMap(([id, has]) => has === state ? [AGENT[id]] : []);
          return names.length ? (
            <div key={state} className="flex gap-2">
              <dt className="flex w-[76px] shrink-0 items-start gap-1.5 text-soft"><Mark state={mark} className="mt-0.5 size-3" />{label}</dt>
              <dd className="min-w-0 flex-1">{list(names)}</dd>
            </div>
          ) : null;
        })}
        {!!row.excluded?.length && <div className="text-soft"><dt className="sr-only">Library</dt><dd>Library leaves out {list(row.excluded.map((id) => AGENT[id]))}</dd></div>}
      </dl>
      <div className="flex flex-col items-end gap-1.5 justify-self-end">{children}</div>
    </li>
  );
}

function Grid<T>({ about, rows, even, kept, total, all, only, notice, act, keep, review, ...look }: Rows<T> & {
  about: string; rows: Row<T>[]; even: Row<T>[]; kept: Row<T>[]; total: number; all: boolean; only: AgentId | null;
  notice: Notice | null; act(row: Row<T>): ReactNode; keep(row: Row<T>): void; review(row: Row<T>): void;
}) {
  const [whole, setWhole] = useState(false);
  const { title } = look;
  const one = title === "Skills" ? "skill" : "server";
  const listed = all ? [...rows, ...even] : rows;
  const shown = whole ? listed : listed.slice(0, FIRST);
  return (
    <section aria-label={title}>
      <div className="mb-3 flex min-h-10 items-start gap-3 text-[13px] leading-5">
        <p role="status" className={notice ? `min-w-0 flex-1 [overflow-wrap:anywhere] ${notice.failed ? "text-blocked" : ""}` : "sr-only"}>{notice?.text}</p>
        {notice?.undo && <span data-decide="undo" className="-mt-1"><Button size="sm" onClick={notice.undo}>Undo</Button></span>}
        {!notice && <p className="max-w-[78ch] text-soft">{about}</p>}
      </div>
      {!listed.length ? (
        <p className="panel flex items-center gap-2 px-4 py-3 text-soft">
          {!total ? `No ${title === "Skills" ? "personal skills" : "MCP servers"} found on this machine.` : (
            <><Icon name="checkCircle" className="size-4 text-loaded" />
              {only ? `Nothing to review for ${AGENT[only]}.` : kept.length ? "Nothing left to review." : `No differences found in ${plural(total, one)}.`}</>
          )}
        </p>
      ) : (
        <ul className="card overflow-hidden">
          {shown.map((row, i) => (
            <ItemRow key={`${row.name} ${i}`} row={row} {...look}>
              {act(row)}
              {row.seen && row.standing !== "even" && (
                <span data-decide="keep">
                  <Button size="sm" variant="ghost" onClick={() => keep(row)} title="Stop asking about this difference until it changes">
                    Keep as is<span className="sr-only">: {row.name}</span>
                  </Button>
                </span>
              )}
            </ItemRow>
          ))}
          {listed.length > FIRST && (
            <li><button type="button" onClick={() => setWhole(!whole)} className="w-full bg-side px-4 py-2 text-left text-[12px] font-medium text-accent hover:underline">
              {whole ? "Show fewer" : `Show all ${number(listed.length)}`}
            </button></li>
          )}
        </ul>
      )}
      {kept.length > 0 && (
        <details className="group/kept card mt-3 overflow-hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 px-4 py-2 text-[13px] leading-5 font-medium transition-colors hover:bg-hover focus-visible:[outline-offset:-2px] [&::-webkit-details-marker]:hidden">
            <Icon name="next" className="size-3.5 shrink-0 text-soft motion-safe:transition-transform motion-safe:duration-150 group-open/kept:rotate-90" />
            <span className="min-w-0 flex-1">Kept as is</span>
            <span className="text-[12px] font-normal text-soft tabular-nums">{plural(kept.length, one)}</span>
          </summary>
          <p className="border-t border-rule px-4 py-2.5 text-[12px] leading-4 text-soft">
            Not counted as items to review{one === "skill" && ", and repairs leave them as they are"}. One comes back when an agent is added, or when {one === "skill" ? "a switch or a file in a differing copy" : "a switch or what the server connects to"} changes.
          </p>
          <ul>
            {kept.map((row, i) => (
              <ItemRow key={`${row.name} ${i}`} row={row} {...look}
                detail={() => (row.at ? `Kept on ${day(row.at)}.` : "Excluded in the Library.")}>
                {row.standing === "excluded" ? (
                  <a href={link(["library"])} className={detailsLink}>Open Library<Icon name="next" /></a>
                ) : (
                  <span data-decide="review">
                    <Button size="sm" onClick={() => review(row)}>Review again<span className="sr-only">: {row.name}</span></Button>
                  </span>
                )}
              </ItemRow>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function OverSsh({ rows, checks, stamp, available, here, choose, select, busy }: {
  rows: ReturnType<typeof syncPeers>; stamp: string; checks: (Check | undefined)[]; available: boolean;
  here: string; choose(): void; select: SelectMachine; busy: boolean;
}) {
  const { destination, api, session } = useMachine();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState<number | null>(null);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), [session]);
  const mine = destination ? address(destination) : "This Mac";
  const names = rows.map(machine => machine ? address(machine) : "This Mac");
  const everyone = [mine, ...names];
  const [direction, direct] = useState({ from: names[0] ?? "", to: mine });
  const into = everyone.includes(direction.to) ? direction.to : mine;
  const reference = everyone.includes(direction.from) && direction.from !== into ? direction.from : everyone.find(name => name !== into) ?? "";
  const leaves = into !== mine;
  const disabled = busy || pending || checking !== null || !available;
  const checkAll = async () => {
    const run = new AbortController();
    task.current = run;
    setError("");
    setChecking(0);
    try {
      const local = await api.inventory();
      for (const [i, to] of rows.entries()) {
        if (run.signal.aborted) break;
        const name = to ? address(to) : "This Mac";
        setChecking(i);
        try {
          const other = await peer(session, to).inventory();
          if (!run.signal.aborted) recordComparison(mine, name, comparisonResult(local, other), stamp);
        } catch {
          if (!run.signal.aborted) recordComparison(mine, name, null);
        }
      }
    } catch (error) {
      if (!run.signal.aborted) {
        for (const name of names) recordComparison(mine, name, null);
        setError(String(error));
      }
    } finally {
      if (!run.signal.aborted) setChecking(null);
      if (task.current === run) task.current = null;
    }
  };
  if (!desktop) {
    return <EmptyState art="machine" title="This needs the Mac app">nikothine reads another machine over SSH, which the browser preview cannot do.</EmptyState>;
  }
  if (!rows.length) {
    return (
      <EmptyState art="machine" title="No other machine yet" actions={<Button main onClick={choose}>Connect over SSH</Button>}>
        Connect to a machine that accepts your SSH key. Then choose which machine to copy from. The other one receives the skills, instructions and public MCP servers it is missing.
      </EmptyState>
    );
  }
  const send = async (to: (typeof rows)[number], setupFrom?: string) => {
    setPending(true);
    setError("");
    try {
      await select(to, setupFrom ?? mine);
      // Switching machines opens a plain comparison. Setup needs its guided view.
      if (setupFrom) replace(link(["compare"], { from: setupFrom, setup: "1" }));
    } catch (e) {
      setError(String(e));
      setPending(false);
    }
  };
  return (
    <>
      <section className="card mb-5 p-4" aria-label="Set up a machine">
        <h2 className="font-semibold">Set up a machine from another</h2>
        <p className="mt-1 text-[13px] text-soft">Choose the direction. Review what the receiving machine lacks, preview each copy, then check its sign-ins.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-40 flex-1">
            <span className="mb-1 block text-[12px] text-soft">Copy from</span>
            <select className="field-control w-full" disabled={disabled} value={reference}
              onChange={e => direct({ from: e.target.value, to: e.target.value === into ? reference : into })}>
              {everyone.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <span aria-hidden className="pb-1.5 text-soft">→</span>
          <label className="min-w-40 flex-1">
            <span className="mb-1 block text-[12px] text-soft">Set up (copy into)</span>
            <select className="field-control w-full" disabled={disabled} value={into}
              onChange={e => direct({ to: e.target.value, from: e.target.value === reference ? into : reference })}>
              {everyone.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <Button main icon={leaves ? "upload" : "download"} disabled={disabled} onClick={() => {
            if (leaves) void send(rows[names.indexOf(into)] ?? null, reference);
            else location.hash = link(["compare"], { from: reference, setup: "1" });
          }}>Review missing items…</Button>
        </div>
        <p role="status" className="mt-2 text-[12px] leading-[18px] text-soft [overflow-wrap:anywhere]">
          Copies go from {reference} to {into}. Nothing changes on {reference}.{leaves && ` This window switches to ${into} for the review.`}
        </p>
      </section>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <p className="min-w-48 flex-1 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">
          {available ? `Compare skills, instructions and server switches with ${here}. Checking reads inventories over SSH. No files are copied.`
            : "Update nikothine on this machine to check all machines together."}
        </p>
        <Button icon="search" disabled={disabled} onClick={() => { location.hash = link(["compare"], { map: "inventory" }); }}>Search all machines</Button>
        {checking === null ? (
          <Button className="min-w-32" icon="reload" disabled={busy || pending || !available} onClick={() => void checkAll()}>
            {rows.length === 1 ? "Check machine" : `Check all ${rows.length}`}
          </Button>
        ) : (
          <Button className="min-w-32" onClick={() => { task.current?.abort(); setChecking(null); }}>Stop checking</Button>
        )}
      </div>
      <ul className="card" aria-label="Machine comparisons">
        {rows.map((machine, index) => {
          const name = machine ? address(machine) : "This Mac";
          const check = checks[index];
          return (
            <li key={name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
              <IconTile icon={machine ? "server" : "laptop"} tone={machine ? "quiet" : "solid"} />
              <div className="min-w-40 flex-1 [overflow-wrap:anywhere]">
                <p className="font-medium">{name}</p>
                <p className={`truncate text-[12px] leading-[18px] tabular-nums ${check && (stale(check) || ["failed", "incomplete"].includes(check.status)) ? "text-limited" : "text-soft"}`}
                  role="status" title={check ? `${comparisonWords(check)} · ${check.at.toLocaleString()}` : undefined}>
                  {checking === index ? "Checking…" : check
                    ? `${stale(check) ? check.changed ? "Stale · Setup changed" : "Stale" : comparisonWords(check)} · ${checkAge(check.at)}` : "Not checked"}
                </p>
              </div>
              <Button size="sm" icon="download" disabled={busy || pending || checking !== null} title={`${name} → ${here}`} onClick={() => (location.hash = link(["compare"], { from: name }))}>Copy here…</Button>
              <Button size="sm" icon="upload" disabled={busy || pending || checking !== null} title={`${here} → ${name}. The window switches to ${name}.`} onClick={() => void send(machine)}>Send there…</Button>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-[12px] text-blocked [overflow-wrap:anywhere]">{error}</p>}
      <p className="mt-2 text-[13px] leading-[18px] text-soft">“Copy here” brings files to {here}. “Send there” switches to the other machine. Both open a comparison first. Saved summaries go stale after 24 hours or when the scanned setup changes.</p>
    </>
  );
}

const CARRIES: [what: string, agents: string, github: string, machines: string][] = [
  ["Your skills", "A link or a copy", "Both ways, if you turn it on", "One way, you choose each one"],
  ["MCP servers", "Address or command, never keys", "Names and switch states. Sign-ins stay local", "Public servers without a key, and on or off"],
  ["Instructions", "From the Library", "Both ways, if you turn it on", "One way, you choose each one"],
  ["Profiles and ignored problems", "Not needed, they cover all agents", "Both ways, always", "Not copied"],
  ["Keys and sign-ins", "Never", "Never", "Never"],
];

/** The question behind most surprises: does this also take my servers along? */
function Carries({ now }: { now: SyncTab }) {
  const on = (tab: SyncTab) => (tab === now ? "bg-added/60 text-ink" : "text-soft");
  return (
    <section className="pb-4">
      <Heading>What sync includes</Heading>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[12px] leading-4">
          <thead>
            <tr>
              <th scope="col" className="w-[22%] px-4 py-2"><span className="sr-only">What</span></th>
              <th scope="col" className={`px-3 py-2 font-medium ${on("agents")}`}>Between agents</th>
              <th scope="col" className={`px-3 py-2 font-medium ${on("github")}`}>GitHub sync</th>
              <th scope="col" className={`px-3 py-2 font-medium ${on("machines")}`}>Machines</th>
            </tr>
          </thead>
          <tbody>
            {CARRIES.map(([what, agents, github, machines]) => (
              <tr key={what} className="border-t border-rule align-top">
                <th scope="row" className="px-4 py-2.5 font-medium">{what}</th>
                <td className={`px-3 py-2.5 ${on("agents")}`}>{agents}</td>
                <td className={`px-3 py-2.5 ${on("github")}`}>{github}</td>
                <td className={`px-3 py-2.5 ${on("machines")}`}>{machines}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
