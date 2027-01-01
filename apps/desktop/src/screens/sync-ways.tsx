import { useMemo } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { OUT_OF_SYNC } from "../intent";
import { type Check, machineStatus, scanStamp, useMachineChecks } from "../machine-checks";
import { syncPeers } from "../machines";
import { link } from "../route";
import { githubStatus } from "../sync";
import { plural } from "../words";
import { t } from "../i18n";

export type SyncTab = "agents" | "github" | "machines";

export function useSyncOverview(data: Data) {
  const { issues, intent, cloud } = data;
  const { destination } = useMachine();
  const fix = issues.find((issue) => issue.key === OUT_OF_SYNC);
  const peers = syncPeers(destination);
  const stamp = useMemo(() => scanStamp(data), [data.scan, data.readings]);
  const checks = useMachineChecks(destination, peers, stamp);
  const github = githubStatus(cloud, !!destination);
  // With something on purpose in it, the repair sends you to each skill, and so does Sync.
  return { ...intent, peers, checks, stamp, github, pendingGitHub: !destination && !!cloud.waiting, connectionError: !destination && !!cloud.error, repair: fix?.held ? undefined : fix?.key };
}

/**
 * One quiet line with the state of each way to sync. The tabs above the page switch between them.
 * Opening a link never applies a change.
 */
export function SyncWays({ overview, active }: {
  overview: Pick<ReturnType<typeof useSyncOverview>, "comparison" | "peers" | "github" | "connectionError"> & { checks?: (Check | undefined)[]; pendingGitHub?: boolean }; active?: SyncTab;
}) {
  const { comparison, peers, github } = overview;
  const last = machineStatus(overview.checks ?? []);
  const ways: { id: SyncTab; title: string; status: string; warn: boolean }[] = [
    { id: "agents", title: t("Between agents"), status: comparison.status, warn: comparison.changed > 0 },
    { id: "github", title: t("GitHub"), status: github, warn: overview.connectionError || !!overview.pendingGitHub },
    { id: "machines", title: t("Machines"), status: last?.status ?? (peers.length ? plural(peers.length, "other machine") : t("No saved machines")), warn: !!last?.needs },
  ];
  return (
    <div className="-mt-3 text-[12px] leading-[18px] text-soft">
      <ul aria-label={t("Sync status")} className="flex flex-wrap gap-x-5 gap-y-1">
        {ways.map(({ id, title, status, warn }) => {
          const body = (
            <>
              <span className="font-medium text-ink">{t("{title}:", { title })}</span>{" "}
              <span className={`tabular-nums ${warn ? "text-limited" : ""}`}>{status}</span>
            </>
          );
          return (
            <li key={id} className="min-w-0">
              {active === id ? body : (
                <a href={link(id === "agents" ? ["sync"] : ["sync", id])} className="rounded-[4px] hover:underline">{body}</a>
              )}
            </li>
          );
        })}
      </ul>
      {comparison.changed > 0 && (
        <p className="mt-1 text-limited">{comparison.changed === 1
          ? t("{differences} you kept has changed.", { differences: plural(comparison.changed, "difference") })
          : t("{differences} you kept have changed.", { differences: plural(comparison.changed, "difference") })}</p>
      )}
    </div>
  );
}
