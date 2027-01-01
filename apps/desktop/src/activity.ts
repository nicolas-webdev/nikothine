import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { remember, unexplained, type Tracked } from "./activity-receipts";
import { desktop, useMachine } from "./api";
import type { Data } from "./app";
import { backendText, t } from "./i18n";
import { differences } from "./insights";
import { address } from "./machines";
import type { Destination, Instructions, Receipt, Scan } from "./types";
import { AGENT, number, short } from "./words";
import { storage } from "./storage";

type Outcome = "completed" | "failed" | "skipped";
type FileTimes = Record<string, string | null>;
// Only these fixed categories are kept. The error text itself never is.
const FAILURES = {
  protected: t("A file is protected"),
  stale: t("Files changed after the review"),
  undo: t("Undo would overwrite a later change"),
  reverted: t("The change did not take effect and was put back"),
  permission: t("No permission to read or write a file"),
  signin: t("GitHub sign-in needed"),
  github: t("GitHub request failed"),
  network: t("Connection failed or timed out"),
};
export type Failure = keyof typeof FAILURES;
const SIGNS: [Failure, RegExp][] = [
  ["protected", /is protected/i],
  ["undo", /edited after this change|undo “.*” first|saved original is gone/i],
  ["stale", /since (the )?preview|changed\. (preview|review)|\bp?review (?:them |it )?again|during the sync|at the same moment|no longer differ|no longer editable/i],
  ["reverted", /another setting of|was undone|was restored|nothing was changed/i],
  ["permission", /permission denied|operation not permitted|read-only file system/i],
  ["github", /limit on requests is used up/i],
  ["signin", /not signed in to github|gh auth login|`gh` is not installed/i],
  ["github", /github did not accept|github gave no|file on github|repository is gone|is public\. choose a private/i],
  ["network", /gave no answer|timed out|timeout|connection (refused|reset|closed)|could not resolve|network is unreachable/i],
];

/** Sorts an error into a fixed category without keeping any of its text. */
export function failureOf(error: unknown): Failure | undefined {
  const text = typeof error === "string" ? error : error instanceof Error ? error.message : String(error ?? "");
  return SIGNS.find(([, sign]) => sign.test(text))?.[0];
}

export const failureText = (failure: unknown) =>
  typeof failure === "string" && Object.hasOwn(FAILURES, failure) ? FAILURES[failure as Failure] : null;
type EventRow = {
  at: number;
  title: string;
  state: Outcome | "observed";
  details: string[];
  source?: "github" | "repair";
  failure?: Failure;
};
export type ActivityRow = EventRow | {
  at: number;
  title: string;
  state: "applied" | "undone";
  receipt: Receipt;
  details: string[];
};
/** The titles written here and by Snapshots stay as stored. Only their display is translated. */
export function eventTitle(title: string): string {
  const found = /^([\d,]+) differences? detected$/.exec(title);
  if (found) {
    return found[1] === "1" ? t("{count} difference detected", { count: 1 }) : t("{count} differences detected", { count: found[1]! });
  }
  const applied = /^Apply snapshot · (.*)$/s.exec(title);
  return applied ? t("Apply snapshot · {host}", { host: applied[1] === "This Mac" ? t("This Mac") : applied[1]! }) : backendText(title);
}

/** The kind and category at the start of a difference. Names and paths stay as they are. */
export function differenceText(line: string): string {
  const found = /^(Added|Removed|Changed) · (CLI|Skill|Instructions|MCP|Settings) · /.exec(line);
  if (!found) return line;
  const action = found[1] === "Added" ? t("Added · {category}", { category: backendText(found[2]!) })
    : `${backendText(found[1]!)} · ${backendText(found[2]!)}`;
  return `${action} · ${line.slice(found[0].length)}`;
}

const LIMIT = 120;
const changed = "nikothine-activity";
export const activityKey = (home: string, destination: Destination | null) =>
  JSON.stringify(["activity-v1", destination && address(destination), home]);

function stored(key: string) {
  try { return storage.getItem(key); } catch { return null; }
}

function parse(raw: string | null): EventRow[] {
  try {
    const entries: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(entries)) return [];
    return entries.slice(0, LIMIT).filter(e => e && Number.isFinite(e.at) && typeof e.title === "string" &&
      ["completed", "failed", "skipped", "observed"].includes(e.state) &&
      Array.isArray(e.details) && e.details.every((line: unknown) => typeof line === "string"));
  } catch { return []; }
}

export const readActivity = (key: string) => parse(stored(key));

function record(key: string, row: EventRow) {
  const rows = readActivity(key);
  rows.unshift(row);
  try {
    storage.setItem(key, JSON.stringify(rows.slice(0, LIMIT)));
    window.dispatchEvent(new Event(changed));
  } catch {
    // A full browser store must never interfere with an operation or its undo.
  }
}

/** Pass only the action label and a category from `failureOf`. Never pass an error, command, or file contents. */
export function recordOutcome(key: string, title: string, state: Outcome, source?: EventRow["source"], failure?: Failure) {
  const why = state === "failed" && failureText(failure) ? { failure } : {};
  record(key, { title: title.slice(0, 180), state, at: Date.now(), details: [], source, ...why });
}

function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("storage", notify);
  };
}

export function useEvents(key: string) {
  return parse(useSyncExternalStore(subscribe, () => stored(key)));
}

export function timeline(home: string, history: Receipt[], events: EventRow[]): ActivityRow[] {
  const rows: ActivityRow[] = history.map(receipt => ({
    at: receipt.at * 1000, title: receipt.title, receipt, state: receipt.undone ? "undone" : "applied",
    details: receipt.files.map(file => short(file.path, home)),
  }));
  return [...rows, ...events].sort((a, b) => b.at - a.at);
}

// A detection time is only the time of the scan. Differences that a receipt made or undone
// since the last scan accounts for are left to that receipt. The rest keep an unknown writer.
export function trackScan(key: string, home: string, scan: Scan, instructions: Instructions, times: FileTimes | null, at: number, history: Receipt[] = []) {
  if (scan.problems.length) return;
  const slot = key + ":last";
  let previous: Tracked | null = null;
  try { previous = JSON.parse(stored(slot) ?? "null"); } catch { /* start a new baseline */ }
  const items: Record<string, string> = {};
  const hashes = new Map(scan.copies.map(copy => [copy.id, copy.hash]));
  for (const agent of scan.agents) items["CLI · " + agent.name] = agent.version ?? "unknown";
  for (const skill of scan.skills) for (const cell of skill.cells) for (const entry of cell.entries) {
    const label = "Skill · " + AGENT[cell.agent] + " · " + short(entry.path, home) + "/SKILL.md";
    items[label] = [entry.load.state, hashes.get(entry.copy ?? "")].join("/");
  }
  for (const agent of instructions.agents) for (const file of agent.files) {
    items["Instructions · " + AGENT[agent.agent] + " · " + short(file.path, home)] = file.digest + "/" + file.load.state;
  }
  for (const server of scan.servers) for (const place of server.places) {
    const label = ["MCP", AGENT[place.agent], place.name, short(place.path, home)].join(" · ");
    items[label] = [server.identity_hash, place.on ?? "?"].join("/");
  }
  // Keep unreadable settings out of the comparison until readable again.
  // A baseline from before Grok Build had its present name would report every item as changed.
  if (previous?.items && Object.keys(previous.items).some((label) => /^(CLI|Skill|Instructions|MCP) · Grok( · |$)/.test(label))) previous = null;
  const before = previous?.items;
  if (before && typeof before === "object") {
    for (const [label, stamp] of Object.entries(before)) {
      if (label.startsWith("Settings · ") && typeof stamp === "string") items[label] = stamp;
    }
  } else previous = null;
  for (const [name, stamp] of Object.entries(times ?? {})) {
    const label = "Settings · " + name;
    if (stamp === null) delete items[label];
    else items[label] = stamp;
  }
  const now = { at, items, ...remember(home, scan, instructions, history, previous) };
  try { storage.setItem(slot, JSON.stringify(now)); } catch { return; }
  if (!previous) return;
  const changes = unexplained(differences(previous, now), home, scan, history, previous, now);
  if (changes.length) {
    record(key, { at, state: "observed", title: `${number(changes.length)} ${changes.length === 1 ? "difference" : "differences"} detected`, details: changes.slice(0, 100) });
  }
}

export function useActivity(data: Data | null) {
  const { destination } = useMachine();
  const key = data && activityKey(data.home, destination);
  const scan = data?.scan, instructions = data?.instructions, home = data?.home, history = data?.history;
  useEffect(() => {
    if (!key || !scan || !instructions || !home || scan.problems.length) return;
    let live = true;
    const read = desktop && !destination ? invoke<FileTimes>("config_fingerprints").catch(() => null) : Promise.resolve(null);
    void read.then(times => {
      if (live) trackScan(key, home, scan, instructions, times, Date.now(), history ?? []);
    });
    return () => { live = false; };
  }, [key, home, scan, instructions, history, destination]);

  const githubFailed = !!data?.cloud.error, githubWhy = failureOf(data?.cloud.error);
  const changeFailed = !!data?.changes.error, changeWhy = failureOf(data?.changes.error);
  const synced = data?.cloud.connection?.last;
  const last = useRef<{ key: string; synced: typeof synced } | null>(null);
  // Record once per failure, with the category it started with.
  const why = useRef({ githubWhy, changeWhy });
  useEffect(() => { why.current = { githubWhy, changeWhy }; });
  useEffect(() => {
    if (key && githubFailed) recordOutcome(key, "GitHub sync", "failed", "github", why.current.githubWhy);
  }, [key, githubFailed]);
  useEffect(() => {
    if (key && changeFailed) recordOutcome(key, "Change could not be confirmed", "failed", "repair", why.current.changeWhy);
  }, [key, changeFailed]);
  useEffect(() => {
    if (!key || synced === undefined) return;
    if (last.current?.key === key && synced && synced !== last.current.synced) {
      recordOutcome(key, "GitHub sync", "completed", "github");
    }
    last.current = { key, synced };
  }, [key, synced]);
}
