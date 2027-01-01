import { useCallback, useEffect, useState } from "react";
import { useMachine } from "./api";
import { parseIgnored } from "./ignored";
import type { Issue } from "./issues";
import type { Ignored } from "./types";
import { storage } from "./storage";

/** Where they were before they had a file of their own. */
const STORE = "ignored-problems";

export function useIgnored() {
  const { api, destination } = useMachine();
  // `null` until they are read, so that nothing is written over them.
  const [ignored, setIgnored] = useState<Ignored[] | null>(null);
  const [failed, setFailed] = useState(false);
  const read = useCallback(async () => {
    try {
      const all = await api.ignored();
      // The old list belongs to this Mac. Never migrate it to another account.
      if (!destination) {
        const old = parseIgnored(storage.getItem(STORE)).filter((o) => !all.some((i) => i.key === o.key));
        all.push(...old);
        if (old.length > 0) await api.saveIgnored(all);
        storage.removeItem(STORE);
      }
      setIgnored(all);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api, destination]);
  useEffect(() => void read(), [read]);
  const save = async (now: Ignored[]) => {
    if (ignored === null || failed) return;
    setIgnored(now);
    try {
      await api.saveIgnored(now);
    } catch {
      setIgnored(ignored);
      setFailed(true);
    }
  };
  const all = ignored ?? [];
  const others = (key: string) => all.filter((i) => i.key !== key);
  return {
    ignored: all,
    failed,
    read,
    ignore: ({ key, effect, agents, cells }: Issue) =>
      save([...others(key), { key, effect, agents, cells: [...cells] }]),
    heed: ({ key }: Issue) => save(others(key)),
  };
}
