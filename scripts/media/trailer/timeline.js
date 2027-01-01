// Deterministic timeline for the nikothine trailer. window.seek(t) draws the frame at t seconds.
// Open index.html in a browser to preview in real time; render.cjs steps through it frame by frame.
const W = 1920, H = 1080, DURATION = 48;
const B = window.BOXES, BR = window.BRAND;
const stage = document.getElementById("stage");

// ---------- helpers ----------
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const outExpo = (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k));
const outCubic = (k) => 1 - Math.pow(1 - k, 3);
const inCubic = (k) => k * k * k;
const inOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const outBack = (k) => { const c = 1.5; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
const p = (t, a, d, e = outCubic) => e(clamp((t - a) / d));
let seed = 11;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

function el(parent, cls = "", html = "", style = {}) {
  const e = document.createElement("div");
  e.className = cls; e.innerHTML = html; Object.assign(e.style, style);
  parent.append(e);
  return e;
}
const px = (v) => `${v}px`;
function set(e, { x = 0, y = 0, s = 1, r = 0, o = 1 } = {}) {
  e.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${s.toFixed(4)}) rotate(${r.toFixed(2)}deg)`;
  e.style.opacity = clamp(o).toFixed(3);
}
const rise = (e, t, a, d = 0.8, dist = 50) => { const k = p(t, a, d, outExpo); set(e, { y: (1 - k) * dist, o: p(t, a, d * 0.5), s: 0.97 + 0.03 * k }); };

const cues = [];
const cue = (t, kind) => cues.push({ t: +t.toFixed(3), kind });

/** Headline whose words rise one by one. */
function copy(parent, { x, y, w, eyebrow, title, sub, center, size }) {
  const box = el(parent, "copy" + (center ? " center" : ""), "", center ? { top: px(y) } : { left: px(x), top: px(y), width: px(w) });
  const eb = eyebrow ? el(box, "eyebrow", eyebrow) : null;
  const h = document.createElement("h1");
  if (size) h.style.fontSize = px(size);
  h.innerHTML = title.split("\n").map((l) => `<span class="line">${l.split(" ").map((word) => `<span class="w">${word}</span>`).join(" ")}</span>`).join("");
  box.append(h);
  const words = [...h.querySelectorAll(".w")];
  const sb = sub ? el(box, "sub", sub) : null;
  return (t, a = 0.15) => {
    if (!center && box.offsetHeight) box.style.top = px(Math.round((H - box.offsetHeight) / 2));
    if (eb) rise(eb, t, a, 0.7, 20);
    words.forEach((wd, i) => { const k = p(t, a + 0.08 + i * 0.07, 0.8, outExpo); wd.style.transform = `translateY(${((1 - k) * 115).toFixed(2)}%)`; });
    if (sb) rise(sb, t, a + 0.45, 0.8, 24);
  };
}

const src = (n) => (n.endsWith(".png") ? `../../../assets/screenshots/${n}` : `shots/${n}.webp`);
const sizeOf = (n) => B[n]?.size || [1280, 800];

/** A window onto a screenshot. look(cx, cy, zoom) aims the camera; zoom 1 fits the crop width. */
function card(parent, name, x, y, w, crop) {
  const [iw, ih] = sizeOf(name);
  crop = crop || [0, 0, iw, ih];
  const k = w / crop[2], h = crop[3] * k;
  const box = el(parent, "card", "", { left: px(x), top: px(y), width: px(w), height: px(h) });
  const cam = el(box, "cam", "", { width: px(iw), height: px(ih) });
  const add = (n) => { const i = new Image(); i.src = src(n); i.style.width = px(sizeOf(n)[0]); cam.append(i); return i; };
  const img = add(name);
  const c = { box, cam, img, add, k, w, h, x, y, crop };
  c.look = (cx = crop[0] + crop[2] / 2, cy = crop[1] + crop[3] / 2, z = 1) => {
    const s = k * z;
    cam.style.transform = `translate(${(w / 2 - cx * s).toFixed(2)}px,${(h / 2 - cy * s).toFixed(2)}px) scale(${s.toFixed(5)})`;
  };
  c.look();
  return c;
}
const mid = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
/** Where the pointer rests on a button, clear of its label. */
const aim = (r) => [r[0] + r[2] * 0.5 + Math.min(r[2] * 0.3, 90), r[1] + r[3] * 0.72];
/** Entrance plus a slow push-in, so nothing inside the card is cropped. */
function drift(c, t, a, len, { dx = 0, dy = 0, from = 1, to = 1.035, o = 1 } = {}) {
  const k = p(t, a, 0.9, outExpo), d = p(t, a, len - a, (x) => x);
  set(c.box, { x: dx * d, y: (1 - k) * 60 + dy * d, s: (0.97 + 0.03 * k) * lerp(from, to, d), o: p(t, a, 0.4) * o });
}
const grow = ([x, y, w, h], g) => [x - g, y - g, w + 2 * g, h + 2 * g];

function ring(c, r, g = 4) {
  const [x, y, w, h] = grow(r, g);
  return el(c.cam, "ring", "", { left: px(x), top: px(y), width: px(w), height: px(h) });
}

/** A pointer that travels through [time, x, y] stops and clicks at given times. */
function cursor(c, path, clicks, sceneStart) {
  const e = el(c.cam, "cursor", `<svg viewBox="0 0 26 26" width="26" height="26"><path d="M4 2v19l5-4.6 3.3 7.4 3.2-1.4-3.2-7.2H19z" fill="#17191a" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`);
  const ripples = clicks.map((t) => { cue(sceneStart + t, "click"); return el(c.cam, "ripple"); });
  const at = (t) => {
    let i = 0;
    while (i < path.length - 2 && t > path[i + 1][0]) i++;
    const [a, b] = [path[i], path[i + 1]];
    const k = inOut(clamp((t - a[0]) / (b[0] - a[0])));
    return [lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  };
  return (t) => {
    const [x, y] = at(t);
    let press = 0;
    clicks.forEach((ct, i) => {
      const k = clamp((t - ct) / 0.5);
      const [rx, ry] = at(ct);
      ripples[i].style.left = px(rx); ripples[i].style.top = px(ry);
      set(ripples[i], { s: 0.3 + outCubic(k) * 1.1, o: t < ct ? 0 : 1 - k });
      press = Math.max(press, 1 - Math.abs(t - ct) / 0.12);
    });
    set(e, { x: x - 4, y: y - 2, s: 1 - 0.18 * clamp(press), o: p(t, path[0][0] - 0.3, 0.3) });
  };
}

let gid = 0;
/** The logo as inline SVG with animatable parts. */
function logo(parent, height, { word = "#17191a", mono } = {}) {
  const id = `g${gid++}`;
  const k = 96 / 248, mw = 256 * k, gap = 30, t = (96 * 0.6) / BR.word.xh;
  const base = 48 + (BR.word.xh * t) / 2 + 6, total = mw + gap + BR.word.w * t;
  const fill = mono || `url(#${id})`;
  const wrap = el(parent, "", `<svg class="logo" viewBox="0 0 ${total} 96" width="${(total * height) / 96}" height="${height}">
    <defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="248"><stop stop-color="#2fc184"/><stop offset="1" stop-color="#0c7a4a"/></linearGradient>
    <clipPath id="${id}c"><rect x="${mw + 6}" y="-40" width="${total}" height="180"/></clipPath></defs>
    <g class="mark"><g transform="scale(${k})"><path class="door" d="${BR.door}" fill="${fill}"/><path class="dot" d="${BR.dot}" fill="${fill}"/></g></g>
    <g clip-path="url(#${id}c)"><g class="word"><path transform="translate(${mw + gap} ${base}) scale(${t})" d="${BR.word.d}" fill="${word}"/></g></g></svg>`,
    { position: "absolute", width: px((total * height) / 96), height: px(height) });
  const q = (s) => wrap.querySelector(s);
  const width = (total * height) / 96;
  return {
    wrap, width,
    /** a: door appears, b: word slides out. */
    draw(time, a, b, cx, cy) {
      const km = p(time, a, 0.9, outBack), kd = p(time, a + 0.35, 0.7, outBack), kw = p(time, b, 1.0, outExpo);
      const shift = ((total - mw) / 2) * (1 - kw);
      wrap.style.left = px(cx - width / 2); wrap.style.top = px(cy - height / 2);
      q(".mark").setAttribute("transform", `translate(${shift + mw / 2} 48) scale(${Math.max(0.001, 0.6 + 0.4 * km)}) translate(${-mw / 2} -48)`);
      q(".mark").style.opacity = p(time, a, 0.3);
      q(".dot").setAttribute("transform", `translate(128 209) scale(${Math.max(0.001, kd)}) translate(-128 -209)`);
      q(".word").setAttribute("transform", `translate(${shift - (1 - kw) * 120} 0)`);
      q(".word").style.opacity = p(time, b + 0.1, 0.5);
      wrap.querySelector("clipPath rect").setAttribute("x", mw + 6 + shift);
    },
  };
}

const glow = el(stage, "glow");
const scenes = [];
function scene(start, end, cls, build) {
  const root = el(stage, "scene " + cls);
  const inner = el(root, "", "", { position: "absolute", inset: 0 });
  const draw = build(inner, start, end - start);
  scenes.push({ start, end, root, inner, draw, cls });
  if (start > 0) cue(start, "whoosh");
}

// ---------- 1. scattered configs ----------
scene(0, 5, "", (root) => {
  const items = [
    ["~/.claude/skills", ""], ["~/.codex/config.toml", ""], ["~/.claude.json", ""], ["~/.grok/config.toml", "warn"],
    ["~/.agents/skills", ""], ["~/.claude/CLAUDE.md", ""], ["~/.codex/AGENTS.md", "warn"], ["~/.config/opencode/opencode.json", ""],
    ["~/.fx/mcp.json", ""], ["~/.codex/skills", "bad"], ["~/.gemini/config/skills", ""], ["~/.fx/AGENTS.md", ""],
  ];
  const spots = [[340, 130], [960, 110], [1560, 150], [320, 270], [1600, 290], [290, 800], [1640, 790], [960, 830], [420, 950], [1060, 975], [1560, 950], [1620, 660]];
  spots[11] = [330, 670];
  const chips = items.map(([text, kind], i) => {
    const e = el(root, "chip " + kind, `<i></i>${text}`);
    return { e, x: spots[i][0], y: spots[i][1], r: (rand() - 0.5) * 12, dx: (rand() - 0.5) * 50, dy: (rand() - 0.5) * 30, a: 0.1 + i * 0.16, ph: rand() * 6 };
  });
  chips.forEach((c, i) => i % 2 === 0 && cue(c.a, "tick"));
  const text = copy(root, { center: true, y: 400, title: "Every agent keeps\nits own setup.", size: 104 });
  return (t) => {
    text(t, 0.5);
    const gather = p(t, 4.1, 0.9, inCubic);
    for (const c of chips) {
      const k = p(t, c.a, 0.9, outExpo);
      const w = c.e.offsetWidth, h = c.e.offsetHeight;
      const fx = c.x + c.dx * t * 0.4 + Math.sin(t * 0.9 + c.ph) * 8, fy = c.y + c.dy * t * 0.4 + Math.cos(t * 0.8 + c.ph) * 8;
      const x = lerp(lerp(fx, W / 2, 0.25 * (1 - k)), W / 2, gather), y = lerp(lerp(fy, H / 2, 0.25 * (1 - k)), H / 2, gather);
      set(c.e, { x: x - w / 2, y: y - h / 2, r: c.r * (1 - gather), s: lerp(0.85 + 0.15 * k, 0.2, gather), o: p(t, c.a, 0.4) * (1 - p(t, 4.6, 0.35)) });
    }
    set(root.querySelector(".copy"), { o: 1 - p(t, 4.0, 0.4), s: 1 - 0.05 * p(t, 4.0, 0.5) });
  };
});

// ---------- 2. logo ----------
scene(5, 9, "", (root, s) => {
  const L = logo(root, 190);
  cue(s + 0.05, "chime");
  const tag = el(root, "copy center", `<div class="sub" style="font-size:46px">One home for every coding agent's setup</div>`, { top: "640px" });
  return (t) => { L.draw(t, 0.05, 0.9, W / 2, 480); rise(tag, t, 1.6, 0.9, 30); };
});

// ---------- 3. see everything ----------
scene(9, 15, "", (root, s) => {
  const text = copy(root, { x: 120, y: 330, w: 560, eyebrow: "Overview", title: "See what\nevery agent\nhas.", sub: "Skills, MCP servers and instructions, read from each agent's own folders." });
  const group = el(root, "", "", { position: "absolute", inset: 0 });
  const cards = [0, 1, 2, 3, 4].map((i) => {
    const r = B.home["a" + i], w = 500;
    const col = i % 2, row = Math.floor(i / 2);
    cue(s + 0.5 + i * 0.15, "tick");
    return card(group, "home", 770 + col * 530 + (i === 4 ? 265 : 0), 250 + row * 205, w, r);
  });
  const table = card(root, "skills", 730, 285, 1080, B.skills.table);
  cue(s + 2.8, "soft");
  return (t) => {
    text(t);
    cards.forEach((c, i) => rise(c.box, t, 0.5 + i * 0.15, 0.8, 60));
    const sw = p(t, 2.6, 0.35, inOut);
    set(group, { o: 1 - sw, s: 1 - 0.06 * sw });
    drift(table, t, 2.95, 6, { from: 0.97, to: 1.03, dx: -10 });
  };
});

// ---------- 4. fix with preview and undo ----------
scene(15, 21.5, "", (root, s) => {
  const text = copy(root, { x: 120, y: 330, w: 580, eyebrow: "Problems", title: "Preview\nthe fix.\nUndo it later.", sub: "See every line that changes. The original is kept." });
  const R = B.repair, F = B.repaired;
  // The top edge sits in the blank gap above the "Check first" line.
  const top = R.diff[1] - 44;
  const crop = [R.foot[0] - 8, top, R.foot[2] + 16, R.foot[1] + R.foot[3] + 8 - top];
  const before = card(root, "repair", 770, 0, 1040, crop);
  before.box.style.top = px((H - before.h) / 2);
  const [ox, oy] = aim(R.ok);
  const c1 = cursor(before, [[1.2, crop[0] + 420, crop[1] + 150], [2.2, ox, oy], [4, ox, oy]], [2.4], s);
  const hl = ring(before, R.diff, 3);
  cue(s + 2.6, "done");

  const head = card(root, "repaired", 770, 330, 1040, [F.list[0] - 24, F.title[1] - 40, F.list[2] + 48, F.list[1] + F.list[3] + 60 - (F.title[1] - 40)]);
  const fc = [F.list[0] - 24, F.foot[1] + 2, F.list[2] + 48, F.foot[3] - 4];
  const foot = card(root, "repaired", 770, 330 + head.h + 36, 1040, fc);
  foot.box.style.borderRadius = "14px";
  const [ux, uy] = aim(F.ok);
  const c2 = cursor(foot, [[3.6, ux - 260, uy + 10], [4.6, ux, uy], [7, ux, uy]], [4.9], s);
  const ur = ring(foot, F.ok, 3);
  return (t) => {
    text(t);
    const sw = p(t, 2.6, 0.3, inOut);
    if (t < 2.6) drift(before, t, 0.35, 6); else set(before.box, { o: 1 - sw, s: 1 - 0.04 * sw });
    hl.style.opacity = p(t, 1.0, 0.4) * (1 - p(t, 2.2, 0.3));
    c1(t);
    rise(head.box, t, 2.9, 0.8, 50);
    rise(foot.box, t, 3.05, 0.8, 50);
    c2(t);
    ur.style.opacity = p(t, 3.8, 0.4);
  };
});

// ---------- 5. install once ----------
scene(21.5, 27, "green", (root, s) => {
  const text = copy(root, { x: 130, y: 340, w: 640, eyebrow: "Discover", title: "Install once\nfor every agent.", size: 80, sub: "Check a skill, pick your agents and add it in one step." });
  const A = B["install-all"], O = B["install-one"];
  const crop = [0, A.agents[1] - 24, A.size[0], A.size[1] - A.agents[1] + 24];
  const c = card(root, "install-all", 860, 0, 940, crop);
  c.box.style.top = px((H - c.h) / 2);
  const cover = el(c.cam, "", "", { position: "absolute", inset: 0, background: "#fff" });
  const one = c.add("install-one");
  cover.append(one);
  const [ax, ay] = aim(O.all), [ox, oy] = aim(A.ok);
  const short = (O.size[1] - crop[1]) * c.k;
  const cur = cursor(c, [[0.9, 380, 420], [1.7, ax, ay], [2.3, ax, ay], [3.3, ox, oy], [6, ox, oy]], [1.85, 3.5], s);
  cue(s + 3.7, "done");
  const hl = ring(c, [A.agents[0], A.agents[1] + 164, A.agents[2], A.ok[1] - A.agents[1] - 164 - 92], 4);
  return (t) => {
    text(t);
    drift(c, t, 0.3, 5.5, { to: 1.02 });
    const hh = lerp(short, c.h, p(t, 1.95, 0.6, inOut));
    c.box.style.height = px(hh); c.box.style.top = px((H - hh) / 2);
    cover.style.opacity = 1 - p(t, 1.95, 0.15);
    cur(t);
    hl.style.opacity = p(t, 2.3, 0.4) * (1 - p(t, 3.3, 0.3));
  };
});

// ---------- 6. profiles ----------
scene(27, 32, "", (root, s) => {
  const text = copy(root, { center: true, y: 80, title: "A profile for each kind of work.", sub: "Turn a whole set of skills on or off together.", size: 76 });
  const L = B.profiles.list;
  const list = card(root, "profiles", 150, 400, 1180, L);
  const hl = ring(list, B.profiles.row, -4);
  const T = B["profile-turn"];
  const dlg = card(root, "profile-turn", 1040, 340, 780);
  const [rx, ry] = [B.profiles.row[0] + 340, mid(B.profiles.row)[1]];
  const c1 = cursor(list, [[0.9, rx + 260, ry + 120], [1.6, rx, ry], [6, rx, ry]], [1.75], s);
  const [ox, oy] = aim(T.ok);
  const c2 = cursor(dlg, [[2.7, ox - 220, oy - 140], [3.5, ox, oy], [6, ox, oy]], [3.7], s);
  cue(s + 3.8, "done");
  return (t) => {
    text(t);
    const k = p(t, 0.35, 0.9, outExpo), shift = p(t, 1.9, 0.8, inOut);
    set(list.box, { x: lerp(220, -40, shift), y: (1 - k) * 60, o: p(t, 0.35, 0.4) });
    hl.style.opacity = p(t, 1.6, 0.3);
    c1(t);
    if (t > 2.1) list.cam.querySelector(".cursor").style.opacity = 1 - p(t, 2.1, 0.3);
    rise(dlg.box, t, 2.1, 0.9, 80);
    c2(t);
  };
});

// ---------- 7. sync ----------
scene(32, 37.5, "dark", (root, s) => {
  const text = copy(root, { center: true, y: 80, title: "The same setup on every machine.", sub: "Sync through your own private GitHub repository.", size: 76 });
  const S = B.sync;
  const flow = card(root, "sync-dark.png", 260, 330, 1400, S.flow);
  const [ox, oy] = aim(S.ok);
  const cur = cursor(flow, [[1.0, ox - 300, oy - 60], [1.9, ox, oy], [6, ox, oy]], [2.1], s);
  const icon = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#e8eaea" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>`;
  const names = ["This Mac", "mac-studio", "build-server"];
  const ms = names.map((n, i) => { cue(s + 2.6 + i * 0.3, i === 2 ? "done" : "tick"); return el(root, "machine", `<b>${icon}</b>${n}<i></i>`); });
  const lines = el(root, "", `<svg width="1920" height="1080" style="position:absolute;inset:0"><g fill="none" stroke="#55cd98" stroke-width="3" stroke-linecap="round" opacity=".7">${[0, 1, 2].map(() => "<path/>").join("")}</g></svg>`);
  root.insertBefore(lines, ms[0]);
  const paths = [...lines.querySelectorAll("path")];
  const xs = [520, 960, 1400], y0 = 330 + flow.h, y1 = 830;
  paths.forEach((pa, i) => { pa.setAttribute("d", `M960 ${y0} C960 ${y0 + 90} ${xs[i]} ${y1 - 90} ${xs[i]} ${y1}`); pa.setAttribute("pathLength", 1); pa.style.strokeDasharray = 1; });
  return (t) => {
    text(t);
    rise(flow.box, t, 0.35, 0.9, 60);
    cur(t);
    ms.forEach((m, i) => {
      const a = 2.5 + i * 0.3, k = p(t, a, 0.8, outExpo);
      set(m, { x: xs[i] - m.offsetWidth / 2, y: y1 + (1 - k) * 30, o: p(t, a, 0.4) });
      paths[i].style.strokeDashoffset = 1 - p(t, a - 0.3, 0.6, inOut);
      paths[i].style.opacity = t < a - 0.3 ? 0 : 1;
    });
  };
});

// ---------- 8. shared connectors ----------
scene(37.5, 43.5, "dark", (root, s) => {
  const text = copy(root, { x: 120, y: 300, w: 600, eyebrow: "Shared connectors", title: "Sign in once.\nApprove risky\ncalls.", sub: "With a gateway you host. Zapier MCP is an option without hosting.", size: 80 });
  const list = card(root, "gateway-dark.png", 830, 215, 970, B.gateway.list);
  const A = B.approvals;
  const ap = card(root, "approvals", 830, 215 + list.h + 50, 970, A.first);
  const [ox, oy] = aim(A.ok);
  const cur = cursor(ap, [[1.8, ox - 280, oy - 80], [2.8, ox, oy], [6, ox, oy]], [3.0], s);
  const done = card(root, "approved", 830, 215 + list.h + 50, 970, B.approved.recent);
  cue(s + 3.3, "done");
  return (t) => {
    text(t);
    const lift = p(t, 3.3, 0.8, inOut) * ((ap.h - done.h) / 2);
    const kl = p(t, 0.35, 0.9, outExpo);
    set(list.box, { y: (1 - kl) * 60 + lift, o: p(t, 0.35, 0.4) });
    if (t < 3.2) rise(ap.box, t, 0.9, 0.9, 60); else { const k = p(t, 3.2, 0.3, inOut); set(ap.box, { o: 1 - k, s: 1 - 0.05 * k }); }
    cur(t);
    set(done.box, { y: lift + (1 - p(t, 3.5, 0.8, outExpo)) * 40, o: p(t, 3.5, 0.4) });
  };
});

// ---------- 9. end card ----------
scene(43.5, DURATION, "", (root, s) => {
  const L = logo(root, 150);
  cue(s + 0.1, "end");
  const tag = el(root, "copy center", `<div style="font-size:52px;font-weight:600;letter-spacing:-.02em">One home for every coding agent's setup</div>`, { top: "510px" });
  const url = el(root, "copy center", `<span class="pill">nicolas-webdev.github.io/nikothine</span>`, { top: "626px" });
  const free = el(root, "copy center", `<div class="sub" style="margin-top:0!important;font-size:32px">Free and open source</div>`, { top: "736px" });
  return (t) => { L.draw(t, 0.1, 0.6, W / 2, 370); rise(tag, t, 1.1, 0.9, 30); rise(url, t, 1.5, 0.9, 30); rise(free, t, 1.8, 0.9, 20); };
});

// ---------- poster (not part of the film) ----------
const poster = el(stage, "scene");
{
  const L = logo(poster, 64);
  L.draw(10, 0, 0, W / 2, 120);
  copy(poster, { center: true, y: 200, title: "Every coding agent. One setup.", size: 92 })(10);
  card(poster, "home", 260, 380, 1400);
}
window.showPoster = () => { seek(0); scenes.forEach((s) => (s.root.style.display = "none")); poster.style.display = "block"; };

// ---------- driver ----------
function seek(t) {
  t = clamp(t, 0, DURATION);
  poster.style.display = "none";
  set(glow, { x: 300 + Math.sin(t * 0.15) * 500, y: 100 + Math.cos(t * 0.11) * 250 });
  scenes.forEach((sc, i) => {
    const last = i === scenes.length - 1;
    const tail = last ? 0 : 0.45;
    const on = t >= sc.start && t < sc.end + tail;
    sc.root.style.display = on ? "block" : "none";
    if (!on) return;
    const local = t - sc.start, len = sc.end - sc.start;
    sc.draw(local);
    const next = scenes[i + 1];
    // Coloured scenes fade their ground in over the previous one.
    sc.root.style.opacity = sc.cls ? p(local, 0, 0.4, inOut) : 1;
    const leave = last ? 0 : p(local, len - 0.3, 0.35, inCubic);
    sc.inner.style.opacity = 1 - leave;
    const push = i > 1 && !last ? 0.02 * clamp(local / len) : 0;
    sc.inner.style.transform = `scale(${(1 + push + 0.025 * leave).toFixed(5)})`;
    if (!last && sc.cls && !(next && next.cls)) sc.root.style.opacity = Math.min(+sc.root.style.opacity, 1 - p(local, len - 0.05, 0.45, inOut));
  });
}

window.seek = seek;
window.DURATION = DURATION;
window.CUES = cues.sort((a, b) => a.t - b.t);
window.SCENES = scenes.map((s) => [s.start, s.end]);
window.ready = Promise.all([...document.images].map((i) => i.decode()));

if (!navigator.webdriver || location.hash === "#play") {
  const t0 = performance.now();
  const loop = () => { seek(((performance.now() - t0) / 1000) % DURATION); requestAnimationFrame(loop); };
  window.ready.then(loop);
}
