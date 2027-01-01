import path from "node:path";
import { buildSite } from "./site.mjs";
import { checkLinks, optionalMedia } from "./linkcheck.mjs";

const draft = process.argv.includes("--draft") || process.env.SITE_DRAFT === "1";
const out = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
const started = Date.now();
try {
  const r = await buildSite({ strict: !draft, ...(out ? { outDir: path.resolve(out) } : {}) });
  const errors = checkLinks(r.outDir, { allowMissing: r.trailerReady ? [] : optionalMedia });
  if (errors.length) {
    console.error(errors.join("\n"));
    if (!draft) process.exit(1);
  }
  console.log(`Built ${r.routes.length} pages in ${((Date.now() - started) / 1000).toFixed(1)}s → ${path.relative(process.cwd(), r.outDir) || "."}`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
