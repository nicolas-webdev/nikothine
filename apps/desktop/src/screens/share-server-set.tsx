import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { desktop, useMachine } from "../api";
import { Dialog } from "../dialog";
import { link } from "../route";
import { planSwitches, portableSets, registrationKey, setChanges, type ServerSet, type Slot } from "../server-sets";
import { Button } from "../ui";
import { AGENT, plural } from "../words";
import { backendText, t } from "../i18n";

type Remote = { version: string; sets: ServerSet[] };
type Mode = "copy" | "paste" | "upload" | "download";

const labels: Record<Mode, string> = {
  copy: t("Export JSON"), paste: t("Import JSON"), upload: t("Upload to GitHub"), download: t("Download from GitHub"),
};
const state = (value: boolean | undefined) => value === undefined ? t("Skip") : value ? t("On") : t("Off");

export function ShareServerSet({ sets, selected, slots, repository, save, close, done }: {
  sets: ServerSet[]; selected: string; slots: Slot[]; repository: string | null;
  save(set: ServerSet): void; close(): void; done(message: string): void;
}) {
  const { session, destination } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<Mode>(sets.length ? "copy" : "paste");
  const [name, choose] = useState(selected);
  const [input, setInput] = useState("");
  const [remote, setRemote] = useState<Remote | null>(null);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const github = mode === "upload" || mode === "download";
  const exporting = mode === "upload" || mode === "copy";
  const available = exporting ? sets : mode === "download" ? remote?.sets : portableSets(input);
  const set = available?.find(s => s.name === name) ?? available?.[0];
  const text = set ? JSON.stringify([set], null, 2) : "";
  const destinationSets = mode === "copy" ? [] : exporting ? remote?.sets : sets;
  const previous = destinationSets?.find(s => s.name.toLowerCase() === set?.name.toLowerCase());
  const changes = set ? setChanges(previous, set) : [];
  const skipped = new Map(set && planSwitches(slots, set.choices).unavailable.map(c => [registrationKey(c), c.reason]));
  const valid = !!set && !!portableSets(text) && (!github || !!remote);
  const identical = previous && changes.every(c => c.before === c.after && !c.changedTarget);
  const target = mode === "upload" ? "GitHub" : t("this Mac");
  const confirm = mode === "copy" ? t("Copy JSON") : previous ? t("Replace saved set") : mode === "upload" ? t("Upload set") : t("Save set");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    fail("");
    try { await action(); }
    catch (e) { fail(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const compare = () => run(async () => {
    setRemote(null);
    const result = await invoke<Remote>("exchange_server_sets", { session, repository, upload: null });
    if (result.sets.length && !portableSets(JSON.stringify(result.sets))) throw new Error(t("Could not read the sets on GitHub."));
    setRemote(result);
  });
  const apply = () => run(async () => {
    if (!set || !valid) return;
    if (mode === "copy") {
      await navigator.clipboard.writeText(text);
      done(t("Set copied. Paste the JSON into Server sets on another machine."));
    } else if (mode === "upload" && remote) {
      await invoke("exchange_server_sets", { session, repository, upload: { version: remote.version, set } });
      done(t("Saved to your private GitHub repository. Download this set on your other Mac."));
    } else if (!exporting) {
      save(set);
      done(t("Set imported. Review changes to apply its switches."));
    }
  });
  return (
    <Dialog local frame={frame} title={t("Share server sets")} onClose={close} confirm={confirm}
      onConfirm={busy || !valid || identical ? null : apply} destructive={!!previous && !identical}
      note={t("No server is installed or switched.")}>
      <div className="space-y-3 text-[13px]" inert={busy}>
        <p className="text-soft">{t("Only set names, agent and server names, switches and target fingerprints travel. Check names for private information.")}</p>
        <select aria-label={t("Share method")} className="field-control w-full" value={mode} onChange={e => {
          setMode(e.target.value as Mode); choose(selected); fail(""); setRemote(null);
        }}>
          {Object.entries(labels).map(([key, title]) => (
            <option key={key} value={key} disabled={(!sets.length && (key === "copy" || key === "upload")) ||
              ((key === "upload" || key === "download") && (!desktop || !!destination))}>{title}</option>
          ))}
        </select>
        {github && (repository ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-soft [overflow-wrap:anywhere]">{repository}/server-sets.json</span>
            <Button size="sm" onClick={compare}>{busy ? t("Working…") : remote ? t("Check again") : t("Check GitHub")}</Button>
          </div>
        ) : <a className="text-accent hover:underline" href={link(["sync","github"])}>{t("Connect GitHub sync first")}</a>)}
        {mode === "paste" && <>
          <textarea className="field-control w-full font-mono" rows={4} value={input} aria-label={t("Server set JSON")} placeholder={t("Paste exported JSON")}
            maxLength={1000001} onChange={e => { setInput(e.target.value); choose(""); fail(""); }} />
          {input && !available && <p role="alert" className="text-blocked">{t("Paste a valid server set export up to 1 MB.")}</p>}
        </>}
        {mode === "download" && remote && !available?.length && <p>{t("No sets on GitHub yet. Upload one from your other Mac.")}</p>}
        {set && <>
          <label className="block font-medium">{t("Set")}
            <select aria-label={t("Set to share")} className="field-control mt-1 w-full" value={set.name}
              onChange={e => { choose(e.target.value); fail(""); }}>
              {available?.map(s => <option value={s.name} key={s.name}>{s.name}</option>)}
            </select>
          </label>
          {!portableSets(text) && <p role="alert" className="text-blocked">{t("Use simple names up to 100 characters without addresses or paths.")}</p>}
          {mode === "copy" && <textarea className="field-control w-full font-mono" rows={4} value={text} readOnly aria-label={t("Exported JSON")} />}
          {destinationSets && <>
            <p>{identical ? t("This set already matches.") : previous ? t("Replace “{name}” on {target}. Other sets stay as they are.", { name: previous.name, target }) :
              plural(set.choices.length, "saved switch", "saved switches")}</p>
            <ul className="card">
              {changes.map(({ key, choice, before, after, changedTarget }) => (
                <li key={key} className="px-3 py-2 [overflow-wrap:anywhere]">
                  <div className="flex justify-between gap-3">
                    <span>{choice.name} · {AGENT[choice.agent]}</span>
                    <span className="shrink-0">{previous && `${state(before)} → `}{state(after)}</span>
                  </div>
                  {changedTarget && <p className="text-limited">{t("Target fingerprint changed.")}</p>}
                  {!exporting && skipped.has(key) && <p className="text-limited">{t("Skipped here · {why}", { why: skipped.get(key)! })}</p>}
                </li>
              ))}
            </ul>
          </>}
        </>}
        {error && <p role="alert" className="text-blocked">{backendText(error)}</p>}
      </div>
    </Dialog>
  );
}
