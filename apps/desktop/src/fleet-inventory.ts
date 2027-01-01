import type { FileInfo, Inventory, Registration } from "./types";
import { AGENT } from "./words";

type Item = { key: string; name: string; kind: "skill" | "instruction" | "mcp" };
type Cell = { file: FileInfo } | { switches: Registration["on"][] };

/** Identical names in different categories or agents must not hide each other.
 * Keep duplicate registrations visible without guessing which one is active. */
export function fleetIndex(columns: Map<string, Inventory | null>) {
  const items = new Map<string, Item>();
  const byMachine = new Map<string, Map<string, Cell>>();
  for (const [machine, inventory] of columns) {
    const cells = new Map<string, Cell>();
    byMachine.set(machine, cells);
    if (!inventory) continue;
    for (const file of inventory.files) {
      const { name, kind } = file.file;
      const key = kind + "/" + name;
      items.set(key, { key, name, kind });
      cells.set(key, { file });
    }
    for (const { agent, name, on } of inventory.servers) {
      const key = "mcp/" + agent + "/" + name;
      items.set(key, { key, name: name + " · " + AGENT[agent], kind: "mcp" });
      const cell = cells.get(key);
      if (cell && "switches" in cell) cell.switches.push(on);
      else cells.set(key, { switches: [on] });
    }
  }
  return { byMachine, items: [...items.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}
