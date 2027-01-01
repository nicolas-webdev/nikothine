import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { desktop, peer, type Workspace } from "./api";
import { t } from "./i18n";
import { skillChoices } from "./kept";
import { assignments } from "./library";
import { address, managed } from "./machines";
import { needsAlert, parseApproval, report, respectChoices } from "./monitor";
import type { Destination, Edition, Receipt, Wanted } from "./types";
import { storage, takeStored } from "./storage";

type Reading = ReturnType<typeof report> & { at: Date };
const enabledKey = "monitor-enabled";
const approvalKey = "monitor-approval";

export function useMonitor({ api, destination, session }: Workspace) {
  const [enabled, setEnabled] = useState(() => desktop && storage.getItem(enabledKey) === "yes");
  const [approval, setApproval] = useState(() => enabled ? parseApproval(storage.getItem(approvalKey)) : null);
  const [readings, show] = useState(new Map<string, Reading>());
  const [error, fail] = useState("");
  const [outcome, record] = useState("");
  const [checking, setChecking] = useState(false);
  const seen = useRef(new Map<string, string[]>());
  // Mirror local choices even with background checks disabled. The selection
  // guard also rejects a late request after switching to an SSH machine.
  useEffect(() => {
    if (!desktop || destination) return;
    let live = true;
    let pending = Promise.resolve();
    const save = () => {
      pending = pending.then(async () => {
        if (live) await invoke("save_intent", { session, choices: skillChoices("This Mac") });
      }).catch(() => {
        if (live) fail(t("The CLI could not read your skill choices. Check permissions and reopen the app."));
      });
    };
    const events = ["kept-changed", "library-changed", "storage"];
    for (const event of events) window.addEventListener(event, save);
    save();
    return () => {
      live = false;
      for (const event of events) window.removeEventListener(event, save);
    };
  }, [destination, session]);
  function approve(value: Wanted | null) {
    if (value) storage.setItem(approvalKey, JSON.stringify({ id: value.id, stamp: value.stamp }));
    else storage.removeItem(approvalKey);
    setApproval(value);
  }
  function toggle(on: boolean) {
    storage.setItem(enabledKey, on ? "yes" : "no");
    if (!on) {
      approve(null);
      seen.current.clear();
      show(new Map());
      setChecking(false);
    }
    fail("");
    setEnabled(on);
  }
  useEffect(() => {
    if (!desktop) return;
    const follow = () => {
      const on = storage.getItem(enabledKey) === "yes";
      setEnabled(on);
      setApproval(on ? parseApproval(storage.getItem(approvalKey)) : null);
    };
    window.addEventListener("storage", follow);
    return () => window.removeEventListener("storage", follow);
  }, []);
  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void invoke("watch_machines", { enabled }).catch(() => {
      if (!live) return;
      toggle(false);
      fail(t("Could not change file watching. Check file permissions and try again."));
    });
    return () => { live = false; };
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let running = false;
    let queued = false;
    let includePeers = false;
    const active = () => live && storage.getItem(enabledKey) === "yes";
    const notify = async (repaired: boolean) => {
      await invoke("monitor_alert", { repaired }).catch(() => {
        if (live) fail(t("Could not send a notification. Check macOS notification settings."));
      });
    };
    const repair = async () => {
      const raw = storage.getItem(approvalKey);
      const wanted = parseApproval(raw);
      if (destination || !raw || !wanted || !active()) return;
      setApproval(null);
      if (!(await takeStored(approvalKey, raw)) || !active()) return;
      try {
        await invoke<Receipt>("approved_repair", { session, approval: wanted });
        record(t("Applied one approved repair. Review or undo it in Activity → History on this Mac."));
        if (active()) await notify(true);
      } catch {
        record(t("Could not confirm the approved repair. Check Activity → Problems and preview again."));
        if (active()) await notify(false);
      }
    };
    async function check(target: Destination | null, entries: Edition[]) {
      const host = target ? address(target) : "This Mac";
      const wanted = assignments(host, entries);
      try {
        const health = await peer(session, target).health(wanted.map(w => w.place));
        return report(await respectChoices(health, skillChoices(host)), wanted);
      } catch {
        return { keys: ["unknown"], details: [target
          ? t("Unknown. Check SSH access and the installed build.")
          : t("Unknown. Could not read this Mac.")] };
      }
    }
    async function run(all: boolean) {
      includePeers ||= all;
      queued = true;
      if (running) return;
      running = true;
      setChecking(true);
      try {
        while (queued && active()) {
          const full = includePeers;
          queued = includePeers = false;
          await repair();
          if (!active()) return;
          if (!destination) window.dispatchEvent(new Event("read-again"));
          const entries = await api.library<Edition[]>({ op: "list" });
          const targets = [null, ...managed()];
          const names = new Set(targets.map(t => t ? address(t) : "This Mac"));
          let alert = false;
          for (const target of targets) {
            if (!active()) return;
            if (target && !full) continue;
            const host = target ? address(target) : "This Mac";
            if (target && !managed().some(t => address(t) === host)) continue;
            const result = await check(target, entries);
            if (!active()) return;
            alert ||= needsAlert(seen.current.get(host), result.keys);
            seen.current.set(host, result.keys);
            show(old => new Map([...old].filter(([key]) => names.has(key))).set(host, { ...result, at: new Date() }));
          }
          for (const key of seen.current.keys()) if (!names.has(key)) seen.current.delete(key);
          if (alert && active()) await notify(false);
        }
      } catch {
        if (live) fail(t("Could not read the library. Checks are incomplete."));
      } finally {
        running = false;
        if (live) setChecking(false);
      }
    }
    const local = () => void run(false);
    const all = () => void run(true);
    const events = ["check-remotes", "managed-changed", "library-changed", "kept-changed"];
    for (const event of events) window.addEventListener(event, all);
    window.addEventListener("agent-files-changed", local);
    all();
    return () => {
      live = false;
      for (const event of events) window.removeEventListener(event, all);
      window.removeEventListener("agent-files-changed", local);
    };
  }, [enabled, api, session, destination]);
  return { enabled, toggle, approval, approve, readings, checking, error, outcome };
}
