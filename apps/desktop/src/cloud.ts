import { useCallback, useEffect, useRef, useState } from "react";
import { type Keep, useMachine } from "./api";
import { grouped, saveMoved } from "./sync";
import type { Connection, Scan, SyncPlan } from "./types";

export type CloudSync = {
  connection: Connection | null;
  /** What waits for a click. */
  plan: SyncPlan | null;
  error: string | null;
  busy: boolean;
  /** Changes with every sync. */
  at: number;
  /** The number of things that wait for you. */
  waiting: number;
  /** Looks again, and syncs by itself when nothing needs you. */
  check(keep?: Keep): Promise<void>;
  set(change: () => Promise<Connection>): Promise<void>;
};

export function hasSteps(plan: SyncPlan): boolean {
  return plan.up.length + plan.down.length > 0;
}

function waitingIn(plan: SyncPlan | null): number {
  if (!plan || plan.quiet) return 0;
  const open = plan.conflicts.filter((c) => !c.keep).length;
  return open + grouped(plan.up).length + grouped(plan.down).length;
}

export function useCloud(scan: Scan | null, readIgnored: () => Promise<void>): CloudSync {
  const { api, destination } = useMachine();
  const [connection, setConnection] = useState<Connection | null>(null);
  const [plan, setPlan] = useState<SyncPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(0);
  // One at a time. The last question wins, because it knows the most.
  const running = useRef<Promise<void>>(Promise.resolve());
  const newest = useRef(0);

  const queue = useCallback((work: (current: () => boolean) => Promise<void>) => {
    const mine = ++newest.current;
    const current = () => mine === newest.current;
    const next = running.current.then(async () => {
      if (!current()) return;
      setBusy(true);
      setError(null);
      await work(current).catch((e) => setError(String(e)));
      setBusy(false);
    });
    running.current = next;
    return next;
  }, []);

  const look = useCallback(
    async (keep: Keep, current: () => boolean) => {
      const now = await api.connection();
      setConnection(now);
      if (!now.repo) {
        setPlan(null);
        return;
      }
      const found = await api.previewSync(keep);
      if (!current()) return;
      // The first sync also counts when both sides were the same, because the next one compares with it.
      if (!found.quiet || (!found.remember && !hasSteps(found) && now.last !== null)) {
        setPlan(found);
        return;
      }
      const done = await api.sync(keep, found.stamp);
      saveMoved(found, done.connection.last);
      setConnection(done.connection);
      setPlan({ ...found, up: [], down: [] });
      setAt((n) => n + 1);
      await readIgnored();
    },
    [api, readIgnored],
  );

  // A profile edit also calls check. Never start sync from an SSH workspace.
  const check = useCallback(
    (keep: Keep = {}) => destination ? Promise.resolve() : queue((current) => look(keep, current)),
    [destination, queue, look],
  );
  useEffect(() => {
    if (scan) void check();
  }, [scan, check]);
  return {
    connection,
    plan,
    error,
    busy,
    at,
    waiting: waitingIn(plan),
    check,
    set: (change) =>
      queue(async (current) => {
        setConnection(await change());
        await look({}, current);
      }),
  };
}
