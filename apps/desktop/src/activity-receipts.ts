import type { Snapshot } from "./insights";
import type { AgentId, Instructions, Load, Receipt, Scan } from "./types";
import { AGENT, short } from "./words";

/** What the last scan knew, so that the next one can tell which receipts are new. */
export type Tracked = Snapshot & {
  /** Receipt ids, with whether each was undone. */
  receipts?: Record<string, boolean>;
  /** Where linked skills and instruction files lead. */
  links?: Record<string, string>;
  /** The file that imports an instruction file. */
  imports?: Record<string, string>;
};

type Kind = "Added" | "Removed" | "Changed";
type Item = { kind: "skill" | "rules" | "mcp" | "settings"; agent: string; path: string; name: string };
type Effect = { receipt: Receipt; undo: boolean; path: string; before: boolean; after: boolean };
type Way = "on" | "off" | "any";

// SHA-256 that core records for a path left empty.
const ABSENT = "b7c03610089b9f660990ee7db3290cc8d8564161b079319c9c7ba1f19dc2e190";
const SWITCHES: Record<string, AgentId> = {
  "~/.claude/settings.json": "claude_code",
  "~/.codex/config.toml": "codex",
  "~/.grok/config.toml": "grok",
  "~/.config/opencode/opencode.json": "open_code",
  "~/.config/opencode/opencode.jsonc": "open_code",
  "~/.gemini/config/skills.json": "antigravity",
};
// Known changes that never flip a skill switch. Other ids come from proposals, which can.
const NO_SWITCH = /^(add|move|delete|sync|out-of-sync|broken-links|loads-twice|missing-rules-|outdated-copy-|cloud|import|library|install|machine-copy|mcp-server|disable-plugins|project-instructions)/;

const isMap = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + "/");

export function remember(home: string, scan: Scan, instructions: Instructions, history: Receipt[], previous: Tracked | null) {
  // A failed read of the history looks empty. Keep what was seen so old receipts never look new.
  const receipts: Record<string, boolean> = isMap(previous?.receipts) ? { ...previous.receipts } : {};
  for (const receipt of history) receipts[receipt.id] = !!receipt.undone;
  const links: Record<string, string> = {}, imports: Record<string, string> = {};
  const link = (path: string, target: string | null | undefined) => {
    if (target && target !== path) links[short(path, home)] = short(target, home);
  };
  for (const skill of scan.skills) for (const cell of skill.cells) for (const entry of cell.entries) link(entry.path, entry.copy);
  for (const agent of instructions.agents) for (const file of agent.files) {
    link(file.path, file.target);
    if (file.imported_by) imports[short(file.path, home)] = short(file.imported_by, home);
  }
  return { receipts, links, imports };
}

/** Receipts hold resolved paths, which differ from `home` when a link leads to it. */
function resolvedHome(home: string, scan: Scan) {
  for (const skill of scan.skills) for (const cell of skill.cells) for (const { path, copy } of cell.entries) {
    if (!copy || !path.startsWith(home + "/")) continue;
    if (copy.startsWith(home + "/")) return home;
    const rest = path.slice(home.length);
    if (copy.endsWith(rest)) return copy.slice(0, -rest.length);
  }
  return home;
}

function effects(home: string, real: string, history: Receipt[], previous: Tracked, at: number): Effect[] {
  const known = isMap(previous.receipts) ? previous.receipts : null;
  const since = Math.floor(previous.at / 1000);
  const undone: Effect[] = [], made: Effect[] = [];
  // Oldest first.
  for (const receipt of [...history].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) {
    const seen = known && Object.hasOwn(known, receipt.id) ? known[receipt.id] : undefined;
    let undo = false;
    if (seen !== undefined) {
      if (seen || !receipt.undone) continue;
      undo = true;
    } else {
      // Made and undone between two scans leaves nothing behind.
      if (receipt.undone) continue;
      // Without a record of receipts only the time tells. With one, allow for a remote clock.
      if (known ? receipt.at < since - 600 : receipt.at < since || receipt.at * 1000 > at) continue;
    }
    for (const file of receipt.files ?? []) {
      const before = file.before?.kind !== "absent", after = file.after !== ABSENT;
      (undo ? undone : made).push({ receipt, undo, path: short(short(file.path, home), real), before: undo ? after : before, after: undo ? before : after });
    }
  }
  return [...undone.reverse(), ...made];
}

function parse(label: string): Item | null {
  const [kind, agent = "", ...rest] = label.split(" · ");
  if (kind === "Settings") return { kind: "settings", agent: "", path: label.slice("Settings · ".length), name: "" };
  if (kind === "Skill") return { kind: "skill", agent, path: rest.join(" · ").replace(/\/SKILL\.md$/, ""), name: "" };
  if (kind === "Instructions") return { kind: "rules", agent, path: rest.join(" · "), name: "" };
  if (kind === "MCP") return { kind: "mcp", agent, path: rest.slice(1).join(" · "), name: rest[0] ?? "" };
  return null;
}

const flip = (way: Way, undo: boolean): Way => !undo || way === "any" ? way : way === "on" ? "off" : "on";
const fits = (way: Way, on: boolean) => way === "any" || (way === "on") === on;

/** The differences that no receipt of this interval accounts for. */
export function unexplained(changes: string[], home: string, scan: Scan, history: Receipt[], previous: Tracked, now: Tracked): string[] {
  if (!changes.length) return changes;
  const real = resolvedHome(home, scan);
  const all = effects(home, real, history, previous, now.at);
  const near = (path: string | undefined) => path && short(path, real);
  if (!all.length) return changes;

  const byPath = new Map<string, Effect[]>();
  for (const effect of all) byPath.set(effect.path, [...(byPath.get(effect.path) ?? []), effect]);
  const net = (list: Effect[]): Kind | null => {
    const before = list[0]!.before, after = list[list.length - 1]!.after;
    return before && after ? "Changed" : after ? "Added" : before ? "Removed" : null;
  };
  const oldLinks = isMap(previous.links) ? previous.links : {};
  const oldImports = isMap(previous.imports) ? previous.imports : {};

  const direct = (item: Item, kind: Kind) => {
    if (item.kind === "mcp") return false;
    const target = near((kind === "Removed" ? oldLinks : now.links)?.[item.path]);
    for (const [path, list] of byPath) {
      const effect = net(list);
      if (!effect) continue;
      if (inside(item.path, path)) {
        if (effect === kind) return true;
      } else if (kind === "Changed" && (inside(path, item.path) || (target && (inside(target, path) || inside(path, target))))) {
        return true;
      }
    }
    return false;
  };

  const cells = new Map<string, { skill: string; load: Load; cell: string }>();
  for (const skill of scan.skills) for (const cell of skill.cells) for (const entry of cell.entries) {
    cells.set(AGENT[cell.agent] + " · " + short(entry.path, home), { skill: skill.name, load: entry.load, cell: cell.agent + "\n" + skill.name });
  }

  const switched = (item: Item, on: boolean) => {
    const here = cells.get(item.agent + " · " + item.path);
    if (!here) return false;
    if (!on && (here.load.state !== "off" || here.load.reason?.kind !== "disabled")) return false;
    return all.some(({ receipt, undo, path }) => {
      const agent = SWITCHES[path];
      if (!agent || AGENT[agent] !== item.agent) return false;
      const fix = receipt.fix ?? "";
      if (!fix || NO_SWITCH.test(fix)) return false;
      if (fix === "turn-on" || fix === "turn-off") return receipt.skill === here.skill && fits(flip(fix === "turn-on" ? "on" : "off", undo), on);
      if (fix === "trash") return item.path.split("/").includes(".trash") && fits(flip("off", undo), on);
      if (fix === "blocked-skills") return fits(flip("off", undo), on);
      return true;
    });
  };

  const served = (item: Item, kind: Kind, on: boolean) => all.some(({ receipt, undo, path }) => {
    if (path !== item.path) return false;
    if (receipt.fix === "environment") return kind === "Changed";
    if (receipt.fix !== "mcp-server") return false;
    const title = receipt.title ?? "";
    const one = /^Turn (on|off) (.+) in (.+)$/.exec(title);
    if (one) return kind === "Changed" && one[2] === item.name && fits(flip(one[1] as Way, undo), on);
    if (/^Change \d+ MCP server switches$/.test(title)) return kind === "Changed";
    return title.startsWith("Add ") && kind === (undo ? "Removed" : "Added");
  });

  const rows = changes.map(line => {
    const cut = line.indexOf(" · ");
    const kind = line.slice(0, cut) as Kind, label = line.slice(cut + 3);
    const item = parse(label);
    const a = previous.items[label] ?? "", b = now.items[label] ?? "";
    let explained = false, toggled = false, on = false;
    if (item) {
      explained = direct(item, kind);
      if (explained && item.kind === "settings" && kind !== "Removed") {
        const list = byPath.get(item.path) ?? [];
        const last = list[list.length - 1];
        const written = /^(\d+):\d+$/.exec(b);
        // Written well after the receipt, so someone else may have changed it too.
        if (last && !last.undo && written && Number(written[1]) / 1e6 > last.receipt.at * 1000 + 60_000) explained = false;
      }
      if (kind === "Changed") {
        if (item.kind === "skill") {
          const [was, hash] = a.split("/"), [is, now] = b.split("/");
          toggled = was !== is && hash === now;
          on = is === "loaded";
        } else {
          const i = a.lastIndexOf("/"), j = b.lastIndexOf("/");
          toggled = i >= 0 && j >= 0 && a.slice(0, i) === b.slice(0, j);
          on = b.slice(j + 1) === (item.kind === "mcp" ? "true" : "loaded");
        }
      }
      if (!explained && item.kind === "skill" && toggled) explained = switched(item, on);
      if (!explained && item.kind === "mcp" && (kind !== "Changed" || toggled)) explained = served(item, kind, on);
      if (!explained && item.kind === "rules" && item.agent === AGENT.grok && inside(item.path, "~/.cursor/rules")) {
        explained = all.some(e => e.receipt.fix === "loads-twice" && e.path === "~/.grok/config.toml" && kind === (e.undo ? "Added" : "Removed"));
      }
    }
    return { line, kind, item, explained, toggled, on };
  });

  // Knock-on effects of what was explained above.
  const first = rows.filter(row => row.explained && row.item);
  const touched = (path: string) => [...byPath].some(([at, list]) => at === path && net(list) !== null);
  return rows.filter(({ kind, item, explained, toggled, on }) => {
    if (explained) return false;
    if (item?.kind === "skill" && toggled) {
      const here = cells.get(item.agent + " · " + item.path);
      if (!here) return true;
      const reason = here.load.state === "off" ? here.load.reason : undefined;
      if (!on && reason?.kind !== "shadowed") return true;
      const near = first.some(row => {
        const other = row.item!;
        if (other.kind !== "skill" || other.agent !== item.agent) return false;
        if (reason?.kind === "shadowed") return short(reason.by, home) === other.path;
        const there = cells.get(other.agent + " · " + other.path);
        return there ? there.cell === here.cell : [here.skill, base(item.path)].includes(base(other.path));
      });
      return !near;
    }
    if (item?.kind === "rules") {
      if (toggled && first.some(row => row.item!.kind === "rules" && row.item!.agent === item.agent && row.kind !== "Changed")) return false;
      if (kind !== "Changed") {
        const imports = kind === "Removed" ? oldImports : now.imports ?? {};
        let parent = imports[item.path];
        for (let depth = 0; parent && depth < 5; depth++, parent = imports[parent]) {
          if (touched(parent) || touched(near((kind === "Removed" ? oldLinks : now.links)?.[parent]) ?? parent)) return false;
        }
      }
    }
    return true;
  }).map(row => row.line);
}
