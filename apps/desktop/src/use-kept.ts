import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type Kept, keptKey, keptStore, parseKept, withKept } from "./kept";
import { storage } from "./storage";

const CHANGED = "kept-changed";

function subscribe(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}

/** The differences you keep on one machine. Saving touches no file of an agent. */
export function useKept(host: string) {
  const store = keptStore(host);
  const text = useSyncExternalStore(subscribe, () => storage.getItem(store));
  const kept = useMemo(() => parseKept(text), [text]);
  const save = (next: Kept[]): boolean => {
    try {
      if (next.length) storage.setItem(store, JSON.stringify(next));
      else storage.removeItem(store);
    } catch {
      return false;
    }
    window.dispatchEvent(new Event(CHANGED));
    return true;
  };
  return {
    kept,
    save,
    /** `null` takes the choice back. */
    set: (key: string, next: Kept | null) => save(withKept(parseKept(storage.getItem(store)), key, next)),
    find: (key: string) => kept.find((k) => keptKey(k) === key) ?? null,
  };
}

/** Counts up when an assignment or exclusion in the Library changes. */
export function useLibraryRevision(): number {
  const [revision, next] = useState(0);
  useEffect(() => {
    const changed = () => next((n) => n + 1);
    window.addEventListener("library-changed", changed);
    return () => window.removeEventListener("library-changed", changed);
  }, []);
  return revision;
}
