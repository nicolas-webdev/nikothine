import { IconTile } from "./tile";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { desktop } from "./api";
import { address } from "./machines";
import type { Deployment, Destination, Local, Updated } from "./types";
import {
  build,
  chipNote,
  canUpdateLocal,
  confirmLabel,
  direction,
  directionLabel,
  remoteVersion,
  versionLabel,
  localState,
  localUpdates,
  planFor,
  planLocal,
  planNote,
  planRemotes,
  remoteUpdate,
  type Plan,
  LOCAL_CHANGED, LOCAL_DEPLOYED,
  helperNote, onReleaseChannel, releaseLabel, watchReleaseChannel,
} from "./updates";

const useReleased = () => useSyncExternalStore(watchReleaseChannel, onReleaseChannel);
import { Badge, Button, Icon, Path } from "./ui";
import { backendText, rich, t } from "./i18n";

// Deploying multiple machines is one operation. The screen that started it
// can unmount while the next machine is still waiting its turn.
let deployment = "";
const deployListeners = new Set<() => void>();
function subscribeToDeployment(listener: () => void) {
  deployListeners.add(listener);
  return () => void deployListeners.delete(listener);
}
function setDeployment(label: string) {
  deployment = label;
  for (const notify of deployListeners) notify();
}
export const useDeployment = () => useSyncExternalStore(subscribeToDeployment, () => deployment);

export function useAppUpdates(targets: Destination[]) {
  const [local, setLocal] = useState<Local | null>(null);
  const [localError, setLocalError] = useState("");
  const [reports, setReports] = useState(new Map<string, Updated>());
  const [checking, setChecking] = useState("");
  const busy = useDeployment();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  /** When each machine last answered, by address. */
  const [checkedAt, setCheckedAt] = useState(new Map<string, Date>());
  const seen = (label: string) => setCheckedAt(old => new Map(old).set(label, new Date()));
  const targetsRef = useRef(targets);
  targetsRef.current = targets;
  const readGeneration = useRef(0);
  const started = useRef(false);

  const refresh = useCallback(async () => {
    if (!desktop) return;
    const list = targetsRef.current;
    const generation = ++readGeneration.current;
    setError("");
    setResult("");
    setPlan(null);
    setChecking("This Mac");
    try {
      const report = await invoke<Local>("inspect_local");
      if (readGeneration.current !== generation) return;
      setLocal(report);
      setLocalError("");
      void invoke("refresh_update_menu").catch(() => {});
    } catch (e) {
      if (readGeneration.current !== generation) return;
      setLocal(null);
      setLocalError(backendText(String(e)));
    }
    if (list.length) {
      setChecking(list.length === 1 ? address(list[0]!) : `${list.length} managed machines`);
    }
    const errors: string[] = [];
    await Promise.all(list.map(async item => {
      const label = address(item);
      try {
        const report = await invoke<Updated>("inspect_machine", { destination: item });
        if (readGeneration.current !== generation) return;
        setReports(old => new Map(old).set(label, report));
        seen(label);
      } catch (e) {
        if (readGeneration.current !== generation) return;
        errors.push(`${label}: ${backendText(String(e))}`);
        setReports(old => { const next = new Map(old); next.delete(label); return next; });
      }
    }));
    if (readGeneration.current !== generation) return;
    setError(errors.join(" "));
    setChecking("");
  }, []);

  useEffect(() => {
    if (!desktop || started.current) return;
    started.current = true;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!desktop) return;
    const check = () => void refresh();
    window.addEventListener("app-update", check);
    window.addEventListener(LOCAL_CHANGED, check);
    return () => {
      window.removeEventListener("app-update", check);
      window.removeEventListener(LOCAL_CHANGED, check);
    };
  }, [refresh]);

  async function checkOne(item: Destination) {
    const generation = ++readGeneration.current;
    setError("");
    setResult("");
    setPlan(null);
    const label = address(item);
    setChecking(label);
    try {
      const report = await invoke<Updated>("inspect_machine", { destination: item });
      if (readGeneration.current !== generation) return;
      setReports(old => new Map(old).set(label, report));
      seen(label);
    } catch (e) {
      if (readGeneration.current !== generation) return;
      setError(`${label}: ${backendText(String(e))}`);
      setReports(old => { const next = new Map(old); next.delete(label); return next; });
    }
    if (readGeneration.current === generation) setChecking("");
  }

  async function runRemotes(items: Updated[], action: Deployment) {
    const failed: string[] = [];
    const completed: string[] = [];
    for (const report of items) {
      const label = address(report);
      setDeployment(label);
      try {
        const after = await invoke<Updated>("deploy_machine", { preview: report, action });
        setReports(old => new Map(old).set(label, after));
        seen(label);
        completed.push(label);
      } catch (e) {
        failed.push(`${label}: ${backendText(String(e))}`);
        setReports(old => { const next = new Map(old); next.delete(label); return next; });
      }
    }
    return { failed, completed };
  }

  async function deploy(current: Plan) {
    const inspectionError = error;
    if (current.kind === "machines") {
      const { failed, completed } = await runRemotes(current.targets, current.action);
      setError([inspectionError, failed.join(" ")].filter(Boolean).join(" "));
      if (completed.length) {
        setResult(t("Verified on {machines}. Reconnect or reopen the app to use the changed build.", { machines: completed.join(t(", ")) }));
      }
      return;
    }
    if (current.kind === "all") {
      const { failed, completed } = await runRemotes(current.targets, "install");
      if (failed.length) {
        if (completed.length) setResult(t("Verified on {machines}.", { machines: completed.join(t(", ")) }));
        setError([inspectionError, t("{errors} This Mac was not updated.", { errors: failed.join(" ") })].filter(Boolean).join(" "));
        return;
      }
      if (completed.length) setResult(t("Verified on {machines}.", { machines: completed.join(t(", ")) }));
    }
    if (!current.report) {
      setError(inspectionError);
      return;
    }
    setDeployment("This Mac");
    try {
      const after = await invoke<Local>("deploy_local", { preview: current.report });
      setLocal(after);
      setLocalError("");
      void invoke("refresh_update_menu").catch(() => {});
      const appChanged = current.report.installed !== after.installed;
      if (!(appChanged && after.restart)) window.dispatchEvent(new Event(LOCAL_DEPLOYED));
      setResult((before) => (before ? `${before} ` : "") + (
        appChanged
          ? after.restart
            ? t("Updated This Mac. Reopening the app in the new version…")
            : t("Updated {path}. Open it to use the new version.", { path: after.path })
          : t("Updated local CLI and helpers.")),
      );
      setError(inspectionError);
    } catch (e) {
      setError([inspectionError, backendText(String(e))].filter(Boolean).join(" "));
      try {
        setLocal(await invoke<Local>("inspect_local"));
      } catch (readError) {
        setLocal(null);
        setLocalError(backendText(String(readError)));
      }
    }
  }

  async function confirmPlan() {
    if (!plan || deployment) return;
    const current = plan;
    readGeneration.current++;
    setChecking("");
    setPlan(null);
    setResult("");
    try {
      await deploy(current);
    } finally {
      setDeployment("");
    }
  }

  function reset() {
    readGeneration.current++;
    setChecking("");
    setPlan(null);
    setError("");
    setResult("");
    setReports(new Map());
  }

  return {
    local,
    localError,
    reports,
    checkedAt,
    checking,
    busy,
    error,
    result,
    plan,
    setPlan,
    refresh,
    checkOne,
    confirmPlan,
    reset,
  };
}

export function UpdateStatus({ busy, checking, error, result }: {
  busy: string;
  checking: string;
  error: string;
  result: string;
}) {
  if (!busy && !checking && !error && !result) return null;
  // `busy` and `checking` are also read as data, so they are worded only here.
  const many = checking.match(/^(\d+) managed machines$/);
  const shown = (name: string) => name === "This Mac" ? t("This Mac") : name;
  return (
    <>
      {(busy || checking) && (
        <div role="status" className="mb-3 flex items-center gap-2 panel px-3 py-2 text-[12px] leading-4">
          <Icon name="reload" className="spin-slow size-3.5 shrink-0 text-soft" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {busy
              ? rich("Working on {machine}…", { machine: <span className="font-medium text-ink">{shown(busy)}</span> })
              : rich("Checking {machine}…", { machine: <span className="font-medium text-ink">{many ? t("{count} managed machines", { count: many[1]! }) : shown(checking)}</span> })}
          </span>
        </div>
      )}
      {error && (
        <div role="alert" className="mb-3 flex items-start gap-2 rounded-[10px] border border-blocked/25 bg-removed px-3 py-2.5 text-[12px] leading-4 text-blocked">
          <Icon name="warning" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
        </div>
      )}
      {result && (
        <div role="status" className="mb-3 flex items-start gap-2 panel px-3 py-2.5 text-[12px] leading-4">
          <Icon name="checkCircle" className="mt-px size-4 shrink-0 text-loaded" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{result}</span>
        </div>
      )}
    </>
  );
}

export function AppUpdatesCard({ local, localError, reports, listCount, locked, checking, onUpdate, onCheck, updateLabel = t("Review updates"), alwaysUpdate, secondary }: {
  local: Local | null;
  localError: string;
  reports: Map<string, Updated>;
  listCount: number;
  locked: boolean;
  checking?: boolean;
  onUpdate(plan: Plan | null): void;
  onCheck?: () => void;
  updateLabel?: string;
  alwaysUpdate?: boolean;
  /** A quieter look below the main updater. */
  secondary?: boolean;
}) {
  const released = useReleased();
  const updates = [...reports.values()].filter(remoteUpdate);
  const localReport = canUpdateLocal(local) ? local : null;
  const localItems = local ? localUpdates(local) : [];
  const hasUpdates = !!localReport || updates.length > 0;
  const checked = reports.size;
  const localLabels = localItems.map(part => part.label);
  const join = (first: string, last: string) => t("{first} and {last}", { first, last });
  const localText = localLabels.length > 1
    ? join(localLabels.slice(0, -1).join(t(", ")), localLabels[localLabels.length - 1]!)
    : localLabels[0];
  const parts = [
    ...(localReport ? [localText || t("This Mac")] : []),
    ...(updates.length ? [updates.length === 1
      ? t("{count} managed machine", { count: updates.length })
      : t("{count} managed machines", { count: updates.length })] : []),
  ];
  const targetsText = parts.length > 1 ? join(parts[0]!, parts[1]!) : parts[0] ?? "";
  const summary = hasUpdates
    ? released ? t("A newer version is ready to copy to {targets}.", { targets: targetsText }) : t("Different builds are available for {targets}.", { targets: targetsText })
    : !local ? released ? t("Checking installed versions…") : t("Checking installed builds…")
      : checked < listCount ? t("Some managed machines haven’t been checked.")
      : released ? t("Nothing to copy to other machines.") : t("No eligible changes found.");
  const state = local ? localState(local) : null;
  const badge = hasUpdates
    ? { text: t("Update available"), tone: "limited" as const }
    : localError ? { text: t("Check failed"), tone: "limited" as const }
    : state ?? { text: t("Checking…"), tone: "neutral" as const };
  const plan = planFor(local, reports.values());
  const missing = [...reports.values()].filter(r => !r.available).map(chipNote).filter(Boolean);
  return (
    <section
      aria-label={t("App updates")}
      className={secondary ? "overflow-hidden rounded-[12px] border border-rule" : "card overflow-hidden"}
    >
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-3 px-4 ${secondary ? "py-3" : "py-3.5 sm:px-5"}`}>
        <IconTile icon={hasUpdates ? "download" : local ? "checkCircle" : "reload"} size={secondary ? "sm" : "md"} tone={secondary ? "quiet" : hasUpdates ? "amber" : local ? "green" : "quiet"} />
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className={secondary ? "text-[13px] leading-5 font-semibold" : "text-[15px] leading-5 font-semibold"}>{secondary ? released ? t("Other machines") : t("Local builds and other machines") : t("App updates")}</h2>
            <Badge tone={secondary ? "neutral" : badge.tone}>{badge.text}</Badge>
          </div>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">
            {localError || summary}
          </p>
          {local && [local, ...(local.cli ? [local.cli] : [])].map(part => (
            <p key={part.path} className="mt-1 text-[12px] leading-4 text-soft [overflow-wrap:anywhere]">
              {part === local ? t("App") : "CLI"} · {part.installed ? `${released ? releaseLabel(part.version) : versionLabel(part.version)} · ${build(part.installed)}` : t("Not installed")}
            </p>
          ))}
          {released && local && <p className="mt-1 text-[12px] leading-4 text-soft">{helperNote(local)}</p>}
          {missing.map(note => <p key={note} className="mt-1 text-[12px] leading-4 text-soft [overflow-wrap:anywhere]">{note}</p>)}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onCheck && (
            <Button size={secondary ? "sm" : "md"} variant={secondary ? "ghost" : undefined} disabled={locked || checking} onClick={onCheck}>{secondary ? t("Check again") : t("Check for updates")}</Button>
          )}
          {(hasUpdates || alwaysUpdate) && (
            <Button main={!secondary} size={secondary ? "sm" : "md"} icon="download" disabled={locked || checking || !plan} onClick={() => onUpdate(plan)}>
              {updateLabel}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

export function UpdatePreview({ plan, local, onCancel, onConfirm }: {
  local: Local | null;
  plan: Plan;
  onCancel(): void;
  onConfirm(): void;
}) {
  const localPlan = planLocal(plan);
  const remotes = planRemotes(plan);
  const changes = [
    ...(localPlan ? localUpdates(localPlan) : []),
    ...(remotes?.action === "install" ? remotes.targets.map(r => ({
      ...r, available_version: remoteVersion(local, r),
    })) : []),
  ].filter(part => part.installed);
  const directions = changes.map(part => direction(part.version, part.available_version));
  const older = directions.some(d => d === "Older build" || d === "Downgrade");
  const uncertain = directions.includes("Unknown direction");
  return (
    <section className="card overflow-hidden" role="region" aria-label={t("Installation preview")}>
      <header className="flex items-center gap-3 px-4 py-3 sm:px-5">
        <IconTile icon="download" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] leading-5 font-semibold">{t("Review changes")}</h2>
          <p className="text-[13px] leading-[18px] text-soft">{t("Nothing changes until you confirm.")}</p>
        </div>
      </header>
      <ul className="divide-y divide-rule">
        {localPlan && localUpdates(localPlan).map(part => (
          <li key={part.id} className="px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{part.label}</p>
              <p className="shrink-0 text-[12px] leading-4 tabular-nums text-soft">
                {build(part.installed)} <span aria-hidden>→</span>
                <span className="sr-only">{t(" to ")}</span>{" "}
                <span className="font-medium text-ink">{build(part.available)}</span>
              </p>
            </div>
            <BuildChange installed={part.installed} from={part.version} to={part.available_version} />
            <p className="mt-1 text-[13px] leading-[18px] text-soft"><Path>{part.path}</Path></p>
          </li>
        ))}
        {remotes?.targets.map(r => (
          <li key={address(r)} className="px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 font-medium [overflow-wrap:anywhere]">{heading(remotes.action, r)}</p>
              <p className="shrink-0 text-[12px] leading-4 tabular-nums text-soft">
                {build(r.installed)} <span aria-hidden>→</span>
                <span className="sr-only">{t(" to ")}</span>{" "}
                <span className="font-medium text-ink">{build(target(remotes.action, r))}</span>
              </p>
            </div>
            {remotes.action === "install" && (
              <BuildChange installed={r.installed} from={r.version} to={remoteVersion(local, r)} />
            )}
            <p className="mt-1 text-[13px] leading-[18px] text-soft"><Path>{r.path}</Path></p>
            {remotes.action === "install" && chipNote(r) && (
              <p className="mt-1 text-[13px] leading-[18px] text-soft">{chipNote(r)}</p>
            )}
          </li>
        ))}
      </ul>
      <p className="px-4 py-3 text-[13px] leading-[18px] text-soft sm:px-5">{planNote(plan)}</p>
      {(older || uncertain) && (
        <p role="alert" className="px-4 text-[13px] text-limited sm:px-5">
          {older ? t("This would install an older build. Choose a newer source or use a separate rollback.")
            : t("Some versions can’t be compared. These replacements may install an older build.")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-5">
        <Button onClick={onCancel}>{t("Cancel")}</Button>
        <Button
          main={remotes?.action !== "uninstall"}
          variant={remotes?.action === "uninstall" ? "danger" : undefined}
          disabled={older}
          onClick={onConfirm}
        >
          {uncertain ? t("Confirm replacement") : confirmLabel(plan)}
        </Button>
      </div>
    </section>
  );
}

function BuildChange({ installed, from, to }: { installed: string | null; from: string | null; to: string | null }) {
  const label = useReleased() ? releaseLabel : versionLabel;
  return (
    <p className="mt-1 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">
      {installed ? `${directionLabel(direction(from, to))} · ${label(from)} → ` : t("Install · ")}{label(to)}
    </p>
  );
}

function heading(action: Deployment, report: Updated): string {
  const machine = { machine: address(report) };
  if (action === "rollback") return t("Roll back on {machine}", machine);
  if (action === "uninstall") return t("Uninstall on {machine}", machine);
  return report.installed ? t("Update on {machine}", machine) : t("Install on {machine}", machine);
}

function target(action: Deployment, report: Updated): string | null {
  return action === "install" ? report.available : action === "rollback" ? report.backup : null;
}
