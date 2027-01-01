import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useMachine } from "../api";
import { backendText, rich, t } from "../i18n";
import { Button, Icon, Path } from "../ui";
import { plural } from "../words";

type Protection = { settings: string[]; instructions: string[]; protected: string[] };

export function FileProtection() {
  const { session } = useMachine();
  const [files, setFiles] = useState<Protection | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const changed = files ? [...new Set([...files.protected, ...chosen])].filter(name =>
    files.protected.includes(name) !== chosen.includes(name)) : [];

  async function load(save: boolean) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const update = save && files ? { expected: files.protected, next: chosen } : null;
      const result = await invoke<Protection>("file_protection", { session, update });
      setFiles(result);
      setChosen(result.protected);
      setSaved(save);
      // Which repairs can be applied depends on this list.
      if (save) window.dispatchEvent(new Event("read-again"));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void load(false); }, [session]);
  return (
    <details className="card mt-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <Icon name="shield" className="size-4 shrink-0 text-soft" />
        <span className="min-w-0 flex-1 font-medium">{t("File protection")}</span>
        <span className="text-[12px] text-soft">{error ? t("Check settings") : files ? t("{files} protected", { files: plural(files.protected.length, "file") }) : t("Checking…")}</span>
        <Icon name="down" className="size-4 shrink-0 text-soft [[open]>summary>&]:rotate-180" />
      </summary>
      <div className="px-4 py-3 text-[13px] leading-5">
        <p className="text-soft">{t("Choose files you manage yourself on this Mac. If a nikothine change would write to any protected file, the entire change stops. Undo still works. Agents and their updaters can still edit their own files.")}</p>
        {files && ([
          [t("Agent settings and MCP servers"), files.settings],
          [t("Instructions"), files.instructions],
        ] as const).map(([title, names]) => (
          <fieldset key={title} className="mt-4 min-w-0" disabled={busy}>
            <legend className="font-semibold">{title}</legend>
            <div className="grid gap-x-3 @min-[700px]:grid-cols-2">
              {names.map(name => (
                <label key={name} className="flex min-w-0 items-center gap-2 py-1.5">
                  <input type="checkbox" aria-label={t("Protect {path}", { path: "~/" + name })} className="size-4 shrink-0 accent-action"
                    checked={chosen.includes(name)} onChange={e => {
                      setChosen(e.target.checked ? [...chosen, name] : chosen.filter(n => n !== name));
                      setSaved(false);
                    }} />
                  <Path>{"~/" + name}</Path>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
        {changed.length > 0 && (
          <ul className="my-3 rounded-control bg-field px-3 py-2">
            {changed.map(name => <li key={name}>{rich(chosen.includes(name) ? "Protect {path}" : "Allow changes to {path}", { path: <Path>{"~/" + name}</Path> })}</li>)}
          </ul>
        )}
        {error && <p className="mt-3 text-blocked [overflow-wrap:anywhere]" role="alert">{backendText(error)}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button disabled={busy || !changed.length} onClick={() => void load(true)}>{t("Save protection")}</Button>
          {error && <Button disabled={busy} onClick={() => void load(false)}>{t("Reload list")}</Button>}
          {files && changed.length > 0 && <Button variant="ghost" disabled={busy} onClick={() => setChosen(files.protected)}>{t("Cancel")}</Button>}
          {saved && <span role="status" className="text-loaded">{t("File protection saved.")}</span>}
        </div>
      </div>
    </details>
  );
}
