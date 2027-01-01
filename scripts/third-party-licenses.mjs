#!/usr/bin/env node
// Writes the license texts of everything third-party inside a nikothine release.
// scripts/package.sh calls it after `pnpm install`.
//
//   node scripts/third-party-licenses.mjs <output file> [version]

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [output, version = ""] = process.argv.slice(2);
if (!output) {
  console.error("Usage: node scripts/third-party-licenses.mjs <output file> [version]");
  process.exit(2);
}

const BUILDS = [
  ["nikothine-desktop", "aarch64-apple-darwin"],
  ["nikothine-cli", "aarch64-apple-darwin"],
  ["nikothine-desktop", "x86_64-apple-darwin"],
  ["nikothine-cli", "x86_64-apple-darwin"],
  ["nikothine-cli", "aarch64-unknown-linux-musl"],
  ["nikothine-cli", "x86_64-unknown-linux-musl"],
];
// Build tools that put some of their own code into the pages.
const EMITTERS = ["tailwindcss", "vite"];
const NAME = /^(licen[cs]e|copying|copyright|notice|unlicense|patents)([-._ ].*)?$/i;
const CODE = /\.(rs|c|h|cc|js|mjs|cjs|ts|py|sh|go|toml|json|ya?ml)$/i;
const RULE = "=".repeat(78);
const THIN = "-".repeat(78);

const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "inherit"] });
const read = (file) => readFileSync(file, "utf8").replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
const isFile = (p) => existsSync(p) && statSync(p).isFile();

function licenseFiles(dir, nested = true) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = path.join(dir, entry.name);
    if (NAME.test(entry.name) && !CODE.test(entry.name) && isFile(full)) found.push(full);
    else if (entry.isDirectory() && /^licen[cs]es?$/i.test(entry.name)) {
      for (const inner of readdirSync(full).sort()) if (isFile(path.join(full, inner))) found.push(path.join(full, inner));
    } else if (nested && entry.isDirectory() && !/^(tests?|benches|examples|docs?|node_modules|src)$/i.test(entry.name)) {
      // Native code vendored one level down, such as zstd.
      const names = readdirSync(full).sort();
      for (const inner of names) {
        const file = path.join(full, inner);
        // zstd offers BSD in LICENSE or GPL in COPYING. nikothine takes BSD.
        if (inner === "COPYING" && names.includes("LICENSE") && /GNU GENERAL PUBLIC LICENSE/.test(read(file))) continue;
        if (/^(licen[cs]e|copying|notice)([-._].*)?$/i.test(inner) && !CODE.test(inner) && isFile(file)) found.push(file);
      }
    }
  }
  return found;
}

function crates() {
  const all = new Map();
  for (const [pkg, target] of BUILDS) {
    const meta = JSON.parse(run("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", target]));
    const byName = new Map(meta.packages.filter((p) => p.source).map((p) => [`${p.name} ${p.version}`, p]));
    // Only what is linked into this binary: no build, test or macro dependencies.
    const tree = run("cargo", ["tree", "--locked", "-p", pkg, "--target", target, "-e", "normal,no-proc-macro", "--prefix", "none", "-f", "{p}"]);
    for (const line of tree.split("\n")) {
      const m = /^(\S+) v(\S+)/.exec(line);
      const p = m && byName.get(`${m[1]} ${m[2]}`);
      if (!p) continue;
      const key = `${p.name} ${p.version}`;
      if (all.has(key)) continue;
      const dir = path.dirname(p.manifest_path);
      const files = licenseFiles(dir);
      if (p.license_file && isFile(path.resolve(dir, p.license_file))) {
        const own = path.resolve(dir, p.license_file);
        if (!files.includes(own)) files.push(own);
      }
      all.set(key, {
        id: key, license: p.license ?? "see text", authors: p.authors ?? [],
        source: p.repository ?? `https://crates.io/crates/${p.name}/${p.version}`,
        texts: files.map(read).filter(Boolean),
      });
    }
  }
  return [...all.values()];
}

function locate(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    if (path.dirname(dir) === dir) return null;
  }
}

function scripts() {
  const all = new Map();
  const app = path.join(root, "apps/desktop");
  const visit = (name, from, deep) => {
    const dir = locate(name, from);
    if (!dir) throw new Error(`${name} is not installed. Run pnpm install.`);
    const p = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
    const key = `${p.name} ${p.version}`;
    if (all.has(key)) return;
    let texts = licenseFiles(dir, false).map(read).filter(Boolean);
    if (name === "vite") texts = texts.map((t) => t.split(/^# Licenses of bundled dependencies/m)[0].trim());
    const repo = typeof p.repository === "string" ? p.repository : p.repository?.url;
    const author = typeof p.author === "string" ? p.author : p.author?.name;
    all.set(key, {
      id: key, license: typeof p.license === "string" ? p.license : p.license?.type ?? "see text",
      authors: author ? [author] : [],
      source: (repo ?? `https://www.npmjs.com/package/${p.name}/v/${p.version}`).replace(/^git\+/, "").replace(/\.git$/, ""),
      texts,
    });
    if (deep) for (const dep of Object.keys(p.dependencies ?? {})) visit(dep, dir, true);
  };
  const own = JSON.parse(readFileSync(path.join(app, "package.json"), "utf8"));
  for (const dep of Object.keys(own.dependencies ?? {})) visit(dep, app, true);
  for (const dep of EMITTERS) if (own.devDependencies?.[dep]) visit(dep, app, false);
  return [...all.values()];
}

const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const norm = (repo) => repo.replace(/\.git$/, "").replace(/\/+$/, "").toLowerCase();
const choices = (license) => (/AND/.test(license) ? [] : license.replace(/[()]/g, "").split(/\s+OR\s+|\//).map((s) => s.trim()));
const holder = (p) => p.authors.map((a) => a.replace(/\s*<[^>]*>/, "")).filter(Boolean).join(", ") || `the authors of ${p.id.split(" ")[0]}`;

// Some packages are published without their license file.
function fill(packages) {
  const known = packages.filter((p) => p.texts.length);
  const standard = (id, marker) => known.filter((p) => p.license === id).flatMap((p) => p.texts).find((t) => t.includes(marker));
  const apache = known.flatMap((p) => p.texts).find((t) => /^Apache License\s+Version 2\.0, January 2004/.test(t) && t.includes("END OF TERMS AND CONDITIONS"));
  const mpl = standard("MPL-2.0", "Mozilla Public License Version 2.0");
  const missing = [];
  for (const p of packages.filter((p) => !p.texts.length)) {
    const sibling = known.find((k) => norm(k.source) === norm(p.source) && k.license === p.license);
    const pick = choices(p.license);
    if (sibling) p.texts = sibling.texts;
    else if (pick.includes("MIT")) p.texts = [`MIT License\n\nCopyright (c) ${holder(p)}\n\n${MIT}`];
    else if (pick.includes("Apache-2.0") && apache) p.texts = [apache];
    else if (pick.includes("MPL-2.0") && mpl) p.texts = [mpl];
    else missing.push(`${p.id} (${p.license})`);
  }
  if (missing.length) throw new Error(`No license text found for:\n  ${missing.join("\n  ")}`);
}

function musl() {
  const dirs = (process.env.PATH ?? "").split(":");
  for (const dir of dirs) {
    if (!dir || !existsSync(path.join(dir, "zig"))) continue;
    const bin = path.dirname(realpathSync(path.join(dir, "zig")));
    for (const lib of ["lib", "../lib/zig", "../libexec/lib", "../lib"]) {
      const file = path.join(bin, lib, "libc/musl/COPYRIGHT");
      if (isFile(file)) return read(file);
    }
  }
  return `Copyright © 2005-2020 Rich Felker, et al.\n\n${MIT}`;
}

function section(title, packages) {
  packages.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const groups = new Map();
  const list = packages.map((p) => {
    for (const text of new Set(p.texts)) {
      if (!groups.has(text)) groups.set(text, []);
      groups.get(text).push(p.id);
    }
    return `${p.id}  [${p.license}]  ${p.source}`;
  });
  const texts = [...groups].map(([text, ids]) => `${THIN}\nUsed by: ${ids.join(", ")}\n${THIN}\n\n${text}\n`);
  return `${RULE}\n${title} (${packages.length})\n${RULE}\n\n${list.join("\n")}\n\n${texts.join("\n")}`;
}

try {
  const rust = crates();
  const js = scripts();
  if (!rust.length || !js.length) throw new Error("No dependencies found.");
  fill([...rust, ...js]);
  const notices = read(path.join(root, "THIRD_PARTY_NOTICES.md"));
  const parts = [
    `Third-party licenses for nikothine${version ? ` ${version}` : ""}\n\n` +
      "nikothine includes the software and artwork listed here. Each part is covered by its own license.\n" +
      "Where a package offers a choice of licenses, all texts it ships are reproduced.\n" +
      "The source of every package, including those under the Mozilla Public License 2.0, is at the address given.\n",
    `${RULE}\nNotices\n${RULE}\n\n${notices}\n`,
    section("Rust packages", rust),
    section("JavaScript and CSS packages in the desktop app", js),
    section("Runtime libraries", [
      { id: "Rust standard library", license: "MIT OR Apache-2.0", source: "https://github.com/rust-lang/rust", texts: [`Copyright (c) The Rust Project Contributors\n\n${MIT}`] },
      { id: "musl libc (Linux builds)", license: "MIT", source: "https://musl.libc.org", texts: [musl()] },
    ]),
  ];
  writeFileSync(output, parts.join("\n"));
  console.log(`Wrote licenses of ${rust.length} Rust and ${js.length} JavaScript packages.`);
} catch (error) {
  console.error(`third-party-licenses: ${error.message}`);
  process.exit(1);
}
