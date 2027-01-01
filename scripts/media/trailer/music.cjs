// Synthesizes the trailer's music bed and transition sounds. Everything here is generated; no samples.
// Usage: node music.cjs cues.json out.wav [seconds]
const fs = require("node:fs");

const SR = 48000, BPM = 120, BEAT = 60 / BPM, BAR = BEAT * 4;
const [cueFile, outFile, secs = "48"] = process.argv.slice(2);
const cues = JSON.parse(fs.readFileSync(cueFile, "utf8"));
const DUR = +secs, N = Math.ceil(DUR * SR);
const L = new Float32Array(N), R = new Float32Array(N);
const sendL = new Float32Array(N), sendR = new Float32Array(N);

let seed = 2027;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function put(i, v, pan = 0, send = 0) {
  if (i < 0 || i >= N) return;
  const l = v * Math.cos(((pan + 1) * Math.PI) / 4), r = v * Math.sin(((pan + 1) * Math.PI) / 4);
  L[i] += l; R[i] += r;
  if (send) { sendL[i] += l * send; sendR[i] += r * send; }
}
function voice(t, len, fn, pan = 0, send = 0) {
  const s = Math.floor(t * SR), n = Math.floor(len * SR);
  for (let i = 0; i < n; i++) put(s + i, fn(i / SR, i), pan, send);
}

// Fmaj9, Am7, Dm9, G6sus -> C. Two bars each would be slow; one bar each.
const CHORDS = [[53, 57, 60, 64, 67], [48, 55, 59, 62, 64], [50, 57, 60, 64, 65], [55, 59, 62, 64, 69]];
const ROOTS = [41, 36, 38, 43];

function pad(t, len, notes, amp) {
  notes.forEach((m, j) => {
    const f = hz(m), pan = (j / (notes.length - 1) - 0.5) * 1.2, ph = j * 1.3;
    voice(t, len + 1.2, (x) => {
      const env = Math.min(1, x / 0.7) * (x > len ? Math.max(0, 1 - (x - len) / 1.2) : 1);
      const w = 2 * Math.PI * f * x;
      return amp * env * (Math.sin(w + ph) + 0.6 * Math.sin(w * 1.004 + ph * 2) + 0.6 * Math.sin(w * 0.996) + 0.18 * Math.sin(2 * w)) * 0.45;
    }, pan, 0.5);
  });
}
function pluck(t, m, amp, pan) {
  const f = hz(m);
  voice(t, 1.2, (x) => {
    const w = 2 * Math.PI * f * x, env = Math.min(1, x / 0.004) * Math.exp(-x * 6);
    return amp * env * (Math.sin(w + 1.2 * Math.exp(-x * 14) * Math.sin(2 * w)) + 0.2 * Math.sin(3 * w) * Math.exp(-x * 10));
  }, pan, 0.45);
}
function bell(t, m, amp, pan = 0) {
  const f = hz(m);
  voice(t, 3, (x) => {
    const w = 2 * Math.PI * f * x;
    return amp * Math.min(1, x / 0.003) * (Math.sin(w) * Math.exp(-x * 2.2) + 0.35 * Math.sin(w * 2.76) * Math.exp(-x * 5) + 0.15 * Math.sin(w * 5.4) * Math.exp(-x * 9));
  }, pan, 0.7);
}
function bass(t, len, m, amp) {
  const f = hz(m);
  voice(t, len, (x) => {
    const w = 2 * Math.PI * f * x, env = Math.min(1, x / 0.02) * Math.min(1, (len - x) / 0.08) * (0.6 + 0.4 * Math.exp(-x * 3));
    return amp * env * (Math.sin(w) + 0.3 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w));
  });
}
function kick(t, amp) {
  let ph = 0;
  voice(t, 0.4, (x) => { ph += (2 * Math.PI * (48 + 90 * Math.exp(-x * 30))) / SR; return amp * Math.sin(ph) * Math.exp(-x * 11) * Math.min(1, x / 0.002); });
}
function hat(t, amp, pan, decay = 60) {
  let prev = 0;
  voice(t, 0.25, (x) => { const n = noise(), v = n - prev; prev = n; return amp * v * Math.exp(-x * decay); }, pan, 0.1);
}
function snap(t, amp) {
  let lp = 0, hp = 0;
  voice(t, 0.3, (x) => { const n = noise(); lp += 0.35 * (n - lp); hp += 0.08 * (lp - hp); return amp * (lp - hp) * Math.exp(-x * 22); }, 0.1, 0.4);
}
function whoosh(t, amp, len = 0.9) {
  let a = 0, b = 0;
  const s = Math.floor((t - len * 0.6) * SR), n = Math.floor(len * SR);
  for (let i = 0; i < n; i++) {
    const k = i / n, env = Math.pow(Math.sin(Math.PI * Math.pow(k, 1.35)), 2);
    const c = 0.02 + 0.16 * env;
    a += c * (noise() - a); b += c * 0.3 * (a - b);
    put(s + i, amp * env * (a - b) * 2.2, -0.6 + 1.2 * k, 0.3);
  }
}

// Arrangement. Sections follow the scenes: intro to 5 s, groove from 9 s, outro from 43.5 s.
const GROOVE = 9, OUTRO = 43.5;
pad(0, 5, [57, 60, 64, 67], 0.05);
[76, 72, 79, 74, 81, 77].forEach((m, i) => pluck(0.4 + i * 0.7, m, 0.035, i % 2 ? 0.6 : -0.6));
pad(5, 4, CHORDS[0], 0.06);
bass(5, 3.8, ROOTS[0], 0.12);

const ARP = [0, 2, 4, 1, 3, 2, 4, 3];
for (let bar = 0, t = GROOVE; t < OUTRO - 0.01; bar++, t += BAR) {
  const c = CHORDS[bar % 4], root = ROOTS[bar % 4], len = Math.min(BAR, OUTRO - t);
  const lift = t >= 21 && t < 32 ? 1 : t >= 32 && t < 37 ? 0.5 : 0.8;
  pad(t, len, c, 0.06);
  for (let i = 0; i < 8 && i * BEAT / 2 < len; i++) {
    const at = t + (i * BEAT) / 2;
    pluck(at, c[ARP[i]] + 12, (i % 2 ? 0.05 : 0.07) * (0.7 + lift * 0.4), i % 2 ? 0.45 : -0.45);
    if (i % 2) hat(at, 0.03 * lift, 0.3);
    else if (lift === 1) hat(at + BEAT / 4, 0.012, -0.3, 90);
  }
  for (let b = 0; b < 4 && b * BEAT < len; b++) {
    const at = t + b * BEAT;
    if (b === 0 || b === 2) kick(at, 0.22);
    if (b === 1 || b === 3) snap(at, 0.16 * lift);
    if (b === 3 && bar % 2) kick(at + BEAT / 2, 0.12);
  }
  bass(t, Math.min(0.9, len), root, 0.1);
  if (len > 1.5) bass(t + 1.25, Math.min(0.7, len - 1.25), root, 0.08);
  if (lift === 1 && bar % 2 === 0) [0, 0.75, 1.5].forEach((d, i) => bell(t + d, c[[4, 3, 2][i]] + 24, 0.018, 0.2));
}
pad(OUTRO, DUR - OUTRO - 1.5, [48, 55, 60, 64, 67, 74], 0.06);
bass(OUTRO, 3, 36, 0.14);

for (const { t, kind } of cues) {
  if (kind === "whoosh") whoosh(t, 0.07);
  if (kind === "tick") voice(t, 0.08, (x) => 0.05 * Math.sin(2 * Math.PI * 1800 * x) * Math.exp(-x * 80), (noise()) * 0.5, 0.2);
  if (kind === "click") voice(t, 0.06, (x) => 0.12 * (Math.sin(2 * Math.PI * 1100 * x) * 0.6 + noise() * 0.4) * Math.exp(-x * 120), 0.2, 0.1);
  if (kind === "soft") whoosh(t, 0.04, 0.6);
  if (kind === "done") { bell(t, 84, 0.035, 0.2); bell(t + 0.09, 88, 0.03, 0.3); }
  if (kind === "chime") [65, 72, 76, 81].forEach((m, i) => bell(t + i * 0.08, m, 0.05, -0.3 + i * 0.2));
  if (kind === "end") [60, 67, 72, 76, 79].forEach((m, i) => bell(t + i * 0.1, m, 0.05, -0.4 + i * 0.2));
}

// Small Schroeder reverb.
function reverb(inp, out, spread) {
  const acc = new Float32Array(N);
  for (const d of [1557, 1617, 1491, 1422, 1277, 1356]) {
    const n = Math.floor((d + spread) * 1.6), buf = new Float32Array(n);
    let lp = 0;
    for (let i = 0; i < N; i++) { const j = i % n, v = buf[j]; lp = v * 0.7 + lp * 0.3; buf[j] = inp[i] + lp * 0.84; acc[i] += v / 6; }
  }
  for (const d of [225, 556]) {
    const n = d + spread, buf = new Float32Array(n);
    for (let i = 0; i < N; i++) { const j = i % n, v = buf[j], x = acc[i]; buf[j] = x + v * 0.5; acc[i] = v - x; }
  }
  for (let i = 0; i < N; i++) out[i] += acc[i] * 0.9;
}
reverb(sendL, L, 0);
reverb(sendR, R, 23);

const data = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  const t = i / SR, g = Math.min(1, t / 0.3) * Math.min(1, (DUR - t) / 1.8);
  data.writeInt16LE(Math.round(Math.tanh(L[i] * 1.4) * g * 30000), i * 4);
  data.writeInt16LE(Math.round(Math.tanh(R[i] * 1.4) * g * 30000), i * 4 + 2);
}
const h = Buffer.alloc(44);
h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16);
h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 4, 28);
h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(data.length, 40);
fs.writeFileSync(outFile, Buffer.concat([h, data]));
