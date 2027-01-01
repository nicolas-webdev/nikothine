// Checks syntax, configuration and the wording of the site's own copy.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { siteRoot, site, csp, docSlugs } from "./config.mjs";
import { walk } from "./linkcheck.mjs";

const errors = [];
const files = ["build", "src", "test"].flatMap((d) => (fs.existsSync(path.join(siteRoot, d)) ? walk(path.join(siteRoot, d)).map((f) => `${d}/${f}`) : []));

for (const f of files) {
  const abs = path.join(siteRoot, f);
  const text = fs.readFileSync(abs, "utf8");
  if (/\.m?js$/.test(f)) {
    const r = spawnSync(process.execPath, ["--check", abs], { encoding: "utf8" });
    if (r.status !== 0) errors.push(r.stderr);
    for (const m of text.matchAll(/from "(\.[^"]+)"/g)) {
      if (!fs.existsSync(path.resolve(path.dirname(abs), m[1]))) errors.push(`${f}: cannot find ${m[1]}`);
    }
  }
  if (f.endsWith(".css")) {
    const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
    let depth = 0;
    for (const ch of css) {
      depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;
      if (depth < 0) break;
    }
    if (depth !== 0) errors.push(`${f}: unbalanced braces`);
    if (/url\(\s*["']?https?:|@import/.test(css)) errors.push(`${f}: external resource`);
    if (/url\(\s*["']?\//.test(css)) errors.push(`${f}: root-relative url() breaks under a base path`);
  }
  if (f.startsWith("build/") && !f.endsWith("check.mjs")) {
    for (const [re, why] of [
      [/\u2014/, "em dash"],
      [/revolution|supercharg|seamless|unleash|effortless|game[- ]chang/i, "hype word"],
      [/Nikothine|NIKOTHINE(?!_)/, "the name is lowercase"],
    ]) {
      if (re.test(text)) errors.push(`${f}: ${why}`);
    }
    for (const m of text.matchAll(/["'(]\/docs\/([a-z-]+)/g)) if (!docSlugs.includes(m[1])) errors.push(`${f}: unknown doc ${m[1]}`);
  }
}

// The Japanese copy spells the shared terms one way, as the app and docs do.
for (const f of ["build/locales/ja.mjs", "src/i18n.js"]) {
  const text = fs.readFileSync(path.join(siteRoot, f), "utf8");
  for (const [re, term] of [
    [/サーバ(?!ー)/, "サーバー"],
    [/コネクター/, "コネクタ"],
    [/MCPサーバー/, "MCP サーバー"],
    [/インストーラ(?!ー)/, "インストーラー"],
    [/コンピュータ(?!ー)/, "コンピューター"],
    [/ブラウザ(?!ー)/, "ブラウザー"],
    [/Apple ?シリコン/, "Apple silicon"],
  ]) {
    if (re.test(text)) errors.push(`${f}: write ${term}`);
  }
}

if (/frame-ancestors|report-uri|sandbox/.test(csp)) errors.push("build/config.mjs: browsers ignore that CSP directive in a meta tag");
if (!/^\d+\.\d+\.\d+/.test(site.version)) errors.push(`bad version ${site.version}`);

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Checked ${files.length} files.`);
