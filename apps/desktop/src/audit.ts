import { useEffect, useState } from "react";
import type { Api } from "./api";
import type { CopyAudit, Risk, Scan, Skill, Warning } from "./types";

/** Warnings by the folder of a copy. A copy without an entry has none that nikothine knows. */
export type Found = Map<string, Warning[]>;

export type Audit = { state: "waiting" } | { state: "reading" } | { state: "read"; found: Found } | { state: "failed"; error: string };

export function byCopy(audits: CopyAudit[]): Found {
  return new Map(audits.filter((a) => a.warnings.length > 0).map((a) => [a.copy, a.warnings]));
}

/** The copies of a skill, each once, in the order the agents list them. */
export function copiesOf(skill: Skill): string[] {
  return [...new Set(skill.cells.flatMap((c) => c.entries.flatMap((e) => e.copy ?? [])))];
}

export function warningsOf(skill: Skill, found: Found): Warning[] {
  return copiesOf(skill).flatMap((copy) => found.get(copy) ?? []);
}

/** The worst risk among the warnings, or `null` without any. */
export function worst(warnings: Warning[]): Risk | null {
  if (warnings.some((w) => w.risk === "danger")) return "danger";
  return warnings.length > 0 ? "caution" : null;
}

// One check for each scan, shared by the screens that want it.
let last: { api: Api; scan: Scan; answer: Promise<Found> } | null = null;

function ask(api: Api, scan: Scan): Promise<Found> {
  if (last?.api !== api || last.scan !== scan) {
    const answer = api.audit().then(byCopy);
    last = { api, scan, answer };
    // A failed check may work next time.
    answer.catch(() => {
      if (last?.answer === answer) last = null;
    });
  }
  return last.answer;
}

/** Reads the safety check once `wanted` is true, or at once when it was already read for this scan. */
export function useAudit(api: Api, scan: Scan, wanted: boolean): [Audit, () => void] {
  const ready = last?.api === api && last.scan === scan;
  const [audit, setAudit] = useState<Audit>({ state: "waiting" });
  const [tries, again] = useState(0);
  const start = wanted || ready || tries > 0;
  useEffect(() => {
    if (!start) {
      setAudit({ state: "waiting" });
      return;
    }
    let live = true;
    setAudit({ state: "reading" });
    ask(api, scan).then(
      (found) => live && setAudit({ state: "read", found }),
      (error) => live && setAudit({ state: "failed", error: String(error).replace(/^\s*error:\s*/i, "").replace(/\.\s*$/, "") }),
    );
    return () => {
      live = false;
    };
  }, [api, scan, start, tries]);
  return [audit, () => again((n) => n + 1)];
}
