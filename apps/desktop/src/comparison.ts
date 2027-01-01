import type { AgentId, FileInfo, FileSelection, IncomingFile, Inventory, PublicServer, Registration } from "./types";
import { AGENT, ownerName } from "./words";
import { backendText, t } from "./i18n";

export type Match =
  | { kind: "file"; source: FileInfo }
  | { kind: "register"; service: PublicServer; agent: AgentId }
  | { kind: "server"; server: Registration; on: boolean }
  | { kind: "switch"; name: string; agent: AgentId; on: boolean };

export type Row = {
  kind: "skill" | "instruction" | "mcp";
  name: string;
  state: string;
  left: string;
  right: string;
  agent?: AgentId;
  serviceName?: string;
  reason?: string | undefined;
  match?: Match | undefined;
};

function describe(info: FileInfo | undefined) {
  if (!info) return "Missing";
  const agents = info.loaded.map(id => AGENT[id]).join(t(", "));
  // "Missing" and a bare "Not loaded" stay English here. The screen compares them and words them.
  return info.owner.kind === "unknown" ? agents || "Not loaded" : `${agents || t("Not loaded")} · ${ownerName(info.owner)}`;
}

function files(left: Inventory, right: Inventory): Row[] {
  const index = (side: Inventory) => new Map(side.files.map(f => [`${f.file.kind}/${f.file.name}`, f]));
  const a = index(left);
  const b = index(right);
  return [...new Set([...a.keys(), ...b.keys()])].map(key => {
    const from = a.get(key);
    const to = b.get(key);
    const { name, kind } = (from ?? to)!.file;
    const both = from?.digest && to?.digest;
    const same = both ? from.digest === to.digest : from?.main && from.main === to?.main;
    const different = from && to && !same && (both || (from.main && to.main));
    const state = !from ? "Destination only" : !to ? "Source only" : different ? "Different content"
      : !same ? "Unknown" : from.loaded.join() !== to.loaded.join() ? "Different agents" : JSON.stringify(from.owner) !== JSON.stringify(to.owner) ? "Different sources"
      : kind === "skill" && !both ? "Partial match" : "Same";
    const switches = same && kind === "skill" && from && to
      ? from.switchable.filter(agent => to.switchable.includes(agent) && from.loaded.includes(agent) !== to.loaded.includes(agent))
      : [];
    const agent = switches[0];
    const toggle = from && agent ? { kind: "switch" as const, name, agent, on: from.loaded.includes(agent) } : undefined;
    const guard = from?.protected ?? to?.protected;
    const reason = toggle
      ? toggle.on ? t("Turn on in {agent}", { agent: AGENT[toggle.agent] }) : t("Turn off in {agent}", { agent: AGENT[toggle.agent] })
      : guard ? backendText(guard) : undefined;
    return {
      name, kind, state, left: describe(from), right: describe(to),
      reason: state === "Partial match" ? t("SKILL.md matches. Other files weren’t compared.") : reason,
      match: from?.digest && !reason && !same ? { kind: "file", source: from } : toggle,
    };
  });
}

/** Bind a peer reply to exactly the rows the user checked, including order and version.
 * The receiver separately validates each file against its digest and the preview stamp. */
export function checkedFiles(selected: FileSelection[], reply: IncomingFile[]): IncomingFile[] {
  if (!selected.length || selected.length !== reply.length || selected.some(({ file, digest }, index) => {
    const source = reply[index]?.source;
    return source?.digest !== digest || file.kind !== source.file.kind || file.name !== source.file.name;
  })) throw new Error(t("The source selection changed. Compare again."));
  return reply;
}

function registrations(side: Inventory) {
  const map = new Map<string, Registration[]>();
  for (const server of side.servers) {
    const key = `${server.agent}/${server.name}`;
    map.set(key, [...(map.get(key) ?? []), server]);
  }
  return map;
}

function servers(left: Inventory, right: Inventory): Row[] {
  const a = registrations(left);
  const b = registrations(right);
  const label = (all: Registration[]) => all.length === 0 ? "Missing" : all.length > 1 ? "Multiple registrations"
    : all[0]!.on === null ? "Unknown" : all[0]!.on ? "On" : "Off";
  return [...new Set([...a.keys(), ...b.keys()])].map(key => {
    const first = a.get(key) ?? [];
    const second = b.get(key) ?? [];
    const [from] = first;
    const [to] = second;
    const { name, agent } = (from ?? to)!;
    const row = { agent, serviceName: name, name: `${name} · ${AGENT[agent]}`, kind: "mcp" as const, left: label(first), right: label(second) };
    if (first.length > 1 || second.length > 1) return { ...row, state: "Ambiguous", reason: t("Check duplicate registrations") };
    if (!from) return { ...row, state: "Destination only" };
    if (!to) {
      return from.public && from.on
        ? { ...row, state: "Source only", match: { kind: "register", service: from.public, agent } }
        : { ...row, state: "Source only", reason: t("Register in the agent. Private settings stay on the source.") };
    }
    if (from.identity !== to.identity) return { ...row, state: "Different target", reason: t("Check both targets before changing this server") };
    if (from.on === null || to.on === null) return { ...row, state: "Unknown" };
    if (from.on === to.on) return { ...row, state: "Same" };
    return { ...row, state: "Different switches", reason: to.editable ? undefined : t("Read-only registration"),
      match: to.editable ? { kind: "server", server: to, on: from.on } : undefined };
  });
}

/** Only switches on the same, unique registration have a cross-machine action. */
export function comparedSwitches(rows: Row[]) {
  return rows.flatMap(({ match }) => match?.kind === "server" ? [{ ...match.server, on: match.on }] : []);
}

export function compareMachines(source: Inventory, target: Inventory): Row[] {
  const rows = [...files(source, target), ...servers(source, target)];
  return rows.sort((a, b) => Number(!!b.match) - Number(!!a.match) || a.name.localeCompare(b.name));
}
