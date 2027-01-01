// Reads an agent-browser snapshot and prints the one ref for a role and name.
// Order: exact name, then prefix, then substring. Ambiguity is an error unless --nth is given.
import { readFileSync } from "node:fs";

const [role, name, nth] = process.argv.slice(2);
const alias = { disclosure: "disclosuretriangle", summary: "disclosuretriangle" };
const want = alias[role.toLowerCase()] ?? role.toLowerCase();
const norm = (s) => s.replace(/\s+/g, " ").trim().toLowerCase();
const target = norm(name);

const all = [];
for (const line of readFileSync(0, "utf8").split("\n")) {
  const m = line.match(/^\s*- (\w+) "(.*)" \[([^\]]*ref=(e\d+)[^\]]*)\]/);
  if (m && m[1].toLowerCase() === want) all.push({ name: m[2], ref: m[4] });
}
const tiers = [
  (n) => n === target,
  (n) => n.startsWith(target),
  (n) => n.includes(target),
];
for (const tier of tiers) {
  const hits = all.filter((h) => tier(norm(h.name)));
  if (!hits.length) continue;
  if (nth !== undefined) {
    const hit = hits[Number(nth) - 1];
    if (!hit) { console.error(`only ${hits.length} ${role} match "${name}"`); process.exit(2); }
    console.log("@" + hit.ref);
    process.exit(0);
  }
  if (hits.length > 1) {
    console.error(`${hits.length} ${role} match "${name}": ${hits.slice(0, 6).map((h) => `"${h.name}"`).join(", ")}. Use a fuller name, --in or --nth.`);
    process.exit(2);
  }
  console.log("@" + hits[0].ref);
  process.exit(0);
}
console.error(`no ${role} named "${name}". Seen: ${all.slice(0, 25).map((h) => `"${h.name}"`).join(", ")}`);
process.exit(1);
