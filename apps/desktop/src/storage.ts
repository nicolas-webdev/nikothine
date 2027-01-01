/** Durable data of the app. The desktop app keeps it in a file through Rust and
 * mirrors it here, so reads stay synchronous. Browsers and tests use localStorage.
 * See docs/app-data.md. */

type Entries = Record<string, string>;
type Snapshot = { stamp: string; entries: Entries };
export type Change = { key: string; expected: string | null; value: string | null };
type Written = { stamp: string; conflicts: string[]; entries: Entries | null };
export type Request =
  | { op: "open"; legacy: Entries }
  | { op: "read"; stamp: string }
  | { op: "take"; key: string; expected: string }
  | { op: "write"; stamp: string; changes: Change[] };
export type Backend = <T>(request: Request) => Promise<T>;
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export type Problem = { kind: "failed"; reason: string } | { kind: "conflict" };

/** Choices about how the window looks. Everything else is durable. */
const VIEW = new Set([
  "theme", "language", "sidebar-hidden", "compare-same", "skills-view", "instructions-view",
  "mcp-show", "mcp-sort", "repair-agent", "repair-show", "ask-agent", "open-agent", "last-agents",
  "app-update-preview",
]);
// `token-period` is left over from a retired screen.
export const durable = (key: string) => !VIEW.has(key) && key !== "token-period" && !key.startsWith("ask-agent:");

// Rust cannot read half of a surrogate pair.
const whole = (text: string) =>
  text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (c) => (c.length === 2 ? c : "\uFFFD"));

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

function put(map: Map<string, string>, key: string, value: string | null) {
  if (value === null) map.delete(key);
  else map.set(key, value);
}

export class Mirror implements Store {
  private values: Map<string, string>;
  private saved: Map<string, string>;
  private dirty = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private writing = false;
  private stamp: string;
  problem: Problem | null = null;

  constructor(
    private backend: Backend,
    opened: Snapshot,
    private told: { changed(): void; problem(): void },
  ) {
    this.stamp = opened.stamp;
    this.values = new Map(Object.entries(opened.entries));
    this.saved = new Map(this.values);
  }

  get length() { return this.values.size; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.change(whole(key), whole(String(value))); }
  removeItem(key: string) { this.change(key, null); }

  private change(key: string, value: string | null) {
    if (this.getItem(key) === value) return;
    put(this.values, key, value);
    this.dirty.add(key);
    void this.flush();
  }

  private tell(problem: Problem | null) {
    if (!problem && !this.problem) return;
    this.problem = problem;
    this.told.problem();
  }

  dismiss() {
    if (this.problem?.kind === "conflict") this.tell(null);
  }

  private after(work: () => Promise<void>) {
    this.queue = this.queue.then(work);
    return this.queue;
  }

  /** Writes what waits. After a failure it keeps waiting for the next try. */
  flush(): Promise<void> {
    if (this.writing) return this.queue;
    this.writing = true;
    return this.after(async () => {
      try {
        while (this.dirty.size) await this.write();
        if (this.problem?.kind === "failed") this.tell(null);
      } catch (error) {
        this.tell({ kind: "failed", reason: reason(error) });
      } finally {
        this.writing = false;
      }
    });
  }

  private async write() {
    const changes: Change[] = [...this.dirty]
      .map((key) => ({ key, expected: this.saved.get(key) ?? null, value: this.getItem(key) }))
      .filter((c) => c.expected !== c.value);
    this.dirty.clear();
    if (!changes.length) return;
    let done: Written;
    try {
      done = await this.backend<Written>({ op: "write", stamp: this.stamp, changes });
    } catch (error) {
      for (const { key } of changes) this.dirty.add(key);
      throw error;
    }
    this.stamp = done.stamp;
    for (const { key, value } of changes) put(this.saved, key, value);
    if (this.problem?.kind === "failed") this.tell(null);
    for (const key of done.conflicts) this.dirty.delete(key);
    if (done.entries) this.adopt(done.entries);
    if (done.conflicts.length) this.tell({ kind: "conflict" });
  }

  /** Takes in what another process wrote. */
  refresh(): Promise<void> {
    if (this.dirty.size || this.writing) return this.flush();
    return this.after(async () => {
      try {
        const now = await this.backend<Snapshot | null>({ op: "read", stamp: this.stamp });
        if (this.problem?.kind === "failed" && !this.dirty.size) this.tell(null);
        if (!now) return;
        this.stamp = now.stamp;
        this.adopt(now.entries);
      } catch (error) {
        this.tell({ kind: "failed", reason: reason(error) });
      }
    });
  }

  /** Removes a one-time value on disk first. `true` only for the one caller that got it. */
  async take(key: string, expected: string): Promise<boolean> {
    await this.flush();
    let taken = false;
    await this.after(async () => {
      if (this.getItem(key) !== expected || this.dirty.has(key)) return;
      try {
        taken = await this.backend<boolean>({ op: "take", key, expected });
      } catch (error) {
        this.tell({ kind: "failed", reason: reason(error) });
        return;
      }
      if (taken) {
        this.saved.delete(key);
        if (!this.dirty.has(key)) this.values.delete(key);
      }
    });
    if (!taken) await this.refresh();
    return taken;
  }

  private adopt(entries: Entries) {
    const before = this.saved;
    this.saved = new Map(Object.entries(entries));
    let changed = false;
    for (const key of new Set([...this.values.keys(), ...this.saved.keys()])) {
      const value = this.saved.get(key) ?? null;
      if (this.dirty.has(key)) {
        // Keep the base this edit was made on, so that Rust sees the conflict.
        put(this.saved, key, before.get(key) ?? null);
      } else if (this.getItem(key) !== value) {
        put(this.values, key, value);
        changed = true;
      }
    }
    if (changed) this.told.changed();
  }
}

/** Every durable value the webview still holds. Throws rather than leave some out. */
export function legacyEntries(store: Store): Entries {
  const found = new Map<string, string>();
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key === null || !durable(key)) continue;
    const value = store.getItem(key);
    if (value !== null) found.set(whole(key), whole(value));
  }
  return Object.fromEntries(found);
}

let mirror: Mirror | null = null;
const listeners = new Set<() => void>();
const announce = () => { for (const listener of listeners) listener(); };

/** Call before the app loads. The old values stay in the webview, unused. */
export async function openStorage(backend: Backend, legacy: Store = localStorage): Promise<Mirror> {
  const opened = await backend<Snapshot>({ op: "open", legacy: legacyEntries(legacy) });
  if (!opened || typeof opened.stamp !== "string" || !opened.entries || typeof opened.entries !== "object") {
    throw new Error("nikothine gave an unexpected answer.");
  }
  mirror = new Mirror(backend, opened, {
    changed: () => {
      window.dispatchEvent(new Event("storage"));
      window.dispatchEvent(new Event("library-changed"));
    },
    problem: announce,
  });
  announce();
  return mirror;
}

/** For tests. */
export function closeStorage() {
  mirror = null;
  announce();
}

export function watchStorage(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const storageProblem = () => mirror?.problem ?? null;
export const retryStorage = () => void mirror?.refresh();
export const dismissStorage = () => mirror?.dismiss();

export async function takeStored(key: string, expected: string): Promise<boolean> {
  if (mirror) return mirror.take(key, expected);
  if (localStorage.getItem(key) !== expected) return false;
  localStorage.removeItem(key);
  return true;
}

const now = (): Store => mirror ?? localStorage;

export const storage: Store = {
  get length() { return now().length; },
  key: (index) => now().key(index),
  getItem: (key) => now().getItem(key),
  setItem: (key, value) => now().setItem(key, value),
  removeItem: (key) => now().removeItem(key),
};

/** Don't reload the webview with unsaved edits in its mirror. */
export async function flushStorage(): Promise<boolean> {
  await mirror?.flush();
  return !mirror?.problem;
}

/** The language is local to the window, excluded from exports and sync. */
export function readLanguage(): string | null {
  try {
    return globalThis.window?.localStorage.getItem("language") ?? null;
  } catch {
    return null;
  }
}

export function saveLanguage(value: string) {
  if (value === "system") localStorage.removeItem("language");
  else localStorage.setItem("language", value);
}
