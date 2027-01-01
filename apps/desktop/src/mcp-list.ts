import { type Candidate, understand } from "./discover";
import type { AgentId, Server, ServerPlace } from "./types";
import { AGENT, list, order } from "./words";
import { t } from "./i18n";

export type PlaceState = "on" | "off" | "unknown" | "unlisted";

export function placeState(places: ServerPlace[], agent: AgentId): PlaceState {
  const found = places.filter((p) => p.agent === agent);
  if (!found.length) return "unlisted";
  if (found.some((p) => p.on)) return "on";
  return found.some((p) => p.on === null) ? "unknown" : "off";
}

export type States = Record<PlaceState, AgentId[]>;

export function statesOf(server: Server, agents: AgentId[]): States {
  const all: States = { on: [], off: [], unknown: [], unlisted: [] };
  for (const id of agents) all[placeState(server.places, id)].push(id);
  return all;
}

/** "On in Codex · off in Grok Build", for the row and for screen readers. */
export function stateText({ on, off, unknown }: States): string {
  const names = (ids: AgentId[]) => list(ids.map((id) => AGENT[id]));
  const parts = [
    on.length ? t("On in {agents}", { agents: names(on) }) : "",
    off.length ? (on.length ? t("off in {agents}", { agents: names(off) }) : t("Off in {agents}", { agents: names(off) })) : "",
    unknown.length ? (on.length || off.length ? t("unknown in {agents}", { agents: names(unknown) }) : t("Unknown in {agents}", { agents: names(unknown) })) : "",
  ].filter(Boolean);
  return parts.join(" · ") || t("In no agent");
}

export const SHOWS = ["all", "off", "key"] as const;
export type Show = (typeof SHOWS)[number];

export const SORTS = ["name", "agents"] as const;
export type Sort = (typeof SORTS)[number];

export function fits(server: Server, needle: string, show: Show): boolean {
  if (show === "off" && !server.places.some((p) => p.on === false)) return false;
  if (show === "key" && server.needs.length === 0) return false;
  const text = needle.trim().toLowerCase();
  if (!text) return true;
  const words = [server.name, server.target, ...server.places.flatMap((p) => [p.name, AGENT[p.agent]])];
  return words.some((word) => word.toLowerCase().includes(text));
}

export function sorted(servers: Server[], sort: Sort): Server[] {
  const agents = (s: Server) => new Set(s.places.map((p) => p.agent)).size;
  const byName = (a: Server, b: Server) => order(a.name, b.name);
  return [...servers].sort(sort === "agents" ? (a, b) => agents(b) - agents(a) || byName(a, b) : byName);
}

/** What the add dialog needs, read from the setup that nikothine would also let you copy. */
export function candidateOf(server: Server): Candidate | null {
  if (!server.share) return null;
  const found = understand(server.share);
  if (found.kind !== "servers") return null;
  return found.servers.find((s) => s.name === server.name) ?? found.servers[0] ?? null;
}

/** Why a switch is not offered, in words that say where to change it instead. */
export function readOnly(place: ServerPlace): string {
  if (place.on === null) return t("Its settings do not say whether it is on.");
  if (place.from.kind === "plugin") return t("Comes with the plugin {name}. Turn the plugin on or off in {agent}.", { name: place.from.name, agent: AGENT[place.agent] });
  if (place.from.kind === "other_app") return t("Set in the settings of another app. Change it there.");
  return t("nikothine cannot switch this entry. Change it in {agent}.", { agent: AGENT[place.agent] });
}
