// Checks the shape of the feature map and that every tab route is mapped.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const skill = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(skill, "features");
const read = (f) => readFileSync(join(dir, f), "utf8");
const errors = [];
const want = ["Sub-features", "How to get to it (user POV)", "Driving it with verify-nikothine", "Gotchas"];
const files = readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "README.md");
const index = read("README.md");
const links = (text) => [...text.matchAll(/\]\(\.\/([\w.-]+\.md)\)/g)].map((m) => m[1]);
const listed = links(index);
const ids = new Map();
let all = "";

for (const f of listed) if (!files.includes(f)) errors.push(`README.md lists missing ${f}`);
for (const f of files) {
  const text = read(f);
  all += text;
  if (f.toLowerCase() === "agents.md" || f.toLowerCase() === "claude.md") errors.push(`${f} is read as agent rules on macOS; rename it`);
  if (listed.filter((l) => l === f).length !== 1) errors.push(`README.md must list ${f} once`);
  if (!text.startsWith("# ")) errors.push(`${f}: no title`);
  const h2 = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
  if (h2.join("|") !== want.join("|")) errors.push(`${f}: sections are ${h2.join(", ")}`);
  const [, subs = "", , drive = ""] = text.split(/^## .+$/m);
  const own = [...subs.matchAll(/^- `([\w-]+)`/gm)].map((m) => m[1]);
  if (!own.length) errors.push(`${f}: no sub-features`);
  for (const id of own) {
    if (ids.has(id)) errors.push(`${f}: id ${id} also in ${ids.get(id)}`);
    ids.set(id, f);
  }
  if (!drive.trim().startsWith("Preconditions:")) errors.push(`${f}: driving must start with Preconditions:`);
  if (!drive.includes("**Proof.**")) errors.push(`${f}: no Proof step`);
  for (const l of links(text)) if (!existsSync(join(dir, l))) errors.push(`${f}: dead link ${l}`);
}

const nav = readFileSync(join(skill, "../../../apps/desktop/src/nav.ts"), "utf8");
const tabs = [...nav.matchAll(/\broute: "([^"]+)"/g)].map((m) => m[1]);
const also = [...nav.matchAll(/\balso: \[([^\]]*)\]/g)].flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((r) => r[1]));
if (tabs.length < 17) errors.push("missing tab routes in nav.ts");
for (const path of [...tabs, ...also]) {
  if (!new RegExp(`#/${path}(?![\\w-])`).test(all)) errors.push(`no feature covers #/${path}`);
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`map ok: ${files.length} features, ${ids.size} sub-features`);
