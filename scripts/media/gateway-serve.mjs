// Bundles and serves the demo gateway dashboard. Usage: node scripts/media/gateway-serve.mjs
import { readFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(resolve(process.env.NIKOTHINE_MEDIA_APP || join(here, "../..")), "apps/gateway");
const { build } = await import(pathToFileURL(createRequire(join(root, "package.json")).resolve("vite")).href);
const common = { root, configFile: false, logLevel: "error", publicDir: false, mode: "production" };

const ui = await build({ ...common, build: { write: false, minify: true, target: "es2022", lib: { entry: join(root, "src/ui/main.ts"), formats: ["iife"], name: "gateway", fileName: "app" } } });
const assets = { js: (Array.isArray(ui) ? ui[0] : ui).output[0].code, css: readFileSync(join(root, "src/ui/style.css"), "utf8"), icon: readFileSync(join(root, "src/ui/icon.svg"), "utf8") };
const outDir = mkdtempSync(join(tmpdir(), "nikothine-gw-"));
await build({
  ...common,
  resolve: { alias: { "@gw": join(root, "src") } },
  plugins: [{ name: "assets", resolveId: (id) => (id === "virtual:assets" ? "\0assets" : null), load: (id) => (id === "\0assets" ? `export default ${JSON.stringify(assets)};` : null) }],
  ssr: { noExternal: true, target: "node" },
  build: { ssr: join(here, "gateway-demo.mjs"), outDir, target: "node22", minify: false, rolldownOptions: { output: { format: "es", entryFileNames: "index.mjs", codeSplitting: false } } },
});
await import(pathToFileURL(join(outDir, "index.mjs")).href);
