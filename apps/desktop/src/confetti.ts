import { useEffect, useRef } from "react";

/** What the window showed: the problems of one scan, and whether all of it could be read. */
export type Seen<S> = { scan: S; open: number; whole: boolean };

/**
 * A new scan has to show it. Ignoring the last problem repairs nothing, and a list that could not be
 * read is no proof.
 */
export function reachedZero<S>(before: Seen<S> | null, now: Seen<S>): boolean {
  return before !== null && before.scan !== now.scan && before.open > 0 && now.open === 0 && before.whole && now.whole;
}

export function useConfetti<S>(scan: S | null, open: number, whole: boolean) {
  const before = useRef<Seen<S> | null>(null);
  useEffect(() => {
    if (scan === null) return;
    const now = { scan, open, whole };
    if (reachedZero(before.current, now)) confetti();
    before.current = now;
  }, [scan, open, whole]);
}

const PIECES = 90;
const SECONDS = 2.8;
/** Pixels per second, per second. */
const GRAVITY = 900;
const DRAG = 1.5;

/** The marks of the app. Their colours are brighter than in the lists, where they also have to be read as text. */
const MARKS: [colour: string, draw: (c: CanvasRenderingContext2D, r: number) => void][] = [
  ["#2fb57c", (c, r) => (c.arc(0, 0, r, 0, 7), c.fill())],
  ["#f2b032", (c, r) => (c.moveTo(0, -r), c.lineTo(r, r * 0.8), c.lineTo(-r, r * 0.8), c.fill())],
  ["#ee5a64", (c, r) => c.fillRect(-r * 0.85, -r * 0.85, r * 1.7, r * 1.7)],
  ["#4f7df3", (c, r) => (c.arc(0, 0, r * 0.8, 0, 7), c.stroke())],
];

/** One burst from the two lower corners. It lies over the window and takes no clicks. */
function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = document.createElement("canvas");
  const c = canvas.getContext("2d");
  if (!c) return;
  const { innerWidth: width, innerHeight: height, devicePixelRatio: scale } = window;
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.ariaHidden = "true";
  canvas.dataset.confetti = "";
  document.body.append(canvas);

  const pieces = Array.from({ length: PIECES }, (_, i) => {
    const [colour, draw] = MARKS[i % MARKS.length]!;
    const right = i >= PIECES / 2;
    const angle = (50 + Math.random() * 35) * (Math.PI / 180);
    const speed = Math.sqrt(height) * (34 + Math.random() * 38);
    return {
      colour,
      draw,
      x: right ? width : 0,
      vx: Math.cos(angle) * speed * (right ? -1 : 1),
      vy: -Math.sin(angle) * speed,
      radius: 3 + Math.random() * 2.5,
      spin: (Math.random() - 0.5) * 12,
    };
  });

  let start: number | null = null;
  const frame = (now: number) => {
    start ??= now;
    const t = (now - start) / 1000;
    if (t > SECONDS) return canvas.remove();
    // Position under gravity and air drag, straight from the time, so that a slow frame changes nothing.
    const eased = (1 - Math.exp(-DRAG * t)) / DRAG;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, width, height);
    c.globalAlpha = Math.min(1, (SECONDS - t) / 0.6);
    c.lineWidth = 1.5;
    for (const { colour, draw, x, vx, vy, radius, spin } of pieces) {
      c.save();
      c.translate(x + vx * eased, height + vy * eased + (GRAVITY / DRAG) * (t - eased));
      c.rotate(spin * t);
      c.fillStyle = c.strokeStyle = colour;
      c.beginPath();
      draw(c, radius);
      c.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
