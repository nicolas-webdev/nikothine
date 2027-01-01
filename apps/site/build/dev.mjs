import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { site, siteRoot, repoRoot, languages } from "./config.mjs";
import { serve } from "./serve.mjs";

const outDir = path.join(siteRoot, "node_modules/.cache/dev");
const port = Number(process.env.PORT ?? 4321);
const clients = new Set();
let busy = false;
let again = false;

async function rebuild() {
  if (busy) return void (again = true);
  busy = true;
  try {
    // A child process picks up edits to the build modules.
    const r = spawnSync(process.execPath, [path.join(siteRoot, "build/build.mjs"), "--draft", `--out=${outDir}`], { stdio: "inherit" });
    if (r.status === 0) for (const c of clients) c.write("data: reload\n\n");
  } finally {
    busy = false;
    if (again) {
      again = false;
      rebuild();
    }
  }
}

await rebuild();
let timer;
const later = () => {
  clearTimeout(timer);
  timer = setTimeout(rebuild, 200);
};
for (const d of [path.join(siteRoot, "src"), path.join(siteRoot, "build"), ...["docs", "assets"].map((d) => path.join(repoRoot, d))]) {
  if (fs.existsSync(d)) fs.watch(d, { recursive: true }, later);
}
for (const { changelogFile } of Object.values(languages)) fs.watchFile(path.join(repoRoot, changelogFile), { interval: 1000 }, later);
await serve(outDir, port, { clients });
console.log(`Dev server on http://127.0.0.1:${port}${site.base}/`);
