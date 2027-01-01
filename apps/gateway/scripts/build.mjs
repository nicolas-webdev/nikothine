import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Vite sets NODE_ENV=production in this process; the dev server should see the caller's value.
const childEnv = { ...process.env };
const { build } = await import("vite");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dev = process.argv.includes("--dev");
const server = process.argv.includes("--server");
const common = { root, configFile: false, logLevel: "warn", publicDir: false, mode: "production" };

const ui = await build({
  ...common,
  build: {
    write: false,
    minify: true,
    target: "es2022",
    lib: { entry: join(root, "src/ui/main.ts"), formats: ["iife"], name: "gateway", fileName: "app" },
  },
});
const assets = {
  js: (Array.isArray(ui) ? ui[0] : ui).output[0].code,
  css: readFileSync(join(root, "src/ui/style.css"), "utf8"),
  // A copy of assets/icon.svg, so this folder builds on its own.
  icon: readFileSync(join(root, "src/ui/icon.svg"), "utf8"),
};

const out = join(root, ".vercel/output");
const outDir = dev ? join(root, "dist/dev") : server ? join(root, "dist/server") : join(out, "functions/index.func");
if (!dev && !server) rmSync(out, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
  ...common,
  plugins: [
    {
      name: "assets",
      resolveId: (id) => (id === "virtual:assets" ? "\0assets" : null),
      load: (id) => (id === "\0assets" ? `export default ${JSON.stringify(assets)};` : null),
    },
  ],
  ssr: { noExternal: true, target: "node" },
  build: {
    ssr: join(root, dev ? "src/dev.ts" : server ? "src/server.ts" : "src/vercel.ts"),
    outDir,
    emptyOutDir: true,
    target: server ? "node24" : "node22",
    minify: false,
    rolldownOptions: { output: { format: "es", entryFileNames: "index.mjs", codeSplitting: false } },
  },
});

if (dev) {
  const child = spawn(process.execPath, [join(outDir, "index.mjs")], { stdio: "inherit", env: childEnv });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
  child.on("exit", (code) => process.exit(code ?? 0));
} else if (server) {
  console.log("Built dist/server/index.mjs. Start it with `npm start`.");
} else {
  const major = Number(process.versions.node.split(".")[0]);
  const runtime = `nodejs${major >= 26 ? 26 : major >= 24 ? 24 : 22}.x`;
  const json = (file, v) => writeFileSync(file, JSON.stringify(v, null, 2) + "\n");
  json(join(outDir, ".vc-config.json"), {
    runtime,
    handler: "index.mjs",
    launcherType: "Nodejs",
    shouldAddHelpers: false,
    supportsResponseStreaming: true,
    maxDuration: 120,
  });
  // One function serves every path, including /.well-known/* and nested routes.
  json(join(out, "config.json"), { version: 3, routes: [{ src: "/(.*)", dest: "/index" }] });
  console.log(`Built .vercel/output (${runtime})`);
}
