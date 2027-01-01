import { useEffect, useMemo } from "react";
import { useMachine } from "./api";
import { OUT_OF_SYNC } from "./intent";
import { libraryExclusions } from "./kept";
import { address } from "./machines";
import { agentComparison, stillKept } from "./sync";
import type { Fix, Scan } from "./types";
import { useKept, useLibraryRevision } from "./use-kept";

const NOTHING: Scan = { agents: [], unsupported: [], skills: [], copies: [], servers: [], problems: [] };

/** What differs between the agents of this machine, and what of that is on purpose. Home, Sync and Repair share it. */
export function useIntent(found: { scan: Scan; fixes: Fix[] } | null) {
  const { destination } = useMachine();
  const scan = found?.scan ?? NOTHING;
  const differing = found?.fixes.find((fix) => fix.id === OUT_OF_SYNC);
  // The Library names its machines the same way, so its exclusions count here too.
  const host = destination ? address(destination) : "This Mac";
  const keeping = useKept(host);
  const { kept, save } = keeping;
  const revision = useLibraryRevision();
  const comparison = useMemo(
    () => agentComparison(scan, differing?.skills ?? [], { excluded: (skill) => libraryExclusions(host, skill), kept, versions: differing?.versions }),
    [scan, differing, host, kept, revision],
  );
  useEffect(() => {
    const left = stillKept(kept, comparison, scan);
    if (left !== kept) save(left);
  }, [kept, comparison, scan]);
  return { comparison, keeping };
}
