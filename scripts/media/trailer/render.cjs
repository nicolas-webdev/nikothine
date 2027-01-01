// Renders the trailer frame by frame.
//   node scripts/media/trailer/render.cjs [out.mp4] [--fps 30] [--jobs 6]
//   node scripts/media/trailer/render.cjs out.mp4 --audio-only       (replace the soundtrack only)
//   node scripts/media/trailer/render.cjs --frames dir 3,7.5,12     (stills, with layout checks)
// Also writes assets/media/trailer-web.mp4 and trailer-poster.jpg unless --no-web.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { execFileSync, spawnSync } = require("node:child_process");
const { ROOT, playwright, out } = require("../lib.cjs");

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args.splice(i, 2)[1]; };
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? false : !!args.splice(i, 1); };
const fps = +opt("--fps", 30), jobs = +opt("--jobs", Math.max(2, Math.min(8, os.cpus().length - 2)));
const stills = opt("--frames"), noWeb = flag("--no-web"), audioOnly = flag("--audio-only");
const target = path.resolve((!stills && args[0]) || path.join(os.tmpdir(), "nikothine-trailer.mp4"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a], { stdio: "inherit" });

async function open(browser) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on("pageerror", (e) => { console.error(e); process.exit(1); });
  await page.goto(pathToFileURL(path.join(__dirname, "index.html")).href);
  await page.evaluate(() => window.ready);
  return page;
}

/** Layout problems in the current frame. */
function audit() {
  const found = [];
  const vis = (e) => { let o = 1; for (let n = e; n && n !== document.body; n = n.parentElement) o *= +getComputedStyle(n).opacity; return o > 0.9; };
  for (const sc of document.querySelectorAll(".scene")) {
    if (sc.style.display === "none") continue;
    const cards = [...sc.querySelectorAll(".card,.machine")].filter(vis).map((c) => c.getBoundingClientRect());
    for (const r of cards) if (r.left < 60 || r.top < 40 || r.right > 1860 || r.bottom > 1040) found.push(`card near edge ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
    for (const e of sc.querySelectorAll(".copy > *, .chip, .logo")) {
      if (!vis(e)) continue;
      const g = document.createRange(); g.selectNodeContents(e);
      let r = e.matches(".chip,.logo") ? e.getBoundingClientRect() : g.getBoundingClientRect();
      if (e.tagName === "H1") {
        const ws = [...e.querySelectorAll(".w")].map((w) => w.getBoundingClientRect());
        r = { left: Math.min(...ws.map((w) => w.left)), right: Math.max(...ws.map((w) => w.right)), top: Math.min(...ws.map((w) => w.top)), bottom: Math.max(...ws.map((w) => w.bottom)) };
      }
      const name = e.textContent.trim().slice(0, 24) || e.tagName;
      if (r.left < 60 || r.top < 40 || r.right > 1860 || r.bottom > 1040) found.push(`"${name}" near edge ${[r.left, r.top, r.right, r.bottom].map(Math.round)}`);
      for (const c of cards) if (r.left < c.right + 20 && r.right > c.left - 20 && r.top < c.bottom + 20 && r.bottom > c.top - 20) found.push(`"${name}" touches a card`);
    }
    const chips = [...sc.querySelectorAll(".chip,.machine")].filter(vis).map((c) => [c.textContent, c.getBoundingClientRect()]);
    chips.forEach(([a, r], i) => chips.slice(i + 1).forEach(([b, q]) => { if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top) found.push(`"${a}" overlaps "${b}"`); }));
  }
  return found;
}

(async () => {
  const browser = await playwright().chromium.launch({ args: ["--force-color-profile=srgb", "--hide-scrollbars"] });
  const first = await open(browser);
  const { duration, cues, scenes } = await first.evaluate(() => ({ duration: DURATION, cues: CUES, scenes: SCENES }));

  if (stills) {
    fs.mkdirSync(stills, { recursive: true });
    for (const [a, b] of scenes) for (let t = a + 1.5; t < b - 0.3; t += 0.5) {
      await first.evaluate((t) => seek(t), t);
      const f = await first.evaluate(audit);
      if (f.length) console.log(`${t}s: ${f.join("; ")}`);
    }
    for (const t of (args[0] || "").split(",").filter(Boolean).map(Number)) {
      await first.evaluate((t) => seek(t), t);
      await first.screenshot({ path: path.join(stills, `t${t.toFixed(2).padStart(5, "0")}.png`) });
    }
    await first.evaluate(() => showPoster());
    await first.screenshot({ path: path.join(stills, "poster.png") });
    return browser.close();
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "nk-trailer-"));
  fs.writeFileSync(path.join(work, "cues.json"), JSON.stringify(cues));
  execFileSync(process.execPath, [path.join(__dirname, "music.cjs"), path.join(work, "cues.json"), path.join(work, "raw.wav"), String(duration)]);
  // Two-pass loudness normalisation to -16 LUFS.
  const norm = "loudnorm=I=-16:TP=-1.5:LRA=11";
  const probe = spawnSync("ffmpeg", ["-hide_banner", "-i", path.join(work, "raw.wav"), "-af", `${norm}:print_format=json`, "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const m = JSON.parse(probe.slice(probe.lastIndexOf("{"), probe.lastIndexOf("}") + 1));
  ff("-i", path.join(work, "raw.wav"), "-af", `${norm}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`, "-ar", "48000", path.join(work, "music.wav"));

  if (audioOnly) {
    for (const [f, rate] of [[target, "192k"], ...(noWeb ? [] : [[out("assets/media/trailer-web.mp4"), "96k"]])]) {
      const tmp = path.join(work, "remux.mp4");
      ff("-i", f, "-i", path.join(work, "music.wav"), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", rate, "-shortest", "-movflags", "+faststart", tmp);
      fs.copyFileSync(tmp, f);
    }
    await browser.close();
    return fs.rmSync(work, { recursive: true, force: true });
  }

  const total = Math.round(duration * fps);
  let next = 0;
  const pages = [first, ...(await Promise.all(Array.from({ length: jobs - 1 }, () => open(browser))))];
  await Promise.all(pages.map(async (page) => {
    while (next < total) {
      const i = next++;
      await page.evaluate((t) => seek(t), i / fps);
      await page.screenshot({ path: path.join(work, `f${String(i).padStart(5, "0")}.png`) });
      if (i % (fps * 5) === 0) console.log(`frame ${i}/${total}`);
    }
  }));

  fs.mkdirSync(path.dirname(target), { recursive: true });
  const color = ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
  ff("-framerate", String(fps), "-i", path.join(work, "f%05d.png"), "-i", path.join(work, "music.wav"), ...color,
    "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-profile:v", "high", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", target);
  console.log(`${target} ${(fs.statSync(target).size / 1e6).toFixed(1)} MB`);

  if (!noWeb) {
    const web = out("assets/media/trailer-web.mp4");
    const v = ["-vf", "scale=1280:720:flags=lanczos,format=yuv420p", "-r", "30", "-c:v", "libx264", "-preset", "slow", "-b:v", "1050k", "-passlogfile", path.join(work, "pass")];
    ff("-i", target, ...v, "-pass", "1", "-an", "-f", "mp4", os.devNull);
    ff("-i", target, ...v, "-pass", "2", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", web);
    console.log(`${path.relative(ROOT, web)} ${(fs.statSync(web).size / 1e6).toFixed(1)} MB`);
    await first.evaluate(() => showPoster());
    await first.screenshot({ path: out("assets/media/trailer-poster.jpg"), type: "jpeg", quality: 86 });
  }
  await browser.close();
  fs.rmSync(work, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
