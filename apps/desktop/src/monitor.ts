import { t } from "./i18n";
import { type assignments, baselineFor, drift, itemName } from "./library";
import type { SkillChoice } from "./kept";
import type { Health, Wanted } from "./types";
import { AGENT } from "./words";

export function parseApproval(raw: string | null): Wanted | null {
  try {
    const v: unknown = JSON.parse(raw ?? "null");
    if (v && typeof v === "object" && "id" in v && typeof v.id === "string" &&
      "stamp" in v && typeof v.stamp === "string" && /^[a-f0-9]{64}$/.test(v.stamp)) {
      return { id: v.id, stamp: v.stamp };
    }
  } catch { return null; }
  return null;
}

export const FINDINGS = t("Check Activity → Problems for skill or instruction problems.");

/** `drift` answers in fixed words that are also compared. Only their display is translated. */
const DRIFT: Record<string, string> = {
  Unknown: t("Unknown"),
  "Protected or unavailable": t("Protected or unavailable"),
  Missing: t("Missing"),
  "Update available": t("Update available"),
  "Local edits": t("Local edits"),
};

export function report(health: Health, wanted: ReturnType<typeof assignments>) {
  const details: string[] = [];
  const keys = [...health.findings];
  wanted.forEach(({ place, digest, ...baselines }, i) => {
    const state = drift(digest, baselineFor(baselines, health.copies[i]), health.copies[i]);
    if (state === "Current") return;
    const agent = AGENT[place.agent];
    details.push(`${agent} · ${itemName(place.item)} · ${DRIFT[state] ?? state}`);
    const name = place.item.kind === "instructions" ? "Shared instructions" : place.item.name;
    keys.push(`${agent} · ${name} · ${state}`);
  });
  if (health.incomplete) {
    details.push(t("Some agent files could not be read."));
    keys.push("Some agent files could not be read.");
  }
  if (health.findings.length) {
    details.push(FINDINGS);
    // Keep the original key when a screen or its translation is renamed.
    keys.push("Check Repair for skill or instruction problems.");
  }
  return { details, keys };
}

export function needsAlert(previous: string[] | undefined, next: string[]) {
  return next.some(key => !previous?.includes(key));
}

/** Compare locally even for SSH checks. No choice or exclusion goes to the helper. */
export async function respectChoices(health: Health, choices: Record<string, SkillChoice>): Promise<Health> {
  const differences = health.differences;
  if (health.incomplete || !differences || !globalThis.crypto?.subtle) return health;
  const byHash = new Map(await Promise.all(Object.entries(choices).map(async ([name, choice]) => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(name));
    return [Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join(""), choice] as const;
  })));
  const findings = health.findings.filter(key => {
    const evidence = differences[key];
    if (!evidence) return true;
    const [digest, cells] = evidence;
    const choice = byHash.get(digest);
    if (!choice || !cells.length) return true;
    const included = cells.filter(([agent]) => !choice.excluded.includes(agent));
    const versions = new Set(included.flatMap(([, , version]) => version ? version.split(",") : []));
    if (included.length < cells.length && versions.size < 2) return false;
    return !choice.seen.length || included.some(([agent, has, version]) => {
      const old = choice.seen.find(s => s.agent === agent);
      return !old || old.has !== has || (old.version ?? "") !== version;
    });
  });
  return { ...health, findings };
}
