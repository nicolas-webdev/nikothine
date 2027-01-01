import { errorMessage } from "./engine-messages";
import { composing } from "./keyboard";
import { backendText, t } from "./i18n";
import { NativeShortcuts } from "./shortcuts-native";
import { useActivity } from "./activity";
import { remember, snapshot, type Snapshot } from "./insights";
import { type ComponentType, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAutoRefresh } from "./auto-refresh";
import { observeMachine, scanStamp } from "./machine-checks";
import { MachineContext, apiFor, desktop, selectMachine, useMachine } from "./api";
import { type Asks, useAsks } from "./ask";
import { ScreenBoundary } from "./boundary";
import { type CloudSync, useCloud } from "./cloud";
import { useConfetti } from "./confetti";
import { isIgnored } from "./ignored";
import { withIntent } from "./intent";
import { Inspector, useInspector } from "./inspector";
import { type Issue, canApply, personal, issues, scanChange, skillFindings } from "./issues";
import { MachineButton, MachinePicker, type SelectMachine, useReadings } from "./machine";
import { address } from "./machines";
import { actionable, afterUndo, place, showsLastChange } from "./nav";
import { SectionTabs, Sidebar } from "./nav-bar";
import { link, parse, replace, useRoute } from "./route";
import { Onboarding } from "./screens/onboarding";
import { useMonitor } from "./use-monitor";
import { Home, HomeSkeleton } from "./screens/home";
import { ShortcutsDialog, useScreenKeys } from "./shortcuts";
import { statusOf } from "./status";
import { Toolbar } from "./toolbar";
import type { Action, Destination, Fix, Instructions, Proposal, Receipt, Scan, Usage } from "./types";
import { useIgnored } from "./use-ignored";
import { useIntent } from "./use-intent";
import { Button, EmptyState, Icon, Skeleton, Title, Tool } from "./ui";
import { MovedNotice } from "./moved";
import { list, sentence } from "./words";
import { storage } from "./storage";

/** Each screen is its own file, so that the window opens without waiting for all of them. */
const waiting: (() => Promise<unknown>)[] = [];
function screen<P extends object>(load: () => Promise<ComponentType<P>>) {
  waiting.push(load);
  return lazy(() => load().then((found) => ({ default: found })));
}
const agentScreens = () => import("./screens/agents");
const repairScreens = () => import("./screens/repair");
const AgentPage = screen(() => agentScreens().then((m) => m.AgentPage));
const Agents = screen(() => agentScreens().then((m) => m.Agents));
const Discover = screen(() => import("./screens/discover").then((m) => m.Discover));
const InstructionsScreen = screen(() => import("./screens/instructions").then((m) => m.InstructionsScreen));
const CompareMachines = screen(() => import("./screens/compare").then((m) => m.CompareMachines));
const MachineScreen = screen(() => import("./screens/machine").then((m) => m.MachineScreen));
const ProjectSetup = screen(() => import("./screens/project-setup").then(m => m.ProjectSetup));
const Setup = screen(() => import("./screens/setup").then(m => m.Setup));
const Activity = screen(() => import("./screens/activity").then(m => m.Activity));
const Machines = screen(() => import("./screens/machines").then((m) => m.Machines));
const Library = screen(() => import("./screens/library").then((m) => m.Library));
const Monitoring = screen(() => import("./screens/monitor").then((m) => m.Monitoring));
const McpScreen = screen(() => import("./screens/mcp").then((m) => m.McpScreen));
const GatewayScreen = screen(() => import("./screens/gateway").then((m) => m.GatewayScreen));
const Profiles = screen(() => import("./screens/profiles").then((m) => m.Profiles));
const Repair = screen(() => repairScreens().then((m) => m.Repair));
const RepairPanes = screen(() => repairScreens().then((m) => m.RepairPanes));
const SettingsScreen = screen(() => import("./screens/settings").then((m) => m.SettingsScreen));
const SkillPage = screen(() => import("./screens/skill").then((m) => m.SkillPage));
const SyncScreen = screen(() => import("./screens/sync").then((m) => m.SyncScreen));
const Skills = screen(() => import("./screens/skills").then((m) => m.Skills));

/** `null` means not read yet, or not readable. The screens say so instead of showing 0. */
type Found = {
  readings: Snapshot[] | null;
  comparison: boolean;
  batchChanges: boolean;
  home: string;
  scan: Scan;
  instructions: Instructions | null;
  usage: Usage | null;
  fixes: Fix[];
  /** The newest first. */
  history: Receipt[];
};

export type Changes = {
  busy: boolean;
  error: string | null;
  apply(wanted: Issue[]): Promise<void>;
  repair(change: () => Promise<Receipt>): Promise<void>;
  undo(receipt: Receipt): Promise<void>;
  /** Changes one skill. Only a switch may go without the stamp of its preview. */
  make(action: Action, stamp: string | null): Promise<void>;
  /** Makes any other change to skills. Without a receipt there is nothing to undo. */
  perform(change: () => Promise<Receipt | null>): Promise<void>;
  /** Makes the changes that an agent proposed. */
  accept(issue: Issue, proposal: Proposal): Promise<void>;
  /** The repair you just made. */
  fresh: string | null;
  /** The change you just made to a skill. */
  last: Receipt | null;
  forget(): void;
};

export type Data = Found & {
  refresh(): Promise<void>;
  /** The open ones. */
  issues: Issue[];
  /** Those you do not want to see. */
  ignored: Issue[];
  /** Those that are there on purpose. */
  settled: Issue[];
  intent: ReturnType<typeof useIntent>;
  ignore(issue: Issue): void;
  heed(issue: Issue): void;
  changes: Changes;
  asks: Asks;
  cloud: CloudSync;
};

type Read = Found | { error: string } | null;

function useData() {
  const { api, destination } = useMachine();
  const generation = useRef(0);
  const previous = useRef<Set<string> | null>(null);
  const [delta, setDelta] = useState("");
  const [read, setRead] = useState<Read>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [at, setAt] = useState<Date | null>(null);
  const latest = useRef(read);
  latest.current = read;
  const load = useCallback(async (showDelta = true): Promise<Found | undefined> => {
    const request = ++generation.current;
    const stale = () => request !== generation.current;
    setBusy(true);
    const failures: string[] = [];
    try {
      const { home, scan, comparison, batch_changes: batchChanges } = await api.scan();
      if (stale()) return;
      const missed = (what: string) => () => {
        failures.push(what);
        return null;
      };
      const instructions = await api.instructions(null).catch(missed(t("instruction files")));
      if (stale()) return;
      const nothing = { fixes: [], history: [] };
      const repairs = (await api.repairs().catch(missed(t("repairs")))) ?? nothing;
      if (stale()) return;
      const readings = instructions && !scan.problems.length
        ? remember(JSON.stringify(["setup-v1", destination && address(destination), home]), snapshot(scan, instructions, Date.now()))
        : null;
      const first = { home, scan, comparison, batchChanges, instructions, readings, ...repairs };
      const findings = scan.problems.length ? null : skillFindings(scan);
      setDelta(showDelta && previous.current && findings ? scanChange(previous.current, findings) : "");
      previous.current = findings;
      // Keep a previous usage warning until that part of the new scan finishes.
      setFailed((old) => [...failures, ...old.filter((item) => item === t("use counts"))]);
      setAt(new Date());
      setRead((old) => ({ ...first, usage: old && "usage" in old ? old.usage : null }));
      const usage = await api.usage().catch(missed(t("use counts")));
      if (stale()) return;
      setFailed(failures);
      setRead({ ...first, usage });
      setBusy(false);
      return { ...first, usage };
    } catch (error) {
      if (stale()) return;
      setFailed([]);
      setRead({ error: errorMessage(error) });
    }
    setBusy(false);
  }, [api]);
  useEffect(() => {
    void load(false);
    return () => { generation.current++; };
  }, [load]);
  useEffect(() => {
    if (!delta || busy) return;
    const timer = window.setTimeout(() => setDelta(""), 6000);
    return () => window.clearTimeout(timer);
  }, [delta, busy]);
  /** Reads in the background. Screens keep what they have unless something changed. */
  const quiet = useCallback(async () => {
    const request = generation.current;
    const before = latest.current;
    try {
      const { home, scan, comparison, batch_changes: batchChanges } = await api.scan();
      const instructions = await api.instructions(null);
      const repairs = await api.repairs();
      if (request !== generation.current) return;
      const next = { home, scan, comparison, batchChanges, instructions, ...repairs };
      if (before && "scan" in before) {
        const same = (Object.keys(next) as (keyof typeof next)[]).every((k) => JSON.stringify(before[k]) === JSON.stringify(next[k]));
        if (same) return setAt(new Date());
      }
      const mine = ++generation.current;
      const usage = await api.usage().catch(() => null);
      if (mine !== generation.current) return;
      const readings = scan.problems.length ? null
        : remember(JSON.stringify(["setup-v1", destination && address(destination), home]), snapshot(scan, instructions, Date.now()));
      previous.current = scan.problems.length ? null : skillFindings(scan);
      setFailed(usage ? [] : [t("use counts")]);
      setAt(new Date());
      setRead({ ...next, readings, usage });
    } catch { /* The next read tries again. */ }
  }, [api]);
  return { read, failed, busy, at, load, quiet, delta, clearDelta: () => setDelta("") };
}

/** One change at a time, and then a new scan, so that the screens show what is on disk. */
function useChanges(load: (showDelta?: boolean) => Promise<Found | undefined>): Changes {
  const { api } = useMachine();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; hash: string } | null>(null);
  const [last, setLast] = useState<Receipt | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  type Outcome = { to?: string | undefined; error?: string | undefined; undone?: { receipt: Receipt; from: string } };
  const run = async (change: () => Promise<Outcome>) => {
    setBusy(true);
    setFailure(null);
    setLast(null);
    setFresh(null);
    const { to, error, undone } = await change().catch((e): Outcome => ({ error: errorMessage(e) }));
    // The bar at the bottom says what happened, so the note about the last read stays away.
    const now = await load(false);
    if (to) location.hash = link(["repair", to]);
    if (undone && location.hash === undone.from) {
      const { receipt, from } = undone;
      const exists = !!now && issues(now.scan, now.instructions, now.fixes).some((i) => i.key === receipt.fix);
      const next = afterUndo(parse(from).path, receipt.fix, personal(receipt), exists);
      if (next) replace(next);
    }
    setFailure(error ? { text: error, hash: location.hash } : null);
    setBusy(false);
  };
  const repair = (change: () => Promise<Receipt>) =>
    run(async () => {
      const { id } = await change();
      setFresh(id);
      return { to: id };
    });
  const perform = (change: () => Promise<Receipt | null>) =>
    run(async () => {
      setLast(await change());
      return {};
    });
  return {
    busy,
    // It belongs to the screen it happened on.
    error: failure?.hash === location.hash ? failure.text : null,
    apply: (wanted) =>
      run(async () => {
        // The last stop before the files: a repair that would replace what you keep never leaves the app.
        const fixes = wanted.filter(canApply).flatMap((i) => i.fix ?? []);
        const { made, failed } = await api.apply(fixes.map(({ id, stamp }) => ({ id, stamp })));
        const to = made.length === 1 ? made[0]!.id : undefined;
        setFresh(to ?? null);
        return { to, error: failed.join(". ") || undefined };
      }),
    undo: (receipt) =>
      run(async () => {
        const from = location.hash;
        await api.undo(receipt.id);
        return { undone: { receipt, from } };
      }),
    make: (action, stamp) => perform(() => api.change(action, stamp)),
    perform,
    repair,
    accept: (issue, { plan }) => repair(() => api.accept(issue.key, issue.title, plan.steps, plan.stamp)),
    fresh,
    last,
    forget: () => {
      setLast(null);
      setFailure(null);
    },
  };
}

const HIDDEN = "sidebar-hidden";

const local = await selectMachine(null);
const onboardingKey = "onboarding-dismissed";
const scanLocal = apiFor(local, () => {}).scan;

export function App() {
  const [dismissed, setDismissed] = useState(() => storage.getItem(onboardingKey) === "yes");
  if (dismissed) return <WorkspaceWindow />;

  const done = (href?: string) => {
    storage.setItem(onboardingKey, "yes");
    // Skipping keeps the link that opened the app.
    if (href || !parse(location.hash).path.length) replace(href ?? link([]));
    setDismissed(true);
  };
  return <Onboarding scan={scanLocal} onDone={done} />;
}

function WorkspaceWindow() {
  const [target, setTarget] = useState<{ session: number; destination: Destination | null }>({
    session: local, destination: null,
  });
  const [failure, setFailure] = useState<{ session: number; reason: string } | null>(null);
  const { session, destination } = target;
  const api = useMemo(() => apiFor(session, (reason) => {
    setFailure((before) => before?.session === session ? before : { session, reason });
  }), [session]);
  const monitor = useMonitor({ session, destination, api });
  const select: SelectMachine = async (next, compareWith) => {
    const session = await selectMachine(next);
    replace(compareWith ? link(["compare"], { from: compareWith }) : link([]));
    setTarget({ session, destination: next });
    setFailure(null);
  };
  return (
    <MachineContext.Provider key={session} value={{ session, destination, api }}>
      {failure?.session === session && destination ? (
        <Disconnected reason={failure.reason} target={destination} select={select} />
      ) : <Window select={select} monitor={monitor} />}
    </MachineContext.Provider>
  );
}

function Disconnected({ reason, target, select }: { reason: string; target: Destination; select: SelectMachine }) {
  const { api } = useMachine();
  useEffect(() => {
    void api.status({ mark: "unread", count: null, problems: t("SSH disconnected"), read: address(target) }).catch(() => {});
  }, [api, target]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async (next: Destination | null) => {
    setPending(true);
    try {
      await select(next);
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  };
  return (
    <main className="grid h-full place-items-center p-8">
      <h1 className="sr-only">{t("Disconnected from {target}", { target: address(target) })}</h1>
      <EmptyState
        art="error"
        title={t("Disconnected from {target}", { target: address(target) })}
        actions={
          <>
            <Button main disabled={pending} onClick={() => connect(target)}>{pending ? t("Connecting…") : t("Reconnect")}</Button>
            <Button disabled={pending} onClick={() => connect(null)}>{t("Return to this Mac")}</Button>
          </>
        }
      >
        {backendText(reason)}
        {error && <p role="alert" className="mt-2 text-blocked">{backendText(error)}</p>}
      </EmptyState>
    </main>
  );
}

function Window({ select, monitor }: { select: SelectMachine; monitor: ReturnType<typeof useMonitor> }) {
  const { api, destination } = useMachine();
  const [picker, setPicker] = useState(false);
  const choose = () => setPicker(true);
  const { read, failed, busy, at, load, quiet, delta, clearDelta } = useData();
  const readings = useReadings();
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  const { path, screen, name, title: pageTitle, page, needsAgents, alone } = place(route);
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { canDock, docked, toggle } = useInspector(screen);
  const changes = useChanges(load);
  const found = read && "scan" in read ? read : null;
  const asks = useAsks(found?.scan ?? null);
  const { ignored, ignore, heed, read: readIgnored, failed: ignoredFailed } = useIgnored();
  const cloud = useCloud(found?.scan ?? null, readIgnored);
  const intent = useIntent(found);
  const { skills } = intent.comparison;
  const all = useMemo(() => (found ? issues(found.scan, found.instructions, found.fixes).map((i) => withIntent(i, skills)) : []), [found, skills]);
  const [open, away, settled] = useMemo(() => {
    const rest = all.filter((i) => !i.settled);
    return [rest.filter((i) => !isIgnored(i, ignored)), rest.filter((i) => isIgnored(i, ignored)), all.filter((i) => i.settled)];
  }, [all, ignored]);
  useScreenKeys(actionable(open).length);
  // The scan, and not `found`, which changes again when the use counts arrive.
  const whole = !ignoredFailed && failed.length === 0 && !found?.scan.problems.length;
  useConfetti(found?.scan ?? null, actionable(open).length, whole);
  const proposing = open.some((i) => asks.of(i)?.state === "answered");
  useAutoRefresh(desktop && !destination, busy || changes.busy || asks.busy || proposing || cloud.busy, quiet);
  const data = found && { ...found, refresh: async () => { await load(false); }, issues: open, ignored: away, settled, intent, ignore, heed, changes, asks, cloud };
  useEffect(() => {
    // The old answer stays while a new one is on its way.
    if (busy && at) return;
    const status = statusOf(found && open, whole, at);
    if (destination) status.read = `${address(destination)} · ${status.read}`;
    void api.status(status).catch(() => {});
  }, [api, destination, busy, found, open, whole, at]);
  useActivity(data);
  const scanNow = found?.scan, readingsNow = found?.readings;
  useEffect(() => {
    if (scanNow && readingsNow) observeMachine(destination, scanStamp({ scan: scanNow, readings: readingsNow }));
  }, [destination, scanNow, readingsNow]);
  const shownHere = data !== null && (!needsAgents || data.scan.agents.length > 0);
  const repairing = screen === "repair" && shownHere;
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDDEN) === "yes");
  const hide = (now: boolean) => {
    setHidden(now);
    localStorage.setItem(HIDDEN, now ? "yes" : "no");
  };
  const [keys, setKeys] = useState(false);
  // The bar names the screen only once its own title has scrolled away.
  const [under, setUnder] = useState(false);
  // Once the window shows something, the other screens are fetched, so that a click never waits.
  const shown = found !== null;
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => void Promise.allSettled(waiting.map((load) => load())), 200);
    return () => window.clearTimeout(timer);
  }, [shown]);

  useEffect(() => {
    main.current?.scrollTo(0, 0);
    setUnder(false);
    document.title = `${pageTitle} · nikothine`;
  }, [screen, name, route.path[2], pageTitle]);
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (composing(event)) return;
      const typing = event.target instanceof Element && !!event.target.closest("input, textarea, select, [contenteditable='true']");
      if (event.metaKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        void load();
      } else if (event.metaKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        hide(!hidden);
      } else if (event.metaKey && event.key === ",") {
        event.preventDefault();
        location.hash = link(["settings"]);
      } else if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key === "?" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setKeys(true);
      }
    };
    const again = () => void load();
    window.addEventListener("keydown", pressed);
    // From the menu bar.
    window.addEventListener("read-again", again);
    return () => {
      window.removeEventListener("keydown", pressed);
      window.removeEventListener("read-again", again);
    };
  }, [load, hidden]);

  return (
    <div className="flex h-full">
      {picker && <MachinePicker select={select} asking={asks.busy} close={() => setPicker(false)} />}
      {keys && <ShortcutsDialog onClose={() => setKeys(false)} />}
      {!hidden && <Sidebar data={data} busy={busy} at={at} path={path} hide={() => hide(true)}
        readings={readings} choose={choose} docked={docked} search={() => search.current?.focus()} />}
      <div className={`my-1.5 mr-1.5 flex min-w-0 flex-1 gap-1.5 ${hidden ? "ml-1.5" : ""}`}>
        <div className="sheet relative flex min-w-0 flex-1 flex-col">
          <NativeShortcuts data={data} />
          <Toolbar data={data} busy={busy} load={load} show={hidden ? () => hide(false) : null}
            title={pageTitle} under={under && !repairing} search={search} docked={docked} inspect={canDock ? toggle : () => dialog.current?.showModal()}
            shortcuts={() => setKeys(true)}
            machine={hidden && <MachineButton placement="toolbar" open={choose} disabled={changes.busy} host={readings.resources?.hostname ?? null} />} />
          <SectionTabs data={data} path={path} />
          {ignoredFailed && found && (
            <p role="alert" className="px-6 pt-1 pb-2 text-limited">
              {t("Could not update ignored problems on this machine.")}{" "}
              <button className="text-accent underline-offset-2 hover:underline" onClick={readIgnored}>{t("Read again")}</button>
            </p>
          )}
          {["", "agents", "skills", "mcp", "instructions"].includes(screen) && <MovedNotice moved={found?.scan.moved} className="px-8 pt-1 pb-2" />}
          {failed.length > 0 && (
            <p role="status" className="px-6 pt-1 pb-2 text-limited">
              {t("Could not read the {items}.", { items: list(failed) })}
            </p>
          )}
          <main ref={main} onScroll={(event) => event.target === event.currentTarget && setUnder(event.currentTarget.scrollTop > 40)}
            className={`@container min-h-0 flex-1 ${repairing ? "" : "overflow-y-auto px-8 pt-3 pb-8"}`}>
            <div key={page} className="h-full">
              <ScreenBoundary key={page} title={pageTitle}>
              <Suspense fallback={<Skeleton />}>
              {screen === "machine" && <MachineScreen readings={readings} open={choose} busy={changes.busy} />}
              {screen === "machines" && <Machines select={select} held={changes.busy} asking={asks.busy} />}
              {screen === "project" && data && <ProjectSetup data={data} />}
              {screen === "setup" && data && <Setup data={data} />}
              {screen === "activity" && data && <Activity data={data} monitor={monitor} />}
              {screen === "monitoring" && <Monitoring data={data} monitor={monitor} />}
              {screen === "" && data && <Home {...data} />}
              {screen === "settings" && data && <SettingsScreen {...data} />}
              {screen === "agents" && !name && data && <Agents {...data} />}
              {screen === "gateway" && data && <GatewayScreen data={data} />}
              {screen === "library" && data && <Library data={data} />}
              {screen === "profiles" && data && <Profiles {...data} route={route} />}
              {!alone && read === null && (screen === "" ? <HomeSkeleton /> : <Skeleton />)}
              {!alone && read && "error" in read && (
                <>
                  <Title>{pageTitle}</Title>
                  <EmptyState
                    art="error"
                    title={t("Your agents could not be read")}
                    actions={<Button main icon="reload" onClick={() => void load()}>{t("Try again")}</Button>}
                  >
                    {t("The scan stopped before it could read {target}. {reason}", { target: destination ? address(destination) : t("this Mac"), reason: sentence(backendText(read.error)) })}
                  </EmptyState>
                </>
              )}
              {screen === "sync" && data && <SyncScreen data={data} choose={choose} select={select} />}
              {screen === "compare" && data && <CompareMachines data={data} choose={choose} select={select} from={route.query.get("from")} />}
              {needsAgents && data && data.scan.agents.length === 0 && (
                <>
                  <Title>{pageTitle}</Title>
                  <EmptyState
                    art="machine"
                    title={t("No coding agent found")}
                    actions={<Button main icon="reload" onClick={() => void load()}>{t("Look again")}</Button>}
                  >
                    {t("nikothine looks for Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx. Install one and start it once, then look again.")}
                  </EmptyState>
                </>
              )}
              {needsAgents && data && shownHere && <Screen data={data} />}
              </Suspense>
              </ScreenBoundary>
            </div>
          </main>
          {/* In the flow, so that it never covers the buttons of a screen. */}
          {delta && !busy && found && (!screen || screen === "repair" || screen === "skills") && (
            <div role="status" className="flex shrink-0 items-center gap-2 border-t border-rule px-8 py-1.5 text-[12px] leading-4 text-soft">
              <Icon name="info" className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{delta}</span>
              <button type="button" aria-label={t("Dismiss read status")} onClick={clearDelta} className="rounded-[5px] p-1 text-soft transition-colors hover:bg-hover hover:text-ink">
                <Icon name="close" className="size-3" />
              </button>
            </div>
          )}
          {showsLastChange(screen, changes, shownHere) && <LastChange changes={changes} />}
        </div>
        {repairing && <Suspense fallback={null}><RepairPanes {...data} route={route} /></Suspense>}
        {(docked || !canDock) && (
          <Inspector data={data} readings={readings} choose={choose} dialog={docked ? null : dialog} />
        )}
      </div>
    </div>
  );
}

function withPeriod(text: string) {
  return /[.!?。！？]$/.test(text) ? text : t("{text}.", { text });
}

/** Says what happened to a skill, with the way back. */
function LastChange({ changes }: { changes: Changes }) {
  const { last, error, busy } = changes;
  if (!last && !error) return null;
  return (
    <div
      role="status"
      className="pop-enter m-2.5 flex shrink-0 items-center gap-2.5 panel py-2 pr-2 pl-3.5 shadow-[var(--lifted-shadow)]"
    >
      <Icon
        name={last ? "checkCircle" : "warning"}
        className={`size-[18px] shrink-0 ${last ? "text-loaded" : "text-blocked"}`}
      />
      <p className="min-w-0 flex-1 text-[12px] leading-4">
        {last ? (
          <>
            <b className="block text-[13px] font-semibold">{backendText(last.title)}</b>
            <span className="text-soft">{t("Agents that are open now notice it in their next session.")}</span>
          </>
        ) : (
          <span className="text-blocked">{t("Nothing was changed: {error}", { error: withPeriod(backendText(error ?? "")) })}</span>
        )}
      </p>
      {last && (
        <Button size="sm" disabled={busy} onClick={() => changes.undo(last)}>
          {t("Undo")}
        </Button>
      )}
      <Tool icon="close" label={t("Dismiss")} onClick={changes.forget} />
    </div>
  );
}

function Screen({ data }: { data: Data }) {
  const route = useRoute();
  const [screen, name] = route.path;
  switch (screen) {
    case "discover":
      return <Discover data={data} route={route} />;
    case "skills":
      return name ? <SkillPage key={name} {...data} name={name} /> : <Skills {...data} route={route} />;
    case "repair":
      return <Repair {...data} route={route} />;
    case "mcp":
      return <McpScreen data={data} filter={name} />;
    case "instructions":
      return <InstructionsScreen {...data} route={route} />;
    case "agents":
      return name ? <AgentPage key={name} {...data} id={name} /> : null;
    default:
      return null;
  }
}
