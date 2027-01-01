import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { desktop, useMachine } from "./api";
import { Dialog } from "./dialog";
import { IconTile } from "./tile";
import { Badge, Button, Icon, Path } from "./ui";
import { LOCAL_CHANGED, LOCAL_DEPLOYED, direction, helperLabel, megabytes, partLabel, releaseLabel, releaseNumber, setReleaseChannel, versionLabel } from "./updates";

/** The newest signed release. Present only on the release channel. */
export type ReleaseInfo = { version: string; date: string; notes_url: string; size: number; adds_cli?: string | null };

export type UpdateCheck = {
  state: "up_to_date" | "available" | "ahead";
  current: string | null;
  dirty: boolean;
  latest: string;
  repository: string;
  branch: string;
  /** Why replacing the installed build needs an extra confirmation. */
  guards: string[];
  /** The user rolled back from this commit. It is not announced. */
  skipped?: boolean;
  /** Linux helpers on this Mac that installing would rebuild. */
  helpers?: string[];
  release?: ReleaseInfo;
};

type RollbackPart = { id: string; path: string; version: string | null; previous: string | null };
export type Rollback = { id: string; parts: RollbackPart[]; restart: boolean };
export type RolledBack = { version: string | null; app: string; app_changed: boolean; parts: RollbackPart[]; restart: boolean };

const STAGES = {
  fetch: "Fetching the source",
  checkout: "Checking out the reviewed commit",
  dependencies: "Installing dependencies",
  build_cli: "Building the command-line tool",
  build_app: "Building the app",
  build_helpers: "Building the Linux helpers",
  verify: "Verifying the build",
  install: "Installing",
  done: "Updated",
  download: "Downloading",
  verify_download: "Verifying the download",
} as const;
export type UpdateStage = keyof typeof STAGES;
const DOWNLOAD_STEPS: UpdateStage[] = ["download", "verify_download", "install"];
const STEPS = (Object.keys(STAGES) as UpdateStage[]).filter((s) => s !== "done" && s !== "download" && s !== "verify_download");
const MAC_ONLY: UpdateStage[] = ["dependencies", "build_cli", "build_app", "verify"];

function steps(target: UpdateCheck | null, stage: UpdateStage) {
  if (target?.release || stage === "download" || stage === "verify_download") return DOWNLOAD_STEPS;
  const helpers = stage === "build_helpers" || !!target?.helpers?.length;
  const only = target?.state === "up_to_date";
  return STEPS.filter((s) => (s !== "build_helpers" || helpers) && !(only && MAC_ONLY.includes(s)));
}

type Status = {
  current: { version: string | null; dirty: boolean; log: string; channel?: "release" | "source" };
  check: UpdateCheck | null;
  stage: UpdateStage | null;
  rollback?: Rollback | null;
  reopen?: boolean;
};

export type Installed = {
  commit: string;
  version: string;
  app: string;
  cli: string;
  app_updated: boolean;
  cli_updated: boolean;
  helpers_updated?: string[];
  helpers_skipped?: string | null;
  restart: boolean;
  log: string;
};

type Store = {
  /** Updates come from signed releases. */
  released: boolean;
  version: string | null;
  dirty: boolean;
  log: string;
  check: UpdateCheck | null;
  checking: boolean;
  checkError: string;
  stage: UpdateStage | null;
  error: string;
  done: Installed | null;
  /** What the running or last update was for. */
  target: UpdateCheck | null;
  rollback: Rollback | null;
  rolling: boolean;
  rolled: RolledBack | null;
  /** The replaced app waits for the user to reopen it. */
  reopen: boolean;
  reopening: boolean;
};

export const CHECK_EVERY = 4 * 60 * 60 * 1000;
const EMPTY: Store = { released: false, version: null, dirty: false, log: "", check: null, checking: false, checkError: "", stage: null, error: "", done: null, target: null, rollback: null, rolling: false, rolled: null, reopen: false, reopening: false };

const busyNow = () => !!store.stage || store.rolling || store.reopen || store.reopening;

// One store for the window, so a check or an update outlives the screen that started it.
let store = EMPTY;
let generation = 0;
let pending: Promise<void> | null = null;
let loud = false;
let timer: number | undefined;
let reviewing = 0;
const listeners = new Set<() => void>();

function set(change: Partial<Store>) {
  store = { ...store, ...change };
  for (const listener of listeners) listener();
}

const isCheck = (value: unknown): value is UpdateCheck => {
  const c = value as UpdateCheck | null;
  return !!c && typeof c.latest === "string" && typeof c.state === "string" && Array.isArray(c.guards);
};

async function readStatus(): Promise<Status | null> {
  try {
    const status = await invoke<Status>("self_update_status");
    return status?.current && typeof status.current.log === "string" ? status : null;
  } catch {
    return null;
  }
}

async function loadStatus() {
  const mine = generation;
  const status = await readStatus();
  if (!status || mine !== generation) return;
  const { version, dirty, log } = status.current;
  const rollback = status.rollback && Array.isArray(status.rollback.parts) && status.rollback.parts.length ? status.rollback : null;
  const released = status.current.channel === "release" || !!status.check?.release;
  setReleaseChannel(released);
  set({ released, version, dirty, log, rollback, reopen: !!status.reopen, ...(!store.check && !store.stage && isCheck(status.check) ? { check: status.check } : {}) });
}

function check(visible: boolean): Promise<void> {
  if (busyNow()) return Promise.resolve();
  if (visible) {
    loud = true;
    set({ checking: true, checkError: "" });
  }
  if (pending) return pending;
  const mine = generation;
  pending = (async () => {
    try {
      const found = await invoke<UpdateCheck>("self_update_check");
      if (!isCheck(found)) throw "The update check gave an unexpected answer.";
      if (mine !== generation) return;
      setReleaseChannel(!!found.release);
      set({ released: !!found.release, check: found, version: found.current, dirty: found.dirty, checkError: "" });
    } catch (e) {
      if (mine === generation && loud) set({ checkError: String(e) });
    } finally {
      if (mine === generation) {
        pending = null;
        loud = false;
        set({ checking: false });
      }
    }
  })();
  return pending;
}

function checkNow() {
  if (busyNow()) return;
  set({ error: "", done: null, rolled: null });
  void check(true);
}

async function install(reviewed: UpdateCheck, force: boolean) {
  if (busyNow()) return;
  const mine = generation;
  set({ stage: reviewed.release ? "download" : "fetch", error: "", checkError: "", done: null, rolled: null, target: reviewed });
  const poll = window.setInterval(async () => {
    const status = await readStatus();
    if (mine === generation && store.stage && status?.stage && status.stage in STAGES) set({ stage: status.stage });
  }, 1000);
  try {
    // A check in flight would hold the lock.
    await pending;
    const done = await invoke<Installed>("self_update_install", { commit: reviewed.latest, force });
    if (mine !== generation) return;
    const waits = done.restart && !!done.helpers_skipped;
    set({ stage: null, done, check: null, version: done.version, dirty: false, reopen: waits, reopening: done.restart && !waits, rollback: null });
    if (!done.restart) changed();
  } catch (e) {
    if (mine !== generation) return;
    set({ stage: null, error: String(e), check: null });
    void loadStatus();
    void check(false);
  } finally {
    window.clearInterval(poll);
  }
}

function changed() {
  void loadStatus();
  window.dispatchEvent(new Event(LOCAL_CHANGED));
}

const deployed = () => {
  if (!busyNow()) void loadStatus();
};

async function rollBack(reviewed: Rollback) {
  if (busyNow()) return;
  const mine = generation;
  set({ rolling: true, error: "", checkError: "", done: null, rolled: null, target: null });
  try {
    await pending;
    const rolled = await invoke<RolledBack>("self_update_rollback", { id: reviewed.id });
    if (mine !== generation) return;
    set({ rolling: false, rolled, check: null, rollback: null, version: rolled.version, reopening: rolled.restart });
    if (!rolled.restart) changed();
  } catch (e) {
    if (mine !== generation) return;
    set({ rolling: false, error: String(e), check: null });
    void loadStatus();
  }
  void check(false);
}

async function reopen() {
  if (store.reopening) return;
  const mine = generation;
  set({ reopening: true });
  try {
    await invoke("self_update_restart");
  } catch (e) {
    if (mine === generation) set({ reopening: false, error: String(e) });
  }
}

/** Checks now and every few hours, also while the sidebar is hidden. */
function start() {
  if (timer !== undefined) return;
  timer = window.setInterval(() => {
    if (!reviewing) void check(false);
  }, CHECK_EVERY);
  window.addEventListener("check-for-updates", checkNow);
  window.addEventListener(LOCAL_DEPLOYED, deployed);
  void loadStatus();
  void check(false);
}

// The sidebar may be hidden at launch.
if (desktop && import.meta.env.MODE !== "test") start();

export function resetSelfUpdate() {
  generation++;
  window.clearInterval(timer);
  window.removeEventListener("check-for-updates", checkNow);
  window.removeEventListener(LOCAL_DEPLOYED, deployed);
  timer = undefined;
  pending = null;
  loud = false;
  reviewing = 0;
  store = EMPTY;
  setReleaseChannel(false);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function useSelfUpdate() {
  useEffect(start, []);
  return useSyncExternalStore(subscribe, () => store);
}

const short = (commit: string) => commit.slice(0, 12);
const label = (now: Store, version: string | null) => now.released ? releaseLabel(version) : versionLabel(version);

function Notes({ release }: { release: ReleaseInfo }) {
  const [error, setError] = useState("");
  const open = async () => {
    setError("");
    try {
      await invoke("self_update_notes");
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <>
      <a href={release.notes_url} title={release.notes_url} className="text-accent hover:underline" onClick={(e) => { e.preventDefault(); void open(); }}>Release notes</a>
      {error && <span role="alert" className="block cursor-text text-blocked select-text [overflow-wrap:anywhere]">{error}</span>}
    </>
  );
}

function Progress({ stage, target }: { stage: UpdateStage; target: UpdateCheck | null }) {
  const STEPS = steps(target, stage);
  const at = stage === "done" ? STEPS.length : Math.max(0, STEPS.indexOf(stage));
  return (
    <div role="status" className="text-[13px] leading-[18px]">
      <p className="flex items-center gap-2 font-medium">
        <Icon name="reload" className="spin-slow size-3.5 text-accent" />
        {stage === "download" && target?.release ? `Downloading nikothine ${target.release.version}` : STAGES[stage]}…
        <span className="ml-auto text-[12px] font-normal text-soft tabular-nums">Step {Math.min(at + 1, STEPS.length)} of {STEPS.length}</span>
      </p>
      <div aria-hidden className="mt-2 h-1 overflow-hidden rounded-full bg-chosen">
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${((at + 0.5) / STEPS.length) * 100}%` }} />
      </div>
      <p className="mt-2 text-[12px] leading-4 text-soft">{STEPS === DOWNLOAD_STEPS
        ? "nikothine checks the signature and contents before it installs anything. You can keep working meanwhile."
        : "Building can take several minutes. You can keep using nikothine meanwhile."}</p>
    </div>
  );
}

function Failure({ error, log }: { error: string; log: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-[10px] border border-blocked/25 bg-removed px-3 py-2.5 text-[12px] leading-4 text-blocked">
      <Icon name="warning" className="mt-px size-4" />
      <div className="min-w-0 flex-1 cursor-text select-text [overflow-wrap:anywhere]">
        <p>{error}</p>
        {log && <p className="mt-1 text-ink/80">Log: <Path>{log}</Path></p>}
      </div>
    </div>
  );
}

function Reopen() {
  const now = useSyncExternalStore(subscribe, () => store);
  return <Button main icon="reload" disabled={now.reopening} onClick={() => void reopen()}>{now.reopening ? "Reopening…" : "Reopen now"}</Button>;
}

function Finished({ done }: { done: Installed }) {
  const waits = done.restart && !!done.helpers_skipped;
  return (
    <div className="space-y-3">
      <p role="status" className="flex items-start gap-2 text-[13px] leading-[18px]">
        <Icon name="checkCircle" className="mt-px size-4 text-loaded" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {waits ? "Updated. Reopen nikothine to use the new version."
            : done.restart ? "Updated. Reopening nikothine in the new version…"
            : done.app_updated ? `Updated. Open ${done.app} to use the new version.`
            : done.cli_updated ? "Updated the command-line tool."
            : "Updated the Linux helpers."}
        </span>
      </p>
      {done.helpers_skipped && (
        <div role="alert" className="flex items-start gap-2 rounded-[10px] bg-limited/10 px-3 py-2.5 text-[12px] leading-4">
          <Icon name="warning" className="mt-px size-4 text-limited" />
          <p className="min-w-0 flex-1 cursor-text select-text [overflow-wrap:anywhere]">{done.helpers_skipped}</p>
        </div>
      )}
      {waits && <Reopen />}
    </div>
  );
}

const installable = (c: UpdateCheck | null): c is UpdateCheck =>
  !!c && (c.state === "available" || (c.state === "up_to_date" && !!c.helpers?.length));

function Review({ reviewed: first, onClose, onStart, resumed = false }: { reviewed: UpdateCheck; onClose(): void; onStart?(): void; resumed?: boolean }) {
  const now = useSyncExternalStore(subscribe, () => store);
  const frame = useRef<HTMLDialogElement>(null);
  const [reviewed, setReviewed] = useState(first);
  const [replace, setReplace] = useState(false);
  const [started, setStarted] = useState(resumed);
  useEffect(() => {
    reviewing++;
    return () => void reviewing--;
  }, []);
  const guarded = reviewed.guards.length > 0;
  const stale = !started && now.check?.latest !== reviewed.latest;
  const ready = !started && !stale && !now.stage && (!guarded || replace);
  const retry = started && !!now.error && installable(now.check) ? now.check : null;
  const helpers = reviewed.helpers ?? [];
  const only = reviewed.state === "up_to_date";
  const release = reviewed.release;
  const what = release ? "version" : "commit";
  return (
    <Dialog
      frame={frame}
      local
      title={started ? "Updating nikothine" : only ? "Update Linux helpers?" : reviewed.skipped ? `Install this ${what} again?` : release ? `Update to nikothine ${release.version}?` : "Update nikothine?"}
      tile={<IconTile icon="download" />}
      note={started ? (now.stage ? "You can close this. The update continues." : "") : release ? "Your previous version is kept as a backup." : "Your previous build is kept as a backup."}
      cancelLabel={started ? "Close" : "Cancel"}
      confirm={retry ? "Try again" : guarded ? "Replace and update" : reviewed.skipped ? "Install again" : "Update now"}
      destructive={guarded && !retry}
      onConfirm={retry ? () => {
        setReviewed(retry);
        setReplace(false);
        setStarted(false);
      } : ready ? () => {
        setStarted(true);
        void install(reviewed, (guarded && replace) || !!reviewed.skipped);
        onStart?.();
      } : null}
      onClose={onClose}
    >
      {started ? (
        <div className="space-y-3">
          {now.stage && <Progress stage={now.stage} target={now.target} />}
          {now.error && <Failure error={now.error} log={now.log} />}
          {now.done && <Finished done={now.done} />}
        </div>
      ) : (
        <div className="space-y-3 text-[13px] leading-[18px]">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5">
            <dt className="text-soft">Installed</dt>
            <dd className="[overflow-wrap:anywhere]">{release ? releaseLabel(reviewed.current) : versionLabel(reviewed.current)}{reviewed.dirty && " · uncommitted changes"}</dd>
            <dt className="text-soft">New</dt>
            <dd className="font-medium [overflow-wrap:anywhere]">{release ? `Version ${release.version} · ${release.date.slice(0, 10)}` : `commit ${short(reviewed.latest)} on ${reviewed.branch}`}</dd>
            {release && <>
              <dt className="text-soft">Changes</dt>
              <dd><Notes release={release} /></dd>
              <dt className="text-soft">Download</dt>
              <dd className="tabular-nums">{megabytes(release.size)}</dd>
            </>}
            <dt className="text-soft">From</dt>
            <dd><Path>{reviewed.repository}</Path></dd>
            {helpers.length > 0 && <>
              <dt className="text-soft">Helpers</dt>
              <dd>{helpers.map(helperLabel).join(", ")}</dd>
            </>}
            {release?.adds_cli && <>
              <dt className="text-soft">Adds</dt>
              <dd>Command-line tool at <Path>{release.adds_cli}</Path></dd>
            </>}
          </dl>
          {reviewed.skipped && <p className="text-limited">You rolled back from this {what}.</p>}
          <p className="text-soft">
            {release
              ? only ? "nikothine downloads only the Linux helpers of this release. The app and the command-line tool stay as they are. Other machines are not changed."
                : `nikothine downloads this signed release, verifies it, installs the app${helpers.length ? ", the command-line tool and the Linux helpers kept here" : " and the command-line tool"}, and reopens. Other machines are not changed.`
              : only ? "nikothine builds only the Linux helpers from this commit. The app and the command-line tool stay as they are. Other machines are not changed."
              : `nikothine builds this commit on this Mac, installs the app${helpers.length ? ", the command-line tool and the Linux helpers kept here" : " and the command-line tool"}, and reopens. Other machines are not changed.`}
          </p>
          {guarded && (
            <div role="alert" className="rounded-[10px] bg-limited/10 px-3 py-2.5">
              {reviewed.guards.map((guard) => <p key={guard} className="text-limited">{guard}</p>)}
              <p className="mt-1 text-soft">Updating removes that work from the installed build. It stays only in the backup.</p>
              <label className="mt-2 flex items-center gap-2 font-medium">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                Replace this build anyway
              </label>
            </div>
          )}
          {stale && <p role="alert" className="text-limited">The available update changed. Close this and review it again.</p>}
        </div>
      )}
    </Dialog>
  );
}

/** Offers the newest build of nikothine from its source repository. */
export function UpdateNotice() {
  const { destination } = useMachine();
  return desktop && !destination ? <Notice /> : null;
}

function Notice() {
  const now = useSelfUpdate();
  const [review, setReview] = useState<{ check: UpdateCheck; resumed: boolean } | null>(null);
  const available = now.check?.state === "available" && !now.check.skipped ? now.check : null;
  // A running or failed update, or one waiting to reopen, stays reachable here.
  const waiting = now.reopen && !!now.done;
  const ongoing = now.stage || now.error || waiting ? now.target : null;
  const open = () => {
    if (ongoing) setReview({ check: ongoing, resumed: true });
    else if (available) setReview({ check: available, resumed: false });
  };
  return (
    <>
      {(ongoing || available) && (
        <button
          type="button"
          onClick={open}
          className="flex min-h-8 w-full items-center gap-2.5 rounded-[8px] bg-added px-2.5 text-left text-[13px] font-medium text-accent hover:brightness-95"
        >
          <Icon name={now.stage ? "reload" : ongoing ? "warning" : "download"} className={`size-[17px] ${now.stage ? "spin-slow" : ""}`} />
          {now.stage ? "Updating…" : waiting && ongoing ? "Reopen to finish" : ongoing ? "Update failed" : available?.release ? `Update to ${available.release.version}` : "Update available"}
        </button>
      )}
      {review && <Review reviewed={review.check} resumed={review.resumed} onClose={() => setReview(null)} />}
    </>
  );
}

export function LatestUpdate() {
  const { destination } = useMachine();
  return desktop && !destination ? <Latest /> : null;
}

function releaseSummary(found: UpdateCheck, release: ReleaseInfo) {
  const next = release.version;
  if (found.state === "up_to_date") {
    return `This is the latest version.${found.helpers?.length ? " Linux helpers on this Mac are from an older version." : ""}`;
  }
  if (found.state === "available" && found.skipped) return `You rolled back from ${next}. nikothine will tell you when a newer version is out.`;
  if (found.state === "ahead") return `This version is newer than the latest release (${next}). nikothine never downgrades.`;
  return `nikothine ${next} is available.`;
}

function summary(now: Store) {
  const { check: found } = now;
  if (now.checking && !found) return "Checking for updates…";
  if (found?.release) return releaseSummary(found, found.release);
  if (!found && now.released && !now.checkError) return "Check for a newer version of nikothine.";
  if (!found) return now.checkError ? "Could not check for updates." : "Check for a newer build from the source repository.";
  if (found.state === "up_to_date") {
    const late = found.helpers?.length ? " Linux helpers on this Mac are from an older build." : "";
    return `This is the latest commit on ${found.branch}.${late}`;
  }
  if (found.state === "available" && found.skipped) return `You rolled back from commit ${short(found.latest)}. nikothine will tell you when ${found.branch} has a newer one.`;
  if (found.state === "ahead") return `This build is newer than ${found.branch} (${short(found.latest)}). nikothine never downgrades.`;
  return `Commit ${short(found.latest)} is available on ${found.branch}.`;
}

function RollbackReview({ reviewed, onClose }: { reviewed: Rollback; onClose(): void }) {
  const now = useSyncExternalStore(subscribe, () => store);
  const frame = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    reviewing++;
    return () => void reviewing--;
  }, []);
  const stale = now.rollback?.id !== reviewed.id;
  const ready = !stale && !now.stage && !now.rolling;
  const back = reviewed.parts.some((part) => !["Upgrade", "Newer build"].includes(direction(part.version, part.previous)));
  return (
    <Dialog
      frame={frame}
      local
      title="Roll back nikothine?"
      tile={<IconTile icon="back" tone="amber" />}
      note="Nothing changes until you confirm."
      confirm="Confirm rollback"
      destructive
      onConfirm={ready ? () => {
        void rollBack(reviewed);
        onClose();
      } : null}
      onClose={onClose}
    >
      <div className="space-y-3 text-[13px] leading-[18px]">
        <ul className="space-y-3">
          {reviewed.parts.map((part) => (
            <li key={part.id} className="[overflow-wrap:anywhere]">
              <p className="font-medium">{partLabel(part.id)} <span className="font-normal text-soft">· {direction(part.version, part.previous)}</span></p>
              <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
                <dt className="text-soft">Now</dt>
                <dd>{label(now, part.version)}</dd>
                <dt className="text-soft">After</dt>
                <dd className="font-medium">{label(now, part.previous)}</dd>
                <dt className="text-soft">Where</dt>
                <dd><Path>{part.path}</Path></dd>
              </dl>
            </li>
          ))}
        </ul>
        <p className="text-soft">
          The current {now.released ? "version" : "build"} becomes the backup, so you can switch back.
          {back && ` nikothine won't remind you about this ${now.released ? "version" : "commit"} again.`}
          {reviewed.restart && " nikothine quits and reopens."} Other machines and agent settings are not changed.
        </p>
        {stale && <p role="alert" className="text-limited">The installation changed. Close this and review it again.</p>}
      </div>
    </Dialog>
  );
}

function Latest() {
  const now = useSelfUpdate();
  const [review, setReview] = useState<UpdateCheck | null>(null);
  const [undo, setUndo] = useState<Rollback | null>(null);
  useEffect(() => {
    if (store.log && !busyNow()) void loadStatus();
    void check(true);
  }, []);
  const found = now.check;
  const offered = found?.state === "available" && !found.skipped;
  const available = installable(found) ? found : null;
  const busy = now.checking || !!now.stage || now.rolling || now.reopen || now.reopening;
  const action = found?.state === "up_to_date" && available ? "Update Linux helpers" : found?.skipped ? "Install again…" : found?.release && available ? `Update to ${found.release.version}` : "Update to latest";
  return (
    <section aria-label="Latest version" className="card mb-6 overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
        <IconTile icon={offered ? "download" : found?.state === "up_to_date" ? "checkCircle" : "reload"} tone={found || now.done ? "green" : "quiet"} />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-[15px] leading-5 font-semibold">nikothine on this Mac</h3>
            {offered && <Badge tone="accent">Update available</Badge>}
            {found?.skipped && <Badge>Rolled back</Badge>}
            {found?.state === "up_to_date" && <Badge tone="loaded">Up to date</Badge>}
            {found?.state === "ahead" && <Badge>Newer than {found.release ? "latest release" : found.branch}</Badge>}
            {now.dirty && <Badge tone="limited">Uncommitted changes</Badge>}
          </div>
          <p className="mt-0.5 text-[13px] leading-[18px] [overflow-wrap:anywhere]">{label(now, now.version)}</p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
            {now.done ? now.released ? `Now on version ${releaseNumber(now.done.version)}.` : `Now on commit ${short(now.done.commit)}.` : summary(now)}
            {!now.done && found?.release && found.state === "available" && <> <Notes release={found.release} /></>}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {now.rollback && <Button icon="back" disabled={busy} onClick={() => setUndo(now.rollback)}>Roll back…</Button>}
          <Button disabled={busy} onClick={checkNow}>{now.checking ? "Checking…" : "Check for updates"}</Button>
          <Button main={offered || !available} icon="download" disabled={busy || !available} onClick={() => setReview(available)}>{action}</Button>
        </div>
      </div>
      {(now.stage || now.error || now.checkError || now.done || now.rolling || now.rolled || now.reopen) && (
        <div className="space-y-3 px-4 py-3 sm:px-5">
          {now.rolling && (
            <p role="status" className="flex items-center gap-2 text-[13px] leading-[18px] font-medium">
              <Icon name="reload" className="spin-slow size-3.5 text-accent" />Rolling back…
            </p>
          )}
          {now.rolled && (
            <p role="status" className="flex items-start gap-2 text-[13px] leading-[18px]">
              <Icon name="checkCircle" className="mt-px size-4 text-loaded" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {now.rolled.restart ? "Rolled back. Reopening nikothine in the restored version…"
                  : now.rolled.app_changed ? `Rolled back. Open ${now.rolled.app} to use the restored version.`
                  : "Rolled back."}
              </span>
            </p>
          )}
          {now.reopen && !now.done && (
            <div className="flex flex-wrap items-center gap-3 text-[13px] leading-[18px]">
              <p className="min-w-0 flex-1">An update is installed. Reopen nikothine to use it.</p>
              <Reopen />
            </div>
          )}
          {now.stage && <Progress stage={now.stage} target={now.target} />}
          {now.error && <Failure error={now.error} log={now.target ? now.log : ""} />}
          {now.checkError && <Failure error={now.checkError} log="" />}
          {now.done && <Finished done={now.done} />}
        </div>
      )}
      {review && <Review reviewed={review} onClose={() => setReview(null)} onStart={() => setReview(null)} />}
      {undo && <RollbackReview reviewed={undo} onClose={() => setUndo(null)} />}
    </section>
  );
}
