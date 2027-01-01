import { useState } from "react";
import { activityKey, type ActivityRow, failureText, timeline, useEvents } from "../activity";
import { useMachine } from "../api";
import type { Data } from "../app";
import { address } from "../machines";
import { link } from "../route";
import type { useMonitor } from "../use-monitor";
import { Badge, Button, Heading, Icon, Path, Segmented, Title } from "../ui";
import { day, plural, time } from "../words";
import { storage } from "../storage";

const filters = { all: "All", changes: "Changes", recovery: "Failed or skipped" };
const labels = {
  completed: "Completed", failed: "Failed", skipped: "Skipped",
  observed: "Writer unknown", applied: "nikothine", undone: "Undone",
};
const action = "text-[13px] font-medium text-accent hover:underline";
const recovery = (row: ActivityRow) => row.state === "failed" || row.state === "skipped";

function Row({ row }: { row: ActivityRow }) {
  const { title, details, state, at } = row;
  const tone = state === "failed" ? "blocked" : state === "skipped" ? "limited" :
    state === "completed" || state === "applied" ? "loaded" : "neutral";
  const source = "source" in row ? row.source : undefined;
  const failure = "failure" in row ? failureText(row.failure) : null;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-[13px] leading-5">
      <div className="min-w-0 flex-1 basis-56">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{title}</span>
          <Badge tone={tone}>{labels[state]}</Badge>
        </div>
        <p className="text-[12px] text-soft tabular-nums">
          {state === "observed" ? "Seen " : "receipt" in row ? "Applied " : ""}
          {day(at / 1000)} · {time(new Date(at))}{failure && ` · ${failure}`}
        </p>
        {details.length > 0 && (
          <details className="mt-1">
            <summary className="w-fit cursor-pointer text-soft hover:text-ink">
              {state === "observed" ? details.length === 100 ? "First 100 differences" : "See differences" : plural(details.length, "file")}
            </summary>
            <ul className="mt-1 text-[12px] text-soft">
              {details.map((detail, index) => <li key={index}><Path>{detail}</Path></li>)}
            </ul>
          </details>
        )}
      </div>
      {row.state === "applied" && (
        <a className={action} href={link(["repair", row.receipt.id])}>Review &amp; undo</a>
      )}
      {recovery(row) && (source === "github" ? (
        <a className={action} href={link(["sync", "github"])}>Review sync</a>
      ) : source === "repair" ? (
        <a className={action} href={link(["repair"])}>Check repairs</a>
      ) : (
        <a className={action} href={link(["setup"])}>Open Snapshots</a>
      ))}
    </li>
  );
}

export function Activity({ data, monitor }: { data: Data; monitor: ReturnType<typeof useMonitor> }) {
  const { destination } = useMachine();
  const here = destination ? address(destination) : "This Mac";
  const key = activityKey(data.home, destination);
  const rows = timeline(data.home, data.history, useEvents(key));
  const [view, setView] = useState<keyof typeof filters>("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(40);
  const [checking, setChecking] = useState(false);
  const q = query.toLocaleLowerCase().trim();
  const filtered = rows.filter(row => {
    if (view === "changes" && !("receipt" in row) && row.state !== "observed") return false;
    if (view === "recovery" && !recovery(row)) return false;
    return !q || [row.title, ...row.details].some(v => v.toLocaleLowerCase().includes(q));
  });
  const approval = !destination && monitor.enabled && monitor.approval;
  const sync = !destination && (data.cloud.error || data.cloud.waiting);
  const latest = rows.find(row => "receipt" in row || row.state === "observed");
  const acknowledged = key + ":seen";
  const [seen, setSeen] = useState(() => Number(storage.getItem(acknowledged)));
  const check = async () => {
    setChecking(true);
    try { await data.refresh(); } finally { setChecking(false); }
  };
  return (
    <div className="mx-auto max-w-[920px]">
      <Title about={<span className="[overflow-wrap:anywhere]">{here} · See what changed and review earlier work. Scans show when a difference was noticed. Only a saved change record identifies a writer.</span>}
        aside={<Button disabled={checking || data.changes.busy} icon="reload" onClick={() => void check()}>{checking ? "Checking…" : "Check again"}</Button>}>
        History
      </Title>
      {(approval || sync || monitor.error) && (
        <section aria-label="Needs attention" className="card mb-4 text-[13px]">
          {approval && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>One repair is approved for the next local check.</span>
              <a className={action} href={link(["monitoring"])}>Review approval</a>
            </div>
          )}
          {!!sync && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span>{data.cloud.error ? "GitHub sync could not finish." : plural(data.cloud.waiting, "GitHub sync item") + " waiting"}</span>
              {data.cloud.error && <Button size="sm" disabled={data.cloud.busy} onClick={() => void data.cloud.check()}>Retry sync</Button>}
              <a className={action} href={link(["sync", "github"])}>Review GitHub sync</a>
            </div>
          )}
          {monitor.error && <p className="px-4 py-3">Monitoring needs attention. <a className={action} href={link(["monitoring"])}>Check monitoring</a></p>}
        </section>
      )}
      {latest && latest.at > seen && (
        <aside className="mb-4 flex items-center gap-3 rounded-control bg-field px-3 py-2.5 text-[13px] leading-5">
          <Icon name="info" className="size-4 shrink-0 text-soft" />
          <p className="flex-1">Open sessions may still use earlier settings. Start a new session or restart the affected agent to load the latest changes.</p>
          <Button variant="ghost" size="sm" onClick={() => {
            setSeen(latest.at);
            try { storage.setItem(acknowledged, String(latest.at)); } catch { /* Dismiss for this view. */ }
          }}>Dismiss</Button>
        </aside>
      )}
      <Heading aside={plural(filtered.length, "event")}>Timeline</Heading>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented label="Show activity" options={filters} value={view} onChange={value => { setView(value); setLimit(40); }} />
        <input type="search" aria-label="Search activity" placeholder="Filter by action or path" className="field-control min-w-0 flex-1 basis-48"
          value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }} />
      </div>
      {filtered.length ? (
        <ul className="card">
          {filtered.slice(0, limit).map((row, i) => <Row key={"receipt" in row ? row.receipt.id : row.at + "-" + i} row={row} />)}
        </ul>
      ) : (
        <p className="card p-5 text-center text-soft">{q ? "No activity matches your search." :
          view === "recovery" ? "No failed or skipped work recorded." : "Nothing has changed yet. Repairs and other changes appear here, and you can undo most of them."}</p>
      )}
      {filtered.length > limit && <Button className="mt-3" size="sm" onClick={() => setLimit(limit + 40)}>Show more</Button>}
      <p className="mt-3 text-[12px] leading-[18px] text-soft">
        This Mac keeps up to 120 recent activity entries for each account. Change records for Undo stay on the machine where the files changed.
      </p>
    </div>
  );
}
