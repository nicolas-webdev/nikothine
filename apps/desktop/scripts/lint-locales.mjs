import assert from "node:assert/strict";
import { relative, sep } from "node:path";
import { parseSync } from "vite";

const names = (text) => [...text.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort();
const fields = new Set(["aria-label", "aria-description", "title", "placeholder", "alt", "label", "about", "hint", "description"]);
// Keep product names, literal commands, examples and paths through other apps verbatim.
const literal = new Set([
  "nikothine", "fx", "CPU", "SSH", "esc", "Zapier", "· T3 Code", "gh", "nikothine data import",
  "Settings → Providers", "Settings → Tools", "Settings → Agents", "Settings → MCP servers", "Skills &amp; MCP",
  "owner/repository", "my-skill", "~/Projects/…", "~/Library/Application Support/nikothine/", "/server-sets.json",
  "/config", "/model", "`gh`", "`nikothine-settings`", "`nikothine gateway install`",
]);

function walk(node, visit, parent) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visit, parent));
  if (!node.type) return;
  visit(node, parent);
  for (const child of Object.values(node)) walk(child, visit, node);
}

/** TypeScript checks the English keys. Also catch bypassed labels, duplicate
 * entries across feature files and changes to named values in any language. */
export function checkLocales(src, sources) {
  const entries = new Map();
  const forms = new WeakSet();
  for (const [file, text] of sources) {
    const path = relative(src, file).split(sep).join("/");
    if (path.startsWith("dev/") || /\.test\.tsx?$/.test(path)) continue;
    const code = /^locales\/([^/]+)\//.exec(path)?.[1];
    const { program } = parseSync(path, text);
    walk(program, (node, parent) => {
      const where = () => path + ":" + text.slice(0, node.start).split("\n").length;
      if (code) {
        if (node.type !== "Property" || forms.has(parent)) return;
        const key = node.key.value;
        const value = node.value.value;
        const counter = path.endsWith("/counts.ts");
        // Slot names alone do not make two engine patterns distinguishable.
        const source = path.includes("/engine/") ? key?.replace(/\{[A-Za-z][A-Za-z0-9_]*\}/g, "{}") : key;
        const id = JSON.stringify([code, counter, source]);
        assert.equal(typeof key, "string", `${where()}: expected a message key`);
        assert.ok(!entries.has(id), `${where()}: duplicate "${key}" in ${entries.get(id)}`);
        entries.set(id, path);
        if (counter && node.value.type === "ObjectExpression") {
          forms.add(node.value);
          const categories = new Set(["zero", "one", "two", "few", "many", "other"]);
          for (const form of node.value.properties) {
            const category = form.key?.name ?? form.key?.value;
            assert.ok(categories.delete(category), `${where()}: invalid or repeated plural category "${category}"`);
            assert.deepEqual(names(form.value.value), ["count"], `${where()}: counter for "${key}"`);
          }
          assert.ok(!categories.has("other"), `${where()}: missing "other" for "${key}"`);
          return;
        }
        assert.ok(typeof value === "string" && value.length, `${where()}: expected a message`);
        assert.deepEqual(names(value), counter ? ["count"] : names(key), `${where()}: placeholders for "${key}"`);
        return;
      }
      if (node.type === "Property" && ["op", "kind", "id", "do", "href", "command", "type"].includes(node.key.name)) {
        assert.notEqual(node.value.callee?.name, "t", `${where()}: keep the original ${node.key.name}`);
      }
      if (node.type === "CallExpression" && ["t", "rich"].includes(node.callee.name)) {
        const [key, args] = node.arguments;
        if (typeof key?.value === "string" && (!args || (args.type === "ObjectExpression" && args.properties.every((p) => p.type === "Property")))) {
          const supplied = (args?.properties ?? []).map((p) => p.key.name ?? p.key.value).sort();
          assert.deepEqual(supplied, [...new Set(names(key.value))], `${where()}: arguments for "${key.value}"`);
        }
      }
      let raw;
      if (node.type === "JSXText") raw = node.value.trim();
      if (node.type === "JSXAttribute" && fields.has(node.name.name)) raw = node.value?.value;
      if (node.type === "JSXExpressionContainer" && parent?.type === "JSXElement") raw = node.expression.value;
      if (typeof raw === "string" && /[A-Za-z]{2}|[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}]/u.test(raw)) {
        assert.ok(literal.has(raw), `${where()}: translate "${raw}"`);
      }
    });
  }
  assert.ok(entries.size, "missing translation catalogs");
}
