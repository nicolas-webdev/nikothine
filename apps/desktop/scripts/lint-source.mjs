import { checkLocales } from "./lint-locales.mjs";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const src = join(root, "apps/desktop/src");
const read = (rel) => readFileSync(join(root, rel), "utf8");

function walk(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, files);
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) files.push(path);
  }
  return files;
}

const sources = new Map(walk(src).map((file) => [file, readFileSync(file, "utf8")]));
const source = (name) => sources.get(join(src, name));

function checkArt() {
  const art = source("art.tsx");
  const names = [...art.matchAll(/export function (\w+)/g)].map((match) => match[1]);
  assert.ok(names.length > 0, "missing art exports");
  const others = [...sources]
    .filter(([file]) => file !== join(src, "art.tsx"))
    .map(([, text]) => text)
    .join("\n");
  assert.deepEqual(
    names.filter((name) => !new RegExp(`\\b${name}\\b`).test(others)),
    [],
    "remove unused art exports",
  );
}

function checkIcons() {
  const ui = source("ui.tsx");
  const block = ui.slice(ui.indexOf("const ICONS"), ui.indexOf("} as const"));
  const keys = [...block.matchAll(/^\s+([A-Za-z][A-Za-z0-9]*):/gm)].map((match) => match[1]);
  const used = new Set();
  for (const text of sources.values()) {
    for (const match of text.matchAll(/(?:name|icon)=\{?"([A-Za-z][A-Za-z0-9]*)"/g)) used.add(match[1]);
    for (const match of text.matchAll(/\bicon:\s*"([A-Za-z][A-Za-z0-9]*)"/g)) used.add(match[1]);
    for (const match of text.matchAll(/\["[^"]*",\s*"[^"]*",\s*"([A-Za-z][A-Za-z0-9]*)"\]/g)) used.add(match[1]);
    for (const match of text.matchAll(/(?:name|icon)=\{[^}]*\}/g)) {
      for (const icon of match[0].matchAll(/"([A-Za-z][A-Za-z0-9]*)"/g)) used.add(icon[1]);
    }
  }
  assert.deepEqual(keys.filter((key) => !used.has(key)), [], "remove unused ICONS keys");
}

function checkDocs() {
  const nav = source("nav.ts");
  const skill = read(".cursor/skills/verify-nikothine/SKILL.md");
  const listed = new Set([...skill.matchAll(/`(#\/[^`]*)`/g)].map((match) => match[1]));
  const sections = [...nav.matchAll(/\bid: "([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(sections, ["home", "agents", "profiles", "sync", "activity"], "nav.ts must define the five sections");
  const tabs = [...nav.matchAll(/\broute: "([^"]*)"/g)].map((match) => match[1]);
  const also = [...nav.matchAll(/\balso: \[([^\]]*)\]/g)].flatMap((match) => [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  assert.ok(tabs.length >= 18, "missing tab routes in nav.ts");
  assert.equal(new Set(tabs).size, tabs.length, "a route has two tabs in nav.ts");
  for (const path of [...tabs, ...also]) {
    const route = `#/${path}`;
    assert.ok(listed.has(route), `add ${route} to the verify skill hash routes`);
  }
  // Every documented route belongs to a tab, except the pages reached from the foot of the sidebar.
  const outside = ["settings", "machine"];
  for (const route of listed) {
    const path = route.slice(2);
    const covered = [...tabs, ...also].some((tab) => path === tab || (tab && path.startsWith(`${tab}/`)));
    assert.ok(covered || outside.includes(path.split("/")[0]), `give ${route} a tab in nav.ts`);
  }
  assert.ok(skill.includes("#/settings/sources"), "missing verification instruction #/settings/sources");
  const script = read(".cursor/skills/verify-nikothine/scripts/verify-nikothine");
  assert.ok(script.includes("browser=http://localhost:$PORT"), "missing verification instruction browser=http://localhost:$PORT");
  assert.ok(skill.includes("browser=http://localhost:5317"), "missing verification instruction browser=http://localhost:5317");
  const brief = read("docs/design.md");
  for (const name of ["Discover", "Library", "Machines", "Monitoring", "Compare"]) {
    assert.ok(brief.includes(`**${name}.**`), `add ${name} to the Screens list in docs/design.md`);
  }
}

function checkHelpers() {
  assert.ok(!source("issues.ts").includes("copies ?? []"), "Scan.copies is required");
  assert.doesNotMatch(source("ask.tsx"), /export function question\b/);
  assert.doesNotMatch(source("ask.tsx"), /export function turnedOff\b/);
  assert.doesNotMatch(source("cloud.ts"), /export function waitingIn\b/);
  assert.doesNotMatch(source("summary.ts"), /export type Fault\b/);
  assert.doesNotMatch(source("summary.ts"), /export type Uses\b/);
  assert.doesNotMatch(source("summary.ts"), /export function causes\b/);
  assert.doesNotMatch(source("summary.ts"), /export type Problem\b/);
}

checkArt();
checkIcons();
checkDocs();
checkHelpers();
checkLocales(src, sources);
