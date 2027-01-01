import { useEffect, useState, useSyncExternalStore } from "react";
import type { Data } from "./app";
import { compareMachines } from "./comparison";
import { address } from "./machines";
import type { Destination, Inventory } from "./types";
import { fingerprint } from "./kept";
import { plural } from "./words";
import { storage } from "./storage";
import { t } from "./i18n";

export type Check = {
  at: Date;
  changed?: boolean;
  status: "failed" | "incomplete" | "empty" | "compared";
  differences: number;
  unverified: number;
};

export function comparisonResult(left: Inventory, right: Inventory): Check {
  const at = new Date();
  if (left.incomplete || right.incomplete) return { at, status: "incomplete", differences: 0, unverified: 0 };
  const rows = compareMachines(left, right);
  let differences = 0, unverified = 0;
  for (const { state } of rows) {
    if (state === "Unknown" || state === "Ambiguous" || state === "Partial match") unverified++;
    else if (state !== "Same") differences++;
  }
  return { at, status: rows.length ? "compared" : "empty", differences, unverified };
}

export function comparisonWords(check: Check): string {
  if (check.status === "failed") return t("Couldn’t compare");
  if (check.status === "incomplete") return t("Incomplete scan");
  if (check.status === "empty") return t("Nothing to compare");
  const { differences, unverified } = check;
  if (!differences && !unverified) return t("Items matched");
  return [differences && plural(differences, "difference"), unverified && t("{count} unverified", { count: unverified })].filter(Boolean).join(" · ");
}

const DAY = 86_400_000;
export function stale(check: Check) {
  const age = Date.now() - check.at.getTime();
  return check.changed || age < 0 || age >= DAY;
}

export function checkAge(at: Date) {
  const minutes = Math.floor((Date.now() - at.getTime()) / 60_000);
  if (minutes < 0) return t("Check clock");
  if (minutes < 1) return t("Just now");
  if (minutes < 60) return t("{count} min ago", { count: minutes });
  if (minutes < 1440) return t("{count} hr ago", { count: Math.floor(minutes / 60) });
  return t("{days} ago", { days: plural(Math.floor(minutes / 1440), "day") });
}

export function machineStatus(results: (Check | undefined)[]) {
  const checked = results.filter((r): r is Check => !!r);
  if (!checked.length) return null;
  const expired = checked.filter(stale).length;
  const needs = checked.filter(r => !stale(r) && (r.status !== "compared" || r.differences || r.unverified)).length;
  const missed = results.length - checked.length;
  const latest = new Date(Math.max(...checked.map(r => r.at.getTime())));
  const status = [expired && t("{count} stale", { count: expired }), needs && t("{count} to review", { count: needs }), missed && t("{count} unchecked", { count: missed })];
  const age = { age: checkAge(latest) };
  return {
    status: expired || needs ? status.filter(Boolean).join(" · ") : t("{checked} of {total} checked", { checked: checked.length, total: results.length }),
    needs: needs + expired,
    about: expired ? t("Last check · {age}. Check again for current results.", age)
      : needs ? t("Last check · {age}. Review differences and incomplete checks.", age)
      : t("Last check · {age}. Compared items matched.", age),
  };
}

// Store only aggregate counts and opaque identifiers. The current scan can
// invalidate a comparison before it ages out without contacting the peer.
const STORE = "machine-checks-v1";
const LIMIT = 128;
const pair = (one: string, other: string) => fingerprint(JSON.stringify([one, other].sort()));
/** `peer` and `peerStamp` do the same for the other side of the comparison. */
type Saved = Check & { origin?: string; stamp?: string; peer?: string; peerStamp?: string };
/** The newest stamp of each machine this session has shown. */
const observed = new Map<string, string>();
const validId = (value: unknown) => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
function readChecks() {
  const checks = new Map<string, Saved>();
  try {
    if (typeof window === "undefined") return checks;
    const rows: unknown = JSON.parse(storage.getItem(STORE) ?? "[]");
    if (!Array.isArray(rows)) return checks;
    for (const row of rows.slice(-LIMIT)) {
      if (!row || !validId(row.key) || !count(row.at) || row.at > Date.now() ||
        !["compared", "failed", "incomplete", "empty"].includes(row.status) ||
        !count(row.differences) || !count(row.unverified) ||
        ((row.origin !== undefined || row.stamp !== undefined) && !(validId(row.origin) && validId(row.stamp)))) continue;
      const { key, at, status, differences, unverified, origin, stamp, peer, peerStamp } = row;
      const other = validId(peer) ? { peer, ...(validId(peerStamp) ? { peerStamp } : {}) } : {};
      checks.set(key, { at: new Date(at), status, differences, unverified, origin, stamp, ...other });
    }
  } catch { /* Storage may be disabled. The in-memory results still work. */ }
  return checks;
}
let results = readChecks();
const listeners = new Set<() => void>();
if (typeof window !== "undefined") window.addEventListener?.("storage", () => { results = readChecks(); for (const change of listeners) change(); });
function subscribe(change: () => void) {
  listeners.add(change);
  return () => { listeners.delete(change); };
}
const snapshot = () => results;
export function recordComparison(one: string, other: string, check: Check | null, stamp?: string) {
  const key = pair(one, other);
  const { at, status, differences, unverified } = check ?? { at: new Date(), status: "failed", differences: 0, unverified: 0 };
  const next = new Map(results);
  next.delete(key);
  const peer = fingerprint(other);
  const peerStamp = observed.get(peer);
  if (stamp && validId(stamp)) observed.set(fingerprint(one), stamp);
  next.set(key, { at, status, differences, unverified,
    ...(stamp && validId(stamp) ? { origin: fingerprint(one), stamp, peer, ...(peerStamp ? { peerStamp } : {}) } : {}) });
  keep(new Map([...next].slice(-LIMIT)));
}

function keep(next: Map<string, Saved>) {
  results = next;
  try {
    storage.setItem(STORE, JSON.stringify([...results].map(([key, value]) => ({ key, ...value, at: value.at.getTime() }))));
  } catch { /* Keep the current session available. */ }
  for (const change of listeners) change();
}

const name = (d: Destination | null) => d ? address(d) : "This Mac";

/** Notes what a machine looks like now. A comparison made from the other side before this
 * machine was ever shown takes this as its starting point. */
export function observeMachine(here: Destination | null, stamp: string) {
  const id = fingerprint(name(here));
  observed.set(id, stamp);
  const open = [...results].filter(([, c]) => c.peer === id && !c.peerStamp);
  if (open.length) keep(new Map([...results, ...open.map(([key, c]): [string, Saved] => [key, { ...c, peerStamp: stamp }])]));
}

export function useMachineChecks(here: Destination | null, peers: (Destination | null)[], stamp?: string) {
  const checks = useSyncExternalStore(subscribe, snapshot, snapshot);
  const origin = fingerprint(name(here));
  useEffect(() => { if (stamp) observeMachine(here, stamp); }, [origin, stamp]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!checks.size) return;
    const timer = setInterval(() => tick(n => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [checks]);
  return peers.map(p => {
    const check = checks.get(pair(name(here), name(p)));
    if (!check) return check;
    const changed = (check.origin === origin && check.stamp !== stamp) ||
      (check.peer === origin && !!check.peerStamp && !!stamp && check.peerStamp !== stamp);
    return changed ? { ...check, changed: true } : check;
  });
}

export function scanStamp({ scan, readings }: Pick<Data, "scan" | "readings">) {
  return fingerprint(JSON.stringify([readings?.at(-1)?.items, scan.servers.map(server => server.identity_hash)]));
}
