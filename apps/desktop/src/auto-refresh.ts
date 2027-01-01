import { useEffect, useRef } from "react";

/** A return to the window reads again only when the last read is older than this. */
export const FOCUS_GAP = 30_000;
export const TICK = "refresh-tick";

/** Whether the person is in the middle of something that a new read could disturb. */
export function occupied(root: Document = document): boolean {
  if (root.querySelector("dialog[open]")) return true;
  const focused = root.activeElement;
  return !!focused?.matches("textarea, [contenteditable='true'], input:not([type=checkbox], [type=radio], [type=button])");
}

/** Reads again now and then, and when the window gets the focus, so that the menu bar stays current. */
export function useAutoRefresh(on: boolean, held: boolean, read: () => Promise<unknown>) {
  const now = useRef({ held, read });
  now.current = { held, read };
  useEffect(() => {
    if (!on) return;
    let last = Date.now();
    let running = false;
    const run = async () => {
      if (running || now.current.held || Date.now() - last < FOCUS_GAP || occupied()) return;
      running = true;
      last = Date.now();
      try { await now.current.read(); } finally { running = false; }
    };
    const focus = () => void run();
    const visible = () => { if (document.visibilityState === "visible") focus(); };
    // The menu bar sends this every five minutes.
    window.addEventListener(TICK, focus);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener(TICK, focus);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [on]);
}
