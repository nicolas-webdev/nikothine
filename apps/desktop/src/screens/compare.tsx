import { errorMessage } from "../engine-messages";
import { useEffect, useMemo, useRef, useState } from "react";
import { desktop, peer, useMachine } from "../api";
import type { Data } from "../app";
import { checkedFiles, comparedSwitches, compareMachines, type Match, type Row } from "../comparison";
import { Dialog } from "../dialog";
import { Change } from "../edits";
import { PreviewBox, useLook } from "../preview";
import { fleetIndex } from "../fleet-inventory";
import { comparisonResult, recordComparison, scanStamp } from "../machine-checks";
import type { SelectMachine } from "../machine";
import { address, syncPeers } from "../machines";
import { BrandTile } from "../tile";
import { ServerReview, type SwitchReview } from "../server-review";
import { matchingSwitches, serverSlots } from "../server-sets";
import { link, replace, useRoute } from "../route";
import type { Destination, FileSelection, Inventory, Preview, Receipt } from "../types";
import { Logo } from "../parts";
import { Badge, Button, EmptyState, Icon, Mark, Message, type MarkState, Title } from "../ui";
import { AGENT, plural, time } from "../words";
import { backendText, rich, t } from "../i18n";

// `label` identifies a machine, also in links and saved checks. `named` is how the screen reads it.
const label = (machine: Destination | null) => machine ? address(machine) : "This Mac";
const named = (name: string) => name === "This Mac" ? t("This Mac") : name;
const groups = { skill: t("Skills"), instruction: t("Instructions"), mcp: t("MCP servers") };
type Pair = { source: Inventory; target: Inventory };
type Plan = { preview: Preview; apply(): Promise<Receipt> };

const MAP_LEGEND: [MarkState, string][] = [
  ["green", t("Loaded")], ["amber", t("Limited")], ["red", t("Blocked")], ["gray", t("Off")], ["none", t("Missing")],
];

const alert =
  "flex items-start gap-2 rounded-[10px] border border-blocked/25 bg-removed px-3 py-2.5 text-[12px] leading-4 text-blocked";

function Alert({ children }: { children: string }) {
  return (
    <div role="alert" className={alert}>
      <Icon name="warning" className="mt-px size-4 shrink-0" />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

type CompareProps = {
  data: Data; choose(): void; select: SelectMachine; from: string | null;
};

export function CompareMachines(props: CompareProps) {
  const { query } = useRoute();
  // The sidebar and transfer links share a screen. Drop the old selections
  // and any open previews when a link requests a different comparison.
  return <Comparison key={query.toString()} {...props} query={query} />;
}

function Comparison({ data, choose, select, from, query }: CompareProps & { query: URLSearchParams }) {
  const { session, destination, api } = useMachine();
  const target = label(destination);
  const peers = useMemo(() => syncPeers(destination), [destination]);
  const requested = from && peers.some(p => label(p) === from) ? from : null;
  const [source, setSource] = useState(() => requested ?? label(peers[0] ?? null));
  const machine = peers.find(p => label(p) === source);
  const other = useMemo(() => peer(session, machine ?? null), [session, machine]);
  const [revision, setRevision] = useState(requested ? 1 : 0);
  const [pair, setPair] = useState<Pair | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState<SwitchReview | null>(null);
  const [consolidate, setConsolidate] = useState(false);
  const setup = query.get("setup") === "1";
  const [missingOnly, setMissing] = useState(setup);
  const [map, setMap] = useState(["all", "inventory"].includes(query.get("map") ?? ""));
  const [match, setMatch] = useState<Match | null>(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("all");
  const [includeSame, setIncludeSame] = useState(() => localStorage.getItem("compare-same") === "yes");
  const [at, setAt] = useState<Date | null>(null);
  const busy = pending || data.changes.busy;
  useEffect(() => {
    if (!desktop || !revision || machine === undefined || !data.comparison) return;
    let current = true;
    setError("");
    setPending(true);
    setPair(null);
    setMatch(null);
    setConsolidate(false);
    setReview(null);
    Promise.all([other.inventory(), api.inventory()]).then(
      ([left, right]) => {
        if (!current) return;
        const result = comparisonResult(left, right);
        recordComparison(target, source, result, scanStamp(data));
        setPair({ source: left, target: right });
        setAt(result.at);
      },
      e => {
        if (!current) return;
        recordComparison(source, target, null);
        setError(errorMessage(e));
      },
    ).finally(() => { if (current) setPending(false); });
    return () => { current = false; };
  }, [api, machine, other, source, target, revision, data.scan, data.comparison]);

  const rows = useMemo(() => pair ? compareMachines(pair.source, pair.target) : [], [pair]);
  const incomplete = pair?.source.incomplete || pair?.target.incomplete;
  const missing = missingOnly && !incomplete;
  const absent = rows.filter(r => r.state === "Source only");
  const differing = missing ? absent : rows.filter(r => includeSame || r.state !== "Same");
  const shown = differing.filter(r => (kind === "all" || r.kind === kind)
    && r.name.toLowerCase().includes(search.trim().toLowerCase()));
  const additions = shown.flatMap(r => r.state === "Source only" && r.match?.kind === "file" && r.match.source.digest
    ? [{ file: r.match.source.file, digest: r.match.source.digest }] : []);
  // A batch copy needs a reader on the source and a writer on the destination.
  // Switches only need inventory on the source, which older helpers already support.
  const groupedCopy = additions.length > 0 && data.batchChanges && !!pair?.source.batch_changes;
  const switches = data.batchChanges ? matchingSwitches(serverSlots(data.scan), comparedSwitches(shown)) : [];
  const reviewSwitches = () => setReview({
    scan: data.scan, actions: switches,
    peer: {
      from: named(source), to: named(target),
      async verify(chosen) {
        const [left, right] = await Promise.all([other.inventory(), api.inventory()]);
        const current = comparedSwitches(compareMachines(left, right));
        if (left.incomplete || right.incomplete || chosen.some(action => !current.some(row =>
          row.agent === action.agent && row.name === action.name && row.identity === action.expected && row.on === action.enabled)))
          throw new Error(t("A server changed on one of the machines. Compare again."));
      },
    },
  });
  const sameCount = rows.filter(r => r.state === "Same").length;
  const ready = desktop && !!data.comparison && machine !== undefined;
  const swap = async () => {
    if (machine === undefined) return;
    setPending(true);
    try {
      await select(machine, target);
      if (setup) replace(link(["compare"], { from: target, setup: "1" }));
    }
    catch (e) { setError(errorMessage(e)); setPending(false); }
  };
  const clearFilters = (onlyMissing = false) => { setKind("all"); setSearch(""); setIncludeSame(false); setMissing(onlyMissing); };
  return (
    <div className="mx-auto max-w-[920px]">
      <Title
        about={setup ? t("Copy missing items from {source} into {target}. Nothing changes on {source}.", { source: named(source), target: named(target) }) : t("Compare two machines or search inventories across all saved machines over SSH.")}
        aside={ready ? (
          <Button disabled={busy} icon={map ? "close" : "server"} onClick={() => setMap(!map)}>
            {map ? t("Close search") : t("Search all machines")}
          </Button>
        ) : undefined}
      >
        {setup ? t("Set up {machine}", { machine: named(target) }) : t("Compare machines")}
      </Title>
      {!desktop ? (
        <EmptyState className="mx-auto" art="machine" title={t("Compare machines in the Mac app")}
          actions={<Button onClick={() => { location.hash = link(["machines"]); }}>{t("Manage machines")}</Button>}>
          {t("Comparing reads another machine over SSH, which only the Mac app can do. You need a second machine that accepts your SSH key and has nikothine on it. No password is stored.")}
        </EmptyState>
      ) : !data.comparison ? (
        <EmptyState
          className="mx-auto"
          art="sync"
          title={t("This machine needs a newer nikothine")}
          actions={<Button main icon="download" onClick={() => { location.hash = link(["machines"]); }}>{t("Update in Manage machines")}</Button>}
        >
          {t("The nikothine on {machine} is too old to be compared. Update it in Manage machines, then switch to it again.", { machine: named(target) })}
        </EmptyState>
      ) : machine === undefined ? (
        <EmptyState
          className="mx-auto"
          art="machine"
          title={t("Connect a second machine")}
          actions={
            <>
              <Button main onClick={choose}>{t("Connect over SSH")}</Button>
              <Button onClick={() => { location.hash = link(["machines"]); }}>{t("Manage machines")}</Button>
            </>
          }
        >
          {t("Compare needs another machine that accepts your SSH key and has nikothine on it. Connect to it once, then come back here to compare it with this Mac. No password is stored.")}
        </EmptyState>
      ) : (
        <>
          {map && <Fleet skillsOnly={query.get("map") === "all"} peers={peers} target={target} />}

          <section className="card mb-3 p-3.5 sm:p-4" aria-label={t("Choose machines to compare")}>
            <div className="flex flex-wrap items-end gap-2.5 sm:gap-3">
              <label className="min-w-[160px] flex-1 basis-44">
                <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("Copy from")}</span>
                <select
                  className="field-control w-full"
                  value={source}
                  disabled={busy}
                  onChange={e => { setSource(e.target.value); setRevision(0); setPair(null); setError(""); }}
                >
                  {peers.map(p => <option key={label(p)} value={label(p)}>{named(label(p))}</option>)}
                </select>
              </label>
              <Button icon="sort" disabled={busy || data.asks.busy} onClick={swap} title={t("Swap source and destination")}>
                {t("Swap")}
              </Button>
              <div className="min-w-[160px] flex-1 basis-44">
                <p className="mb-1.5 text-[13px] leading-[18px] font-medium text-soft">{t("Copy into")}</p>
                <p className="flex min-h-8 items-center gap-2 rounded-control border border-edge bg-field px-2.5 py-1 text-[13px] [overflow-wrap:anywhere]">
                  <Icon name={destination ? "server" : "laptop"} className="size-3.5 shrink-0 text-soft" />
                  <span className="min-w-0">{named(target)}</span>
                </p>
              </div>
              <Button main className="ml-auto" disabled={busy} onClick={() => setRevision(n => n + 1)}>
                {pending ? t("Reading…") : pair ? t("Compare again") : t("Compare")}
              </Button>
            </div>
          </section>

          {error && <div className="mb-3"><Alert>{backendText(error)}</Alert></div>}
          {!pair && !pending && (
            <p className="max-w-[72ch] text-[13px] leading-[18px] text-soft">
              {t("Choose the machine to copy from, then press Compare. Compare reads only names, fingerprints and which agents load each item; nothing changes. Files are read only when you preview a copy. Keys and MCP commands stay on their machine.")}
            </p>
          )}

          {pair && (
            <>
              {setup && !incomplete && (
                <SetupReview scan={data.scan} rows={rows} absent={absent} source={source} target={target} missing={missing}
                  toggle={() => clearFilters(!missing)} />
              )}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <select
                  aria-label={t("Item type")}
                  className="field-control w-auto shrink-0"
                  value={kind}
                  onChange={e => setKind(e.target.value)}
                >
                  <option value="all">{missing ? t("Missing items") : t("All items")} ({differing.length})</option>
                  {Object.entries(groups).map(([k, v]) => (
                    <option key={k} value={k}>{v} ({differing.filter(r => r.kind === k).length})</option>
                  ))}
                </select>
                <div className="relative min-w-[150px] flex-1 basis-44">
                  <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-soft" />
                  <input
                    className="field-control w-full pl-8"
                    type="search"
                    aria-label={t("Filter comparison")}
                    placeholder={t("Filter by name…")}
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                  />
                </div>
                {!missing && <label className="flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-control px-2 text-[13px] transition-colors hover:bg-hover">
                  <input type="checkbox" className="accent-action" checked={includeSame} onChange={e => {
                    setIncludeSame(e.target.checked);
                    localStorage.setItem("compare-same", e.target.checked ? "yes" : "no");
                  }} />
                  {t("Show matches")}
                </label>}
              </div>
              {(switches.length > 0 || groupedCopy) && (
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {groupedCopy && (
                    <Button main icon="copy" disabled={busy || !!incomplete} onClick={() => setConsolidate(true)}>
                      {t("Choose {items}…", { items: plural(additions.length, "missing item") })}
                    </Button>
                  )}
                  {switches.length > 0 && (
                    <Button main={!groupedCopy} icon="sync" disabled={busy || !!incomplete} onClick={reviewSwitches}>
                      {t("Review {switches}…", { switches: plural(switches.length, "MCP switch", "MCP switches") })}
                    </Button>
                  )}
                </div>
              )}

              {additions.length > 0 && !groupedCopy && (
                <p className="mb-3 text-[13px] text-soft">
                  {rich("Copy one item at a time or {update} to copy several with one undo.", {
                    update: <a href={link(["machines"])} className="text-accent hover:underline">{t("update {machine}", { machine: named(data.batchChanges ? source : target) })}</a>,
                  })}
                </p>
              )}
              {incomplete && (
                <div role="alert" className="mb-3 flex items-start gap-2 rounded-[10px] bg-limited/10 px-3 py-2.5 text-[12px] leading-4 text-limited">
                  <Icon name="warning" className="mt-px size-4 shrink-0" />
                  <span>{t("Some settings could not be read. Missing entries are uncertain. Fix the settings and compare again before copying.")}</span>
                </div>
              )}
              {rows.length > 0 && (
                <p role="status" className="mb-2 text-[12px] leading-4 text-soft tabular-nums">
                  {incomplete ? t("Comparison incomplete") : t("{items} shown · {count} matching", { items: plural(shown.length, "item"), count: sameCount })}
                  {at && t(" · Compared at {time}", { time: time(at) })}
                </p>
              )}

              {!shown.length ? (
                <EmptyState
                  art={rows.length ? "search" : "machine"}
                  title={missing && !absent.length && !incomplete ? t("No missing items") : t("Nothing to show")}
                  actions={rows.length && (!missing || absent.length > 0) ? <Button onClick={() => clearFilters()}>{t("Clear filters")}</Button> : undefined}
                >
                  {missing && !absent.length && !incomplete ? t("Review differences to check versions, switches and any items that could not be verified.") : rows.length ? t("No items match these filters.") : t("Neither machine reported any items.")}
                </EmptyState>
              ) : (
                <>
                  <div className="card overflow-hidden">
                    <div className="grid grid-cols-[1.25fr_1fr_1fr] gap-x-3 px-4 py-2 text-[12px] leading-4 font-medium text-soft sm:gap-x-4 [overflow-wrap:anywhere]">
                      <span>{t("Item")}</span><span>{named(source)}</span><span>{named(target)}</span>
                    </div>
                    <ul aria-label={t("Machine differences")}>
                      {shown.map(row => (
                        <ComparisonRow
                          key={JSON.stringify([row.kind, row.name])}
                          row={row}
                          source={source}
                          target={target}
                          swap={swap}
                          disabled={busy || !!incomplete}
                          preview={setMatch}
                        />
                      ))}
                    </ul>
                  </div>
                  <p className="mt-3 max-w-[84ch] text-[13px] leading-[18px] text-soft">
                    {t("MCP matches compare targets and switches. Credentials and sign-in status are excluded. Managed skills compare SKILL.md only. Swap changes the selected machine.")}
                  </p>
                </>
              )}
            </>
          )}
          {review && <ServerReview review={review} data={data} close={() => setReview(null)} />}
          {consolidate && <Consolidate data={data} files={additions} other={other} source={source} target={target} close={() => setConsolidate(false)} />}
          {match && <Review data={data} match={match} other={other} source={source} target={target} close={() => setMatch(null)} />}
        </>
      )}
    </div>
  );
}

function SetupReview({ scan, rows, absent, source, target, missing, toggle }: {
  scan: Data["scan"]; rows: Row[]; absent: Row[]; source: string; target: string; missing: boolean; toggle(): void;
}) {
  const files = absent.filter(row => row.match?.kind === "file").length;
  const publicServers = absent.filter(row => row.match?.kind === "register").length;
  const manual = absent.length - files - publicServers;
  const signIns = rows.filter(row => {
    if (row.kind !== "mcp" || row.state === "Destination only" || row.left === "Off") return false;
    if (row.state === "Source only") return true;
    return scan.servers.some(server => server.places.some(place => place.name === row.serviceName &&
      place.agent === row.agent && (server.remote || server.needs.length || place.login || place.connection_test)));
  });
  return (
    <section className="panel mb-4 px-4 py-3 text-[13px] [overflow-wrap:anywhere]" aria-label={t("Setup checklist")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("{items} missing on {machine}", { items: plural(absent.length, "item"), machine: named(target) })}</h2>
        <Button size="sm" onClick={toggle}>{missing ? t("See all differences") : t("Show missing only")}</Button>
      </div>
      <p className="mt-1 text-soft">
        {t("{files} to preview · {servers} to add · {manual} to set up manually", {
          files: plural(files, "file or folder", "files or folders"), servers: plural(publicServers, "public MCP server"), manual,
        })}
      </p>
      <details className="mt-3 border-t border-rule pt-2" open={signIns.length > 0 && signIns.length <= 5}>
        <summary className="cursor-pointer font-medium">{t("Check sign-ins on {machine} · {servers}", { machine: named(target), servers: plural(signIns.length, "MCP server") })}</summary>
        <p className="mt-1 text-soft">{t("Keys and sessions stay on {machine}. Sign in to your agents locally. A registration alone cannot confirm access.", { machine: named(source) })}</p>
        {signIns.length > 0 && <ul className="mt-2 space-y-1">
          {signIns.map(row => (
            <li key={row.name} className="flex flex-wrap justify-between gap-x-3">
              <span>{row.name}</span>
              {row.state === "Source only" ?
                <span className="text-soft">{row.match ? t("Add below, then check access") : t("Register in the agent and check credentials")}</span> :
                <a className="text-accent hover:underline" href={link(["mcp", row.agent!], { q: row.serviceName })}>{t("Review access")}</a>}
            </li>
          ))}
        </ul>}
      </details>
    </section>
  );
}

function stateTone(state: string): "loaded" | "limited" | "neutral" {
  if (state === "Same") return "loaded";
  if (state === "Unknown" || state === "Ambiguous" || state === "Partial match") return "limited";
  return "neutral";
}

/** The comparison says "source" and "destination". People know their machines by name. */
function stateWords(state: string, source: string, target: string): string {
  if (state === "Source only") return t("Only on {machine}", { machine: named(source) });
  if (state === "Destination only") return t("Only on {machine}", { machine: named(target) });
  return STATES[state] ?? state;
}

const STATES: Record<string, string> = {
  "Same": t("Same"),
  "Unknown": t("Unknown"),
  "Ambiguous": t("Ambiguous"),
  "Partial match": t("Partial match"),
  "Different content": t("Different content"),
  "Different agents": t("Different agents"),
  "Different sources": t("Different sources"),
  "Different target": t("Different target"),
  "Different switches": t("Different switches"),
};

function matchWords(match: Match, target: string): string {
  const machine = { machine: named(target) };
  if (match.kind === "switch" || match.kind === "server") return match.on ? t("Enable on {machine}…", machine) : t("Disable on {machine}…", machine);
  return match.kind === "register" ? t("Add to {machine}…", machine) : t("Copy to {machine}…", machine);
}

/** What a cell says where it is not a list of agents. */
const VALUES: Record<string, string> = {
  "Missing": t("Missing"),
  "Unknown": t("Unknown"),
  "Not loaded": t("Not loaded"),
  "On": t("On"),
  "Off": t("Off"),
  "Multiple registrations": t("Multiple registrations"),
};

function Value({ text }: { text: string }) {
  const quiet = text === "Missing" || text === "Unknown" || text === "Not loaded";
  return <span className={`min-w-0 ${quiet ? "text-soft" : ""}`}>{VALUES[text] ?? text}</span>;
}

function ComparisonRow({ row, source, target, disabled, preview, swap }: { row: Row; source: string; target: string; swap(): void; disabled: boolean; preview(match: Match): void }) {
  const { kind, name, state, left, right, reason, match } = row;
  const inverse = state === "Destination only";
  const skillLink = kind === "skill" && right !== "Missing";
  const instructionLink = kind === "instruction" && right !== "Missing";
  const serverLink = kind === "mcp" && !!row.agent;
  const actions = inverse || match || skillLink || instructionLink || serverLink;
  return (
    <li className="px-4 py-3.5 transition-colors duration-100 hover:bg-hover [overflow-wrap:anywhere]">
      <div className="grid grid-cols-[1.25fr_1fr_1fr] gap-x-3 sm:gap-x-4">
        <div className="flex min-w-0 items-center gap-2">
          {kind === "mcp" && <BrandTile name={row.serviceName ?? name} size="sm" />}
          <div>
            <p className="leading-5 font-medium">{name}</p>
            <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{groups[kind]}</p>
          </div>
        </div>
        <Value text={left} />
        <Value text={right} />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge tone={stateTone(state)}>{stateWords(state, source, target)}</Badge>
        {reason && <span className="min-w-0 flex-1 text-[12px] leading-4 text-soft">{reason}</span>}
        {actions && (
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1.5">
            {inverse && <Button size="sm" variant="ghost" disabled={disabled} onClick={swap}>{t("Copy the other way…")}</Button>}
            {match && <Button size="sm" disabled={disabled} onClick={() => preview(match)}>{matchWords(match, target)}</Button>}
            {serverLink && row.agent && (
              <a className="text-accent hover:underline" href={link(["mcp", row.agent])}>{t("Manage in {agent}", { agent: AGENT[row.agent] })}</a>
            )}
            {instructionLink && <a className="text-accent hover:underline" href={link(["instructions"])}>{t("Read instructions")}</a>}
            {skillLink && <a className="text-accent hover:underline" href={link(["skills", name])}>{t("View skill")}</a>}
          </div>
        )}
      </div>
    </li>
  );
}

function Review({ data, match, other, source, target, close }: {
  data: Data; match: Match; other: ReturnType<typeof peer>; source: string; target: string; close(): void;
}) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    async function prepare(): Promise<Plan> {
      if (match.kind === "file") {
        const { file, digest } = match.source;
        if (!digest) throw new Error(t("Compare again."));
        const read = () => other.share(file, digest);
        const text = await read();
        if (!current) throw new Error("Cancelled");
        const preview = await api.previewFile(file, digest, text);
        return { preview, apply: async () => api.receiveFile(file, digest, await read(), preview.stamp) };
      }
      // A host may have reassigned a server name or changed a skill switch
      // since the comparison. Never carry a choice onto a different target.
      const [left, right] = await Promise.all([other.inventory(), api.inventory()]);
      if (left.incomplete || right.incomplete || !compareMachines(left, right).some(row =>
        JSON.stringify(row.match) === JSON.stringify(match))) throw new Error(t("The selection changed. Compare again."));
      if (match.kind === "register") {
        const { agent, service } = match;
        const preview = await api.previewPublic(agent, service);
        return { preview, apply: () => api.addPublic(agent, service, preview.stamp) };
      }
      if (match.kind === "switch") {
        const action = { do: "switch" as const, skill: match.name, agent: match.agent, on: match.on };
        const preview = await api.preview(action);
        return { preview, apply: () => api.change(action, preview.stamp) };
      }
      const { agent, name } = match.server;
      const places = data.scan.servers.flatMap(s => s.places).filter(p => p.name === name && p.agent === agent && p.editable);
      const place = places[0];
      if (!place || places.length !== 1) throw new Error(t("Read {agent} settings again.", { agent: AGENT[agent] }));
      const action = { name, agent, path: place.path, enabled: match.on, expected: match.server.identity };
      const preview = await api.previewServer(action);
      return { preview, apply: () => api.changeServer(action, preview.stamp) };
    }
    void prepare().then(p => { if (current) setPlan(p); }, e => { if (current) setError(errorMessage(e)); });
    return () => { current = false; };
  }, [match, other, api, data.scan]);
  return (
    <Dialog frame={frame} wide title={plan ? backendText(plan.preview.title) : t("Preview change")} onClose={close}
      note={`${named(source)} → ${named(target)}`} confirm={t("Apply change")}
      onConfirm={plan && !data.changes.busy ? () => { close(); void data.changes.perform(plan.apply); } : null}>
      {error ? (
        <div className="mt-2"><Alert>{backendText(error)}</Alert></div>
      ) : !plan ? (
        <p role="status" className="mt-2 flex items-center gap-2 py-1 text-soft">
          <Icon name="reload" className="spin-slow size-4 shrink-0" />{t("Reading…")}
        </p>
      ) : (
        <div className="mt-2">
          {plan.preview.notes.length > 0 && (
            <div className="mb-3 space-y-1.5 panel px-3.5 py-2.5 text-[12px] leading-4 text-soft">
              {plan.preview.notes.map(note => <p key={note}><Message>{backendText(note)}</Message></p>)}
            </div>
          )}
          {plan.preview.edits.map(edit => <Change key={edit.path} edit={edit} home={data.home} />)}
        </div>
      )}
    </Dialog>
  );
}

function Fleet({ peers, target, skillsOnly }: { skillsOnly: boolean; peers: (Destination | null)[]; target: string }) {
  const { api, session } = useMachine();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState(skillsOnly ? "skill" : "all");
  const [revision, setRevision] = useState(0);
  const [columns, setColumns] = useState(new Map<string, Inventory | null>());
  const names = [target, ...peers.map(label)];
  useEffect(() => {
    let live = true;
    setColumns(new Map());
    async function load() {
      for (const [index, machine] of [null, ...peers].entries()) {
        if (!live) return;
        const inventory = await (index ? peer(session, machine) : api).inventory().catch(() => null);
        const name = index ? label(machine) : target;
        if (live) setColumns(old => new Map(old).set(name, inventory));
      }
    }
    void load();
    return () => { live = false; };
  }, [session, peers, target, api, revision]);
  const { byMachine, items } = useMemo(() => fleetIndex(columns), [columns]);
  const term = query.trim().toLowerCase();
  const visible = items.filter(item => (kind === "all" || item.kind === kind) && item.name.toLowerCase().includes(term));
  const states = { green: t("Loaded"), amber: t("Limited"), red: t("Blocked"), gray: t("Off"), none: t("Missing") };
  const loaded = names.filter(n => columns.get(n)).length;
  const reading = names.some(n => !columns.has(n));
  const incomplete = names.some(n => columns.has(n) && (!columns.get(n) || columns.get(n)?.incomplete));
  return (
    <section className="card mb-3 overflow-hidden" aria-label={t("Inventory across machines")}>
      <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Search all machines")}</h2>
          <p className="mt-0.5 max-w-[58ch] text-[13px] leading-[18px] text-soft">
            {t("Find skills, instruction files and MCP servers by name. Typing stays local. Refresh checks the machines again over SSH.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 pt-0.5 text-[12px] leading-4 text-soft">
          {(kind === "all" || kind === "skill") && MAP_LEGEND.map(([state, text]) => (
            <span key={state} className="flex items-center gap-1.5"><Mark state={state} />{text}</span>
          ))}
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3 sm:px-5">
        <input type="search" className="field-control min-w-40 flex-1" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t("Search machine inventories")} placeholder={t("Skill, instruction file or MCP server…")} />
        <select className="field-control w-auto" aria-label={t("Inventory type")} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">{t("All types")}</option>
          {Object.entries(groups).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <Button icon="reload" disabled={reading} onClick={() => setRevision(n => n + 1)}>{t("Refresh")}</Button>
      </div>
      {incomplete && (
        <p role="status" className="flex items-start gap-2 bg-limited/10 px-4 py-2.5 text-[12px] leading-4 text-limited sm:px-5">
          <Icon name="warning" className="mt-px size-4 shrink-0" />
          <span>{t("Some machines could not be read completely. Unknown cells may contain items.")}</span>
        </p>
      )}
      <div className="max-h-[62vh] overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-[12px] leading-4">
          <caption className="sr-only">{t("Items on each machine")}</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky top-0 left-0 z-30 min-w-[140px] border-b border-rule bg-raised px-4 py-2.5 text-left align-top font-medium text-soft">
                {t("Item")}
              </th>
              {names.map(n => {
                const inv = columns.get(n);
                const status = !columns.has(n) ? t("Reading…") : !inv ? t("Unavailable") : inv.incomplete ? t("Incomplete") : plural(byMachine.get(n)!.size, "item");
                return (
                  <th key={n} scope="col" className="sticky top-0 z-20 min-w-[140px] border-b border-rule bg-raised px-3 py-2.5 text-left align-top font-medium">
                    <span className="block [overflow-wrap:anywhere]">{named(n)}</span>
                    <span
                      className={`mt-0.5 block text-[12px] leading-4 font-normal ${
                        status === t("Unavailable") || status === t("Incomplete") ? "text-limited" : "text-soft"
                      } ${status === t("Reading…") ? "motion-safe:animate-pulse" : ""}`}
                    >
                      {status}
                    </span>
                    <span className="mt-1 flex">
                      {inv?.files.find(f => f.states?.length)?.states.map(([id]) => (
                        <span className="flex w-5 justify-center" title={AGENT[id]} key={id}>
                          <Logo id={id} className="size-3.5 text-[13px]" />
                        </span>
                      ))}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map(({ key, name, kind }) => (
              <tr key={key} className="group">
                <th scope="row" className="sticky left-0 z-10 border-b border-rule bg-ground px-4 py-2 text-left align-middle font-medium transition-colors group-hover:bg-field [overflow-wrap:anywhere]">
                  {name}<span className="block font-normal text-soft">{groups[kind]}</span>
                </th>
                {names.map(n => {
                  const inv = columns.get(n);
                  const cell = byMachine.get(n)?.get(key);
                  const item = cell && "file" in cell ? cell.file : null;
                  const switches = cell && "switches" in cell ? cell.switches : null;
                  return (
                    <td
                      key={n}
                      className={`border-b border-rule px-3 py-2 align-middle transition-colors group-hover:bg-field ${
                        item?.loaded.length ? "text-loaded" : "text-soft"
                      }`}
                    >
                      {switches ? (
                        switches.length > 1 ? t("Multiple registrations") : switches[0] === null ? t("Registered · Unknown") : switches[0] ? t("On") : t("Off")
                      ) : item?.states?.length ? (
                        <div className="flex">
                          {item.states.map(([id, colour]) => {
                            const title = AGENT[id] + " · " + states[colour ?? "none"];
                            return (
                              <span className="flex w-5 justify-center" title={title} aria-label={title} role="img" key={id}>
                                <Mark state={colour ?? "none"} />
                              </span>
                            );
                          })}
                        </div>
                      ) : item ? (
                        item.loaded.map(id => AGENT[id]).join(t(", ")) || t("Not loaded")
                      ) : !columns.has(n) ? t("Reading…") : !inv || inv.incomplete ? (
                        t("Unknown")
                      ) : (
                        "—"
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={names.length + 1} className="px-4 py-6 text-left text-[13px] leading-5 text-soft">
                  {reading
                    ? t("Reading inventories…")
                    : loaded === 0
                      ? t("Could not read any inventories.")
                      : t("No matching items in the available inventories.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Consolidate({ data, files, other, source, target, close }: {
  data: Data; files: FileSelection[]; other: ReturnType<typeof peer>; source: string; target: string; close(): void;
}) {
  const frame = useRef<HTMLDialogElement>(null);
  const { api } = useMachine();
  const [items] = useState(files);
  const [picked, setPicked] = useState(() => new Set(items));
  const [review, setReview] = useState(false);
  const selected = items.filter(f => picked.has(f));
  const read = async () => checkedFiles(selected, await other.shareFiles(selected));
  const look = useLook(review ? JSON.stringify(selected) : null, async () => api.previewMissing(await read()));
  const preview = look && "preview" in look ? look.preview : null;
  const count = plural(selected.length, "item");
  const copy = preview && !data.changes.busy ? () => {
    close();
    // Check all sources again before passing the entire selection to the receiver.
    void data.changes.perform(async () => api.receiveMissing(await read(), preview.stamp));
  } : null;
  return (
    <Dialog frame={frame} wide title={review ? t("Review missing items") : t("Choose missing items")} onClose={close}
      note={<span className="[overflow-wrap:anywhere]">{named(source)} → {named(target)}</span>}
      confirm={review ? t("Copy {items}", { items: count }) : t("Preview {items}", { items: count })}
      onConfirm={review ? copy : !selected.length || data.changes.busy ? null : () => setReview(true)}>
      {review ? (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] text-soft">{t("{items} · Existing items stay in place.", { items: count })}</span>
            <Button size="sm" onClick={() => setReview(false)}>{t("Change selection")}</Button>
          </div>
          <PreviewBox look={look} home={data.home} />
        </>
      ) : (
        <>
          <p className="text-[13px] leading-5 text-soft">
            {t("Preview reads only the selected items from {source}. Copy adds them to {target} with one undo. Existing files, agent settings and MCP servers stay in place.", { source: named(source), target: named(target) })}
          </p>
          <div className="my-2 flex items-center gap-2">
            <p className="mr-auto text-[13px] tabular-nums" role="status">{t("{selected} of {total} selected", { selected: selected.length, total: items.length })}</p>
            <Button size="sm" variant="ghost" disabled={selected.length === items.length} onClick={() => setPicked(new Set(items))}>{t("Select all")}</Button>
            <Button size="sm" variant="ghost" disabled={!selected.length} onClick={() => setPicked(new Set())}>{t("Clear")}</Button>
          </div>
          <ul className="card">
            {items.map(item => (
              <li key={item.file.kind + "/" + item.file.name}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3.5 py-2.5 hover:bg-hover">
                  <input type="checkbox" className="size-4 shrink-0 accent-action" checked={picked.has(item)}
                    onChange={e => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(item);
                      else next.delete(item);
                      setPicked(next);
                    }} />
                  <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{item.file.name}</span>
                  <span className="text-[12px] text-soft">{item.file.kind === "skill" ? t("Skill folder") : t("Instructions")}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
