import type { Api } from "./api";
import { type assignments, baselineFor, drift, itemKey, itemName, standing } from "./library";
import type { Delivery, Document, Edition, Hunk, Preview } from "./types";
import { AGENT } from "./words";
import { backendText, t } from "./i18n";

export type DiffEntry = { lines: Hunk[]; executable: boolean; removed: boolean };
export type Diff = Record<string, DiffEntry>;
export type Review = { document: Document; previous: string | null; diff: Diff };
/** `saved` is the stored baseline when the delivery starts from an earlier one. */
export type Plan = { delivery: Delivery; preview: Preview; digest: string; write: "install" | "update"; saved?: string | null };

export function failure(error: unknown): string {
  const text = typeof error === "string" ? error.trim() : error instanceof Error ? error.message : String(error ?? "").trim();
  return text ? backendText(text) : t("The library request failed without a message.");
}

/** Keep the exact fetched documents in memory through confirmation. */
export async function reviewUpdates(api: Api, entries: Edition[]) {
  const reviews: Review[] = [];
  const errors: string[] = [];
  for (const { item, digest, upstream } of entries) {
    if (!upstream) continue;
    try {
      const { repo, path } = upstream;
      const document = await api.library<Document>({ op: "fetch", repo, path });
      if (itemKey(item) !== itemKey(document.item)) throw new Error(t("Renamed on GitHub. Import as a new source."));
      const diff = await api.library<Diff>({ op: "diff", document });
      if (Object.keys(diff).length) reviews.push({ document, previous: digest, diff });
      else errors.push(t("{name} already matches the Library.", { name: itemName(item) }));
    } catch (error) {
      errors.push(`${itemName(item)} · ${failure(error)}`);
    }
  }
  return { reviews, errors };
}

export async function previewAssignments(api: Api, targets: ReturnType<typeof assignments>) {
  const plans: Plan[] = [];
  const skipped: string[] = [];
  const docs = new Map<string, Document>();
  const copies = await api.checkLibrary(targets.map(target => target.place));
  for (const [i, { place: { item, agent }, digest, ...baselines }] of targets.entries()) {
    const copy = copies[i];
    const baseline = baselineFor(baselines, copy);
    const state = drift(digest, baseline, copy);
    if (state === "Current") continue;
    const status = standing({ mode: "assigned", baseline }, copy, state);
    const name = `${itemName(item)} · ${AGENT[agent]}`;
    if (!status.write) {
      skipped.push(`${name} · ${status.label}`);
      continue;
    }
    try {
      const document = docs.get(itemKey(item)) ?? await api.library<Document>({ op: "read", item });
      if (itemKey(document.item) !== itemKey(item)) throw new Error(t("Source changed. Reopen the Library."));
      docs.set(itemKey(item), document);
      const delivery = { document, agent, baseline };
      plans.push({ delivery, preview: await api.previewLibrary(delivery), digest, write: status.write, saved: baselines.baseline });
    } catch (error) {
      skipped.push(`${name} · ${failure(error)}`);
    }
  }
  return { plans, skipped };
}
