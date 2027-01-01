import type { Deployment, Local, Part, Updated } from "./types";
import { t } from "./i18n";

type LocalTone = "neutral" | "loaded" | "limited";

// An app for a Mac with the other chip is downloaded only after confirmation.
const PENDING = "release:";
const pending = (id: string | null) => id?.startsWith(PENDING) ? id.slice(PENDING.length) : null;

export const build = (id: string | null) => {
  const next = pending(id);
  return next ? `v${next.split("+")[0]}` : id?.slice(0, 12) ?? t("None");
};

// Keep compatibility with plain versions from older installations.
const stamp = /^(\d+\.\d+\.\d+)\+git\.([0-9a-f]{12}|unknown)\.built\.(\d{4}-\d{2}-\d{2})\.(\d{1,12})$/;

export function versionLabel(version: string | null): string {
  const match = version?.match(stamp);
  return match
    ? t("{version} · commit {commit} · built {date} UTC", { version: match[1]!, commit: match[2]!, date: match[3]! })
    : version ?? t("version unknown");
}

/** `1.2.0` of a build stamp, for people who installed a release. */
export const releaseNumber = (version: string | null) => version?.match(stamp)?.[1] ?? version ?? t("unknown");

export function releaseLabel(version: string | null): string {
  const match = version?.match(stamp);
  return match ? t("Version {version} · {date}", { version: match[1]!, date: match[3]! })
    : version ? t("Version {version}", { version }) : t("Version unknown");
}

export const megabytes = (bytes: number) => `${Math.max(0.1, bytes / 1_000_000).toFixed(1)} MB`;

// Whether updates come from signed releases. The updater learns it and shares it here.
let released = false;
const watchers = new Set<() => void>();
export const onReleaseChannel = () => released;
export function setReleaseChannel(value: boolean) {
  if (released === value) return;
  released = value;
  for (const watcher of watchers) watcher();
}
export function watchReleaseChannel(watcher: () => void) {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** How Linux helpers reach this Mac on the release channel. */
export function helperNote(local: Local | null): string | null {
  if (!local) return null;
  return local.helpers.some((helper) => helper.path.includes(".app/Contents/Resources/helpers/"))
    ? t("Linux helpers for arm64 and x64 come with the app. Add a Linux machine in Sync → Manage machines, then choose Check and Review installation.")
    : t("To set up a Linux machine, run `nikothine update <host>`. It downloads the helper from the signed release.");
}

function release(version: string | null) {
  if (!version) return null;
  const match = version.match(stamp);
  const base = match?.[1] ?? version;
  if (!/^\d+\.\d+\.\d+$/.test(base)) return null;
  const parts = base.split(".").map(Number);
  if (!parts.every(Number.isSafeInteger)) return null;
  return { parts, built: match ? Number(match[4]) : null };
}

export function direction(from: string | null, to: string | null) {
  const before = release(from);
  const after = release(to);
  if (before && after) {
    for (const [index, value] of before.parts.entries()) {
      if (after.parts[index]! > value) return "Upgrade";
      if (after.parts[index]! < value) return "Downgrade";
    }
    if (before.built && after.built && before.built !== after.built) {
      return after.built > before.built ? "Newer build" : "Older build";
    }
  }
  return "Unknown direction";
}

/** A direction stays English in logic. This is how it reads. */
export function directionLabel(value: ReturnType<typeof direction>): string {
  const words = {
    "Upgrade": t("Upgrade"),
    "Downgrade": t("Downgrade"),
    "Newer build": t("Newer build"),
    "Older build": t("Older build"),
    "Unknown direction": t("Unknown direction"),
  };
  return words[value];
}

export function partOutdated(part: Part): boolean {
  return part.available !== null && part.installed !== part.available;
}

export type LocalUpdate = Omit<Part, "built"> & { label: string };

export function helperLabel(id: string): string {
  if (id === "linux-aarch64") return t("Linux aarch64 helper");
  if (id === "linux-x86_64") return t("Linux x86_64 helper");
  return id;
}

export const partLabel = (id: string) => id === "app" ? t("This Mac app") : id === "cli" ? t("This Mac CLI") : helperLabel(id);

/** Sent when an update or rollback changed builds on This Mac without reopening. */
export const LOCAL_CHANGED = "local-builds-changed";
/** Sent when a local build was installed, so the rollback offer is read again. */
export const LOCAL_DEPLOYED = "local-builds-deployed";

/** The local parts that a reviewed update changes, in display order. */
export function localUpdates(local: Local): LocalUpdate[] {
  const parts: Part[] = [
    { ...local, id: "app" }, ...(local.cli ? [local.cli] : []), ...local.helpers,
  ];
  return parts.filter(partOutdated).map(({ id, path, installed, available, version, available_version }) => ({
    id, path, installed, available, version, available_version,
    label: partLabel(id),
  }));
}

export function canUpdateLocal(local: Local | null): local is Local {
  return local !== null && localUpdates(local).length > 0;
}

/** The state of This Mac, across the app, CLI and Linux helpers. */
export function localState(local: Local): { text: string; tone: LocalTone } {
  const outdated = localUpdates(local).length > 0;
  if (outdated) return { text: t("Update available"), tone: "limited" };
  if (!local.installed) return { text: t("Not installed"), tone: "neutral" };
  if (!local.available && !local.cli?.available && !local.helpers.some((helper) => helper.available)) {
    return { text: t("No local build"), tone: "neutral" };
  }
  return { text: t("Up to date"), tone: "loaded" };
}

export function buildStatus(report: Updated): { text: string; tone: LocalTone } {
  if (!report.installed) return { text: t("Not installed"), tone: "neutral" };
  if (!report.available) return { text: t("No local build"), tone: "neutral" };
  if (report.installed === report.available) return { text: t("Up to date"), tone: "loaded" };
  return { text: t("Update available"), tone: "limited" };
}

/** Bulk updates skip a host with another installation that may take precedence. */
export function remoteUpdate(report: Updated): boolean {
  return !!report.available && !!report.installed && report.available !== report.installed && !report.other_copy;
}

const chip = (arch: string) => arch === "x86_64" ? "Intel" : arch === "arm64" || arch === "aarch64" ? t("Apple silicon") : null;

export function remoteVersion(local: Local | null, target: Updated) {
  const next = pending(target.available);
  if (next) return next;
  if (!local || !target.available) return null;
  const known = [local, ...local.helpers].find(part => part.available === target.available);
  if (known) return known.available_version;
  // The app kept for Macs with the other chip comes from the same release.
  return released && target.os === "Darwin" && chip(target.arch) && local.available_version?.match(stamp)
    ? local.available_version
    : null;
}

/** Where the build for a Mac with the other chip comes from, or why there is none. */
export function chipNote(report: Updated): string | null {
  const name = report.os === "Darwin" ? chip(report.arch) : null;
  if (!name) return null;
  if (pending(report.available)) {
    return t("The {chip} app for {host} is downloaded from the signed release when you confirm.", { chip: name, host: report.host });
  }
  if (!report.available && !released) {
    return t("This Mac has no {chip} build for {host}. Run the nikothine installer on that Mac instead.", { chip: name, host: report.host });
  }
  return null;
}

export type Plan =
  | { kind: "machines"; action: Deployment; targets: Updated[] }
  | { kind: "local"; report: Local }
  | { kind: "all"; report: Local | null; targets: Updated[] };

export function planFor(local: Local | null, reports: Iterable<Updated>): Plan | null {
  const localReport = canUpdateLocal(local) ? local : null;
  const updates = [...reports].filter(remoteUpdate);
  if (localReport && updates.length) return { kind: "all", report: localReport, targets: updates };
  if (localReport) return { kind: "local", report: localReport };
  if (updates.length) return { kind: "machines", action: "install", targets: updates };
  return null;
}

export const planLocal = (plan: Plan) =>
  plan.kind === "local" ? plan.report : plan.kind === "all" ? plan.report : null;

export const planRemotes = (plan: Plan) =>
  plan.kind === "machines"
    ? { action: plan.action, targets: plan.targets }
    : plan.kind === "all"
      ? { action: "install" as Deployment, targets: plan.targets }
      : null;

export function planNote(plan: Plan): string {
  if (plan.kind === "machines") {
    return t("Existing builds move to .nikothine-backups beside the installation. Agent settings stay in place. Open sessions keep their current build until reconnected.");
  }
  if (plan.kind === "local") {
    return t("Previous local builds move to .nikothine-backups beside each installation. Agent settings stay in place. nikothine quits and reopens only when the app itself changes.");
  }
  return t("Managed machines update first. This Mac updates last and quits to reopen only when the app itself changes. If a machine fails, This Mac is left unchanged. Previous builds move to .nikothine-backups beside each installation.");
}

export function confirmLabel(plan: Plan): string {
  if (plan.kind === "machines") {
    if (plan.action === "uninstall") return t("Confirm uninstall");
    if (plan.action === "rollback") return t("Confirm rollback");
  }
  return t("Confirm update");
}
