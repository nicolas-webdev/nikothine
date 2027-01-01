// All artwork is bundled locally. A registration name never becomes an image URL.
const assets = import.meta.glob<string>("./logos/services/*.{svg,png}", {
  eager: true, query: "?url", import: "default",
});
const marks = new Map(Object.entries(assets).map(([path, src]) => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  // These assets already include their own margins or background.
  const full = file.endsWith(".png") || file === "superpowers.svg";
  return [file.split(".")[0]!.replaceAll("-", ""), { src, full }];
}));

const aliases = new Map([
  ["cloudflaredocs", "cloudflare"], ["cloudflaredocumentation", "cloudflare"],
  ["gdrive", "googledrive"],
  ["microsoftlearn", "microsoft"], ["microsoftdocs", "microsoft"],
  ["noderepl", "nodejs"], ["node.js", "nodejs"], ["nodejsrepl", "nodejs"], ["node", "nodejs"],
  ["upstashcontext7", "context7"], ["atlassianrovo", "atlassian"],
]);

/** Only recognize whole service names, allowing common MCP registration conventions. */
export function brandOf(name: string) {
  const id = name.trim().toLowerCase().replace(/^mcp[ _-]+(?:server[ _-]+)?/, "")
    .replace(/[ _-]+mcp(?:[ _-]+server)?$/, "").replace(/[ _-]+/g, "");
  return marks.get(aliases.get(id) ?? id);
}
