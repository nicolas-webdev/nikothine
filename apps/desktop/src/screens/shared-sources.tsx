import { composing } from "../keyboard";
import { useEffect, useState } from "react";
import { useMachine } from "../api";
import type { Draft, Review, Source } from "../types";
import { useRoute } from "../route";
import { Button, Icon, Path, reveal } from "../ui";
import { storage } from "../storage";
import { day, time } from "../words";
import { backendText, rich, t } from "../i18n";

type Editor =
  | { state: "editing"; text: string }
  | { state: "preview"; draft: Draft; review: Review }
  | { state: "sent"; link: string };

const SAVED = "nikothine.sharedRepository";

function stamp(iso: string): string {
  const date = new Date(iso);
  return t("{date} at {time}", { date: day(date.getTime() / 1000), time: time(date) });
}
const CHEVRON = "size-3.5 shrink-0 text-soft motion-safe:transition-transform motion-safe:duration-150 [[open]>summary_&]:rotate-90";

/** Opens this section and brings it into view. */
export function showSharedSources() {
  const details = document.getElementById("shared-sources");
  if (!(details instanceof HTMLDetailsElement)) return;
  details.open = true;
  reveal(details.id);
}

export function SharedSources() {
  const { api } = useMachine();
  const [saved, remember] = useState(() => storage.getItem(SAVED));
  const [repo, setRepo] = useState(saved ?? "");
  const [paths, setPaths] = useState<string[]>([]);
  const [path, select] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const editing = editor?.state === "editing" || editor?.state === "preview";
  const open = (path: string) => void api.openGitHub(path).catch((e) => setError(String(e)));

  function choose(file: string) {
    select(file);
    setSource(null);
    setEditor(null);
    setError("");
  }

  function changeRepo(value: string) {
    setRepo(value);
    setPaths([]);
    choose("");
  }

  function listFiles() {
    void run(async () => {
      const name = repo.trim();
      changeRepo(name);
      const files = await api.sharedPaths(name);
      const first = files[0];
      if (!first) {
        setError(t("No editable .md or .mdc files found on the default branch."));
        return;
      }
      storage.setItem(SAVED, name);
      remember(name);
      setPaths(files);
      choose(first);
    });
  }

  const wanted = useRoute().path[1] === "sources";
  useEffect(() => {
    if (!wanted) return;
    // After the window has put a new screen back at the top.
    const timer = window.setTimeout(showSharedSources, 80);
    return () => window.clearTimeout(timer);
  }, [wanted]);
  return (
    <details id="shared-sources" className="mt-8 scroll-mt-4" aria-busy={busy}>
      <summary className="list-none rounded-[8px] hover:text-accent [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-1.5 text-[15px] leading-5 font-semibold">
          {t("Shared rules and skills")}
          <Icon name="next" className={CHEVRON} />
        </span>
        <span className="mt-0.5 block text-[12px] leading-4 font-normal text-soft">
          {t("For a team repository of rules and skills: read a file’s history, or propose a change as a pull request.")}
        </span>
      </summary>
      <div className="mt-3">
        <p className="max-w-[70ch] text-soft">
          {rich("Enter a GitHub repository that you can read, as owner/repository. nikothine uses your signed-in {gh} command. This works with sync off, and installed copies stay as they are.", {
            gh: <code className="font-mono text-[12px]">gh</code>,
          })}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input aria-label={t("GitHub repository")} placeholder="owner/repository" spellCheck={false}
            autoCorrect="off" autoCapitalize="none" className="field-control min-w-56 flex-1"
            disabled={busy || editing} value={repo} onChange={(e) => changeRepo(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e.nativeEvent)) return;
              if (e.key === "Enter" && repo.trim()) listFiles();
            }} />
          <Button disabled={busy || editing || !repo.trim()} onClick={listFiles}>{t("List files")}</Button>
          {saved && <Button variant="ghost" disabled={busy || editing} onClick={() => {
            storage.removeItem(SAVED);
            remember(null);
            changeRepo("");
          }}>{t("Forget repository")}</Button>}
        </div>
        {paths.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select aria-label={t("Source file")} className="field-control min-w-48 flex-1 truncate"
              value={path} disabled={busy || editing} onChange={(e) => choose(e.target.value)}>
              {paths.map((file) => <option key={file}>{file}</option>)}
            </select>
            <Button disabled={busy || editing || !path} onClick={() => path && run(async () => {
              setSource(await api.sharedSource(repo, path));
              setEditor(null);
            })}>{source ? t("Reload") : t("View history")}</Button>
            {source && !editor && (
              <Button disabled={busy} onClick={() => setEditor({ state: "editing", text: source.draft.text })}>
                {t("Edit source")}
              </Button>
            )}
            {editing && <Button disabled={busy} onClick={() => { setEditor(null); setError(""); }}>{t("Discard edit")}</Button>}
          </div>
        )}
        {busy && (
          <p role="status" className="mt-3 flex items-center gap-2 text-soft">
            <Icon name="reload" className="size-3.5 spin-slow" />
            {t("Contacting GitHub…")}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 flex items-start gap-2 text-blocked">
            <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{backendText(error)}</span>
          </p>
        )}
        {source && (
          <div className="mt-3.5">
            <p className="flex items-start gap-2 text-[13px] leading-[18px] text-soft">
              <Icon name="file" className="mt-[3px] size-3.5 shrink-0" />
              <span className="min-w-0"><Path>{`${source.draft.repo} · ${source.draft.base} · ${source.draft.path}`}</Path></span>
            </p>
            {editor?.state === "editing" && (
              <>
                <div className="mt-2 overflow-hidden panel shadow-[0_1px_2px_#00000008] transition-[border-color,box-shadow] duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
                  <textarea aria-label={t("Edit source")} spellCheck={false} autoCorrect="off" disabled={busy}
                    className="block min-h-64 w-full resize-y bg-transparent p-3.5 font-mono text-[12.5px] leading-[21px] select-text outline-hidden disabled:opacity-60"
                    value={editor.text} onChange={(e) => setEditor({ state: "editing", text: e.target.value })} />
                </div>
                <div className="mt-3 flex justify-end">
                  <Button main disabled={busy || editor.text === source.draft.text || !editor.text.trim()} onClick={() => run(async () => {
                    const draft = { ...source.draft, text: editor.text };
                    setEditor({ state: "preview", draft, review: await api.sharedPreview(draft) });
                  })}>{t("Preview changes")}</Button>
                </div>
              </>
            )}
            {editor?.state === "preview" && (
              <>
                <div className="card mt-2 overflow-hidden font-mono text-[12px] leading-5 select-text">
                  {editor.review.lines.map((hunk) => (
                    <div key={hunk.line} className="py-1.5">
                      {hunk.lines.map(({ side, text }, i) => (
                        <p key={i} className={`flex gap-2 px-3.5 [overflow-wrap:anywhere] whitespace-pre-wrap ${
                          side === "first" ? "bg-removed" : side === "second" ? "bg-added" : ""
                        }`}>
                          <span className={`w-2 shrink-0 select-none ${
                            side === "first" ? "text-blocked" : side === "second" ? "text-loaded" : ""
                          }`}>
                            {side === "first" ? "−" : side === "second" ? "+" : ""}
                          </span>
                          <span className="min-w-0">{text || " "}</span>
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                  <Button disabled={busy} onClick={() => setEditor({ state: "editing", text: editor.draft.text })}>{t("Keep editing")}</Button>
                  <Button main disabled={busy} onClick={() => run(async () => {
                    const link = await api.sharedPropose(editor.draft, editor.review.stamp);
                    setEditor({ state: "sent", link });
                  })}>{t("Create pull request")}</Button>
                </div>
              </>
            )}
            {editor?.state === "sent" && (
              <div role="status" className="mt-2 flex items-start gap-2.5 panel px-4 py-3">
                <Icon name="checkCircle" className="mt-0.5 size-4 shrink-0 text-loaded" />
                <p className="min-w-0 select-text [overflow-wrap:anywhere]">
                  <span className="block font-medium">{t("Pull request opened. Nothing changes in the repository until someone merges it.")}</span>
                  <button type="button" className="text-left text-accent hover:underline" onClick={() => open(new URL(editor.link).pathname.slice(1))}>
                    {editor.link}
                  </button>
                </p>
              </div>
            )}
            {!editing && source.history.length > 0 && (
              <ul className="card mt-2.5">
                {source.history.map(({ id, about, at }) => (
                  <li key={id} className="px-4 py-2.5 select-text [overflow-wrap:anywhere]">
                    <button type="button" className="block text-left hover:text-accent hover:underline"
                      onClick={() => open(`${source.draft.repo}/commit/${id}`)}>
                      {about}
                    </button>
                    <span className="mt-0.5 block text-[12px] leading-4 text-soft tabular-nums">{stamp(at)} · {id.slice(0, 7)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
