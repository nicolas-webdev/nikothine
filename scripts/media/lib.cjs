// Shared helpers for the media scripts. Needs Playwright on NODE_PATH.
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");

function playwright() {
  try { return require("playwright"); } catch {
    console.error("Playwright is missing. Install it or put its node_modules on NODE_PATH.");
    process.exit(1);
  }
}

function out(...parts) {
  const file = path.join(ROOT, ...parts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

/** Shrinks a PNG in place. Falls back to a 256-colour palette above `limit` bytes. */
function optimize(file, limit = 480_000) {
  const tmp = file + ".tmp.png";
  const magick = (...a) => execFileSync("magick", [file, "-strip", "-define", "png:compression-level=9", "-define", "png:compression-filter=5", ...a, tmp]);
  try {
    magick();
    if (fs.statSync(tmp).size < fs.statSync(file).size) fs.renameSync(tmp, file);
    if (fs.statSync(file).size > limit) {
      magick("-dither", "FloydSteinberg", "-colors", "256", "-define", "png:color-type=3");
      if (fs.statSync(tmp).size < fs.statSync(file).size) fs.renameSync(tmp, file);
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  } finally { fs.rmSync(tmp, { force: true }); }
}

module.exports = { ROOT, playwright, out, optimize };
