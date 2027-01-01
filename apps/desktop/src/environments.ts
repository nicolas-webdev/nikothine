import { invoke } from "@tauri-apps/api/core";
import type { Api } from "./api";
import { assignments, baselineFor, drift, itemKey, itemName } from "./library";
import { keptStore, libraryExclusions, parseKept } from "./kept";
import { address } from "./machines";
import { chooseSwitches, planSwitches, serverSlots, type Choice } from "./server-sets";
import type { AgentId, Destination, Document, Edition, Environment, HomeScan, Preview, Profile, Receipt, Request, Scan } from "./types";
import { AGENT } from "./words";
import { storage } from "./storage";
import { t } from "./i18n";

/** The drift states that stop a copy. The values themselves are identifiers. */
const STANDING = {
  Unknown: t("Unknown"), "Protected or unavailable": t("Protected or unavailable"), "Local edits": t("Local edits"),
};

export type SkillSetting = { agent: AgentId; skill: string; on: boolean };
export type Setup = {
  name: string; source: string; at: number;
  skills: SkillSetting[]; servers: Choice[]; masters: Edition[];
};

export const setupsKey = "named-setups-v1";
export function capture(scan: Scan) {
  const skills = scan.skills.flatMap(({ name, cells }) => cells.flatMap(({ agent, entries, switch: flag }) =>
    !entries.length || flag.state === "none" ? [] : [{ agent, skill: name, on: flag.state === "on" }]));
  return { skills, servers: chooseSwitches([], serverSlots(scan), "current") };
}

export function mirror(scan: Scan, source: AgentId, agents: AgentId[]) {
  const current = capture(scan);
  const skills = current.skills.filter(s => s.agent === source).flatMap(s =>
    agents.map(agent => ({ ...s, agent })));
  const servers = current.servers.filter(s => s.agent === source).flatMap(s =>
    agents.map(agent => ({ ...s, agent })));
  return { skills, servers };
}

export function profileSkills(profile: Profile, agents: AgentId[]) {
  return profile.skills.flatMap(skill => agents.map(agent => ({ agent, skill, on: true })));
}

/** Agents that this machine lacks but that the chosen source or the other machines can reach. */
export function elsewhere(local: AgentId[], source: { agent: AgentId }[], hosts: string[], masters: Edition[], any: boolean): AgentId[] {
  const named = new Set<AgentId>([...source.map(s => s.agent), ...hosts.flatMap(h => assignments(h, masters).map(a => a.place.agent))]);
  return (Object.keys(AGENT) as AgentId[]).filter(id => !local.includes(id) && (any || named.has(id)));
}

export function switches(scan: Scan, host: string, saved: Setup, agents: AgentId[]) {
  if (scan.problems.length) throw new Error(t("Resolve the incomplete scan before reviewing changes."));
  const skipped: string[] = [];
  const held = parseKept(storage.getItem(keptStore(host)));
  const skills: Environment["skills"] = [];
  for (const pick of saved.skills) {
    const { agent, skill, on } = pick;
    if (!agents.includes(agent)) continue;
    const cell = scan.skills.find(s => s.name === skill)?.cells.find(c => c.agent === agent);
    const label = AGENT[agent] + " · " + skill;
    if (!cell?.entries.length) skipped.push(t("{item} · missing", { item: label }));
    else if (cell.switch.state === "none") skipped.push(t("{item} · read only", { item: label }));
    else if ((cell.switch.state === "on") !== on) {
      if (libraryExclusions(host, skill).includes(agent) || held.some(h => h.kind === "skill" && h.name === skill)) skipped.push(t("{item} · kept separate", { item: label }));
      else skills.push({ do: "switch", ...pick });
    }
  }
  const slots = serverSlots(scan);
  const plan = planSwitches(slots, saved.servers.filter(s => agents.includes(s.agent)));
  for (const item of plan.unavailable) skipped.push(AGENT[item.agent] + " · " + item.name + " · " + item.reason);
  const servers = plan.actions.filter(action => {
    if (!held.some(h => h.kind === "server" && h.name.toLowerCase() === action.name.toLowerCase())) return true;
    skipped.push(t("{item} · kept separate", { item: AGENT[action.agent] + " · " + action.name }));
    return false;
  });
  return { skills, servers, skipped };
}

export type Target = {
  host: string; scan: Scan; check: Api["checkLibrary"];
  preview: Api["previewEnvironment"]; apply: Api["applyEnvironment"];
};

export async function remoteTarget(session: number, destination: Destination): Promise<Target> {
  const ask = <T>(request: Request, command = "setup_peer") => invoke<T>(command, { session, destination, request });
  const { scan, environments } = await ask<HomeScan>({ op: "scan" });
  if (!environments) throw new Error(t("Update nikothine on {machine} before applying a snapshot there.", { machine: address(destination) }));
  return {
    host: address(destination), scan,
    check: places => ask({ op: "library_check", places }, "read_peer"),
    preview: setup => ask<Preview>({ op: "preview_environment", setup }),
    apply: (setup, stamp) => ask<Receipt>({ op: "apply_environment", setup, stamp }),
  };
}

export type Review = {
  target: Target; setup: Environment; preview: Preview | null; skipped: string[];
  assignments: ReturnType<typeof assignments>;
};

export async function prepare(api: Api, target: Target, saved: Setup, agents: AgentId[]): Promise<Review> {
  const { host, scan } = target;
  const { skills, servers, skipped } = switches(scan, host, saved, agents);
  const setup: Environment = { skills, servers, copies: [] };
  const held = parseKept(storage.getItem(keptStore(host)));
  const wanted = assignments(host, saved.masters).filter(({ place }) => {
    if (!agents.includes(place.agent)) return false;
    const item = place.item;
    if (item.kind === "skill" && held.some(h => h.kind === "skill" && h.name === item.name)) {
      skipped.push(t("{item} · kept separate", { item: AGENT[place.agent] + " · " + item.name }));
      return false;
    }
    return true;
  });
  const actual = wanted.length ? await target.check(wanted.map(a => a.place)) : [];
  const incoming: typeof wanted = [];
  // A snapshot remembers which Library version it saw, not its contents.
  const masters = wanted.length ? await api.library<Edition[]>({ op: "list" }) : [];
  const latest = new Map(masters.map(m => [itemKey(m.item), m.digest]));
  for (const [i, entry] of wanted.entries()) {
    const { place: { item, agent }, digest } = entry;
    const baseline = baselineFor(entry, actual[i]);
    const state = drift(digest, baseline, actual[i]);
    if (state === "Current") continue;
    const now = latest.get(itemKey(item));
    if (now !== digest) {
      const label = AGENT[agent] + " · " + itemName(item);
      skipped.push(now === undefined
        ? t("{item} · no longer in the Library", { item: label })
        : t("{item} · the Library version changed after this snapshot was saved, and snapshots keep no files. Update it from the Library.", { item: label }));
      continue;
    }
    if (state !== "Missing" && state !== "Update available") {
      skipped.push(AGENT[agent] + " · " + itemName(item) + " · " + STANDING[state]);
      continue;
    }
    const document = await api.library<Document>({ op: "read", item });
    setup.copies.push({ document, agent, baseline });
    incoming.push(entry);
  }
  const preview = skills.length || servers.length || incoming.length ? await target.preview(setup) : null;
  return { target, setup, preview, skipped, assignments: incoming };
}

export async function verifyMasters(api: Api, reviews: Review[]) {
  if (!reviews.some(r => r.assignments.length)) return;
  const current = await api.library<Edition[]>({ op: "list" });
  for (const review of reviews) {
    const valid = assignments(review.target.host, current);
    const held = parseKept(storage.getItem(keptStore(review.target.host)));
    for (const { place, digest, baseline } of review.assignments) {
      const item = place.item;
      if (item.kind === "skill" && held.some(h => h.kind === "skill" && h.name === item.name))
        throw new Error("A skill is now kept separate. Review again.");
      if (!valid.some(v => v.place.agent === place.agent && itemKey(v.place.item) === itemKey(place.item)
          && v.digest === digest && v.baseline === baseline)) throw new Error("An assignment or Library version has changed. Review again.");
    }
  }
}

/** Whether a review of the Library alone could change anything on this machine. */
export async function libraryBehind(host: string, check: Api["checkLibrary"], masters: Edition[], agents: AgentId[]) {
  const wanted = assignments(host, masters).filter(({ place }) => agents.includes(place.agent));
  if (!wanted.length) return false;
  const actual = await check(wanted.map(a => a.place));
  return wanted.some((entry, i) => ["Missing", "Update available"].includes(drift(entry.digest, baselineFor(entry, actual[i]), actual[i])));
}

/** What to pick when the current switches would be applied to the machine they come from. */
export function insteadOfCurrent(here: string, has: { agents: number; snapshots: number; profiles: number; sets: number; peers: number }) {
  const picks = [
    has.snapshots && t("a saved snapshot"),
    has.agents > 1 && t("an agent to match"),
    has.profiles && t("a profile"),
    has.sets && t("a server set"),
    has.peers && t("another machine under Apply to"),
  ].filter((p): p is string => !!p);
  const start = t("These switches are already in place on {machine}, so there is nothing to change.", { machine: here });
  if (!picks.length) return t("{start} Save a snapshot now to come back to this state later.", { start });
  const last = picks.pop()!;
  const choice = picks.length ? t("{options} or {last}", { options: picks.join(t(", ")), last }) : last;
  return t("{start} Choose {choice} instead.", { start, choice });
}
