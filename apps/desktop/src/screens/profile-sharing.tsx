import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Dialog, Part } from "../dialog";
import { Change } from "../edits";
import { Copy } from "../open-agent";
import { canImport, exportSummary, setupProblem } from "../profile-sharing";
import { link } from "../route";
import { attachServerSets, planSwitches, portableSets, readServerSets, serverSlots, setStorageKey } from "../server-sets";
import type { Profile } from "../types";
import { Badge, Button, Icon, Message, Tool } from "../ui";
import { AGENT, list, number, plural } from "../words";
import { AREA, Bullets, Failure, LABEL, some, useLook } from "./profile-preview";
import { storage } from "../storage";
import { backendText, t } from "../i18n";

export function ShareDialog({ home, profiles, close }: { home: string; profiles: Profile[]; close(): void }) {
  const { api, destination } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [sets] = useState(() => destination ? [] : readServerSets(storage.getItem(setStorageKey(home, null))) ?? []);
  const [attached, attach] = useState<string[]>([]);
  const [files, setFiles] = useState(false);
  const [chosen, setChosen] = useState(() => new Set(profiles.map((p) => p.id)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const ids = profiles.filter((p) => chosen.has(p.id)).map((p) => p.id);
  const look = useLook(async () => {
    if (!ids.length) return null;
    const setup = await api.previewExport(ids, files);
    const text = attachServerSets(setup.text, sets.filter(s => attached.includes(s.name)));
    const error = setupProblem(text);
    if (error) throw new Error(error);
    return { ...setup, text, summary: exportSummary(text) };
  }, JSON.stringify([ids, files, attached, revision]));
  const found = look && "found" in look ? look.found : null;
  const save = async () => {
    if (!found || saving) return;
    setError(null);
    setSaving(true);
    try {
      if (await api.exportTo(ids, files, found.text)) frame.current?.close();
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };
  const all = ids.length === profiles.length;
  return (
    <Dialog
      frame={frame}
      onClose={close}
      title={profiles.length === 1 ? t("Share {name}", { name: profiles[0]!.name }) : t("Export profiles")}
      note={destination ? t("The file is saved on this Mac.") : t("Save a file or copy the text to share it yourself.")}
      confirm={saving ? t("Saving…") : t("Save as file…")}
      onConfirm={found && !saving ? save : null}
    >
      <p className="mt-0.5 text-soft">{t("The setup includes profile descriptions, skill names and sources. Anyone with nikothine can import it under Profiles.")}</p>
      <fieldset disabled={saving} onChange={() => setError(null)}>
        {profiles.length > 1 && (
          <>
            <div className="mt-3 mb-1.5 flex items-center justify-between">
              <h3 className="text-[13px] font-semibold" aria-live="polite">{t("{count} of {total} selected", { count: number(ids.length), total: number(profiles.length) })}</h3>
              <Button size="sm" variant="ghost" onClick={() => {
                setError(null);
                setChosen(new Set(all ? [] : profiles.map((p) => p.id)));
              }}>{all ? t("Clear all") : t("Select all")}</Button>
            </div>
            <div className="max-h-36 overflow-y-auto panel">
              {profiles.map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2 hover:bg-hover">
                  <input type="checkbox" className="accent-action" checked={chosen.has(p.id)} onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    setChosen(next);
                  }} />
                  <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{p.name}</span>
                  <span className="text-[12px] text-soft">{plural(p.skills.length, "skill")}</span>
                </label>
              ))}
            </div>
          </>
        )}
        {!!sets.length && (
          <>
            <Part>{t("Optional MCP server sets")}</Part>
            <p className="mb-2 text-[13px] text-soft">{t("Includes names, switches and target fingerprints. Check names for private information.")}</p>
            <div className="panel max-h-32 overflow-y-auto">
              {sets.map(set => <label key={set.name} className="flex cursor-pointer items-center gap-2.5 px-3.5 py-2 hover:bg-hover">
                <input type="checkbox" className="accent-action" checked={attached.includes(set.name)}
                  onChange={e => attach(e.target.checked ? [...attached, set.name] : attached.filter(n => n !== set.name))} />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{set.name}</span>
                <span className="text-[12px] text-soft">{plural(set.choices.length, "switch", "switches")}</span>
              </label>)}
            </div>
          </>
        )}
        <SwitchRow on={files} change={setFiles} title={t("Include the files of your own skills")}>
          {t("Others can then use skills that only you have. Skills from a plugin or an agent stay out.")}
        </SwitchRow>
      </fieldset>
      {ids.length ? <Failure look={look} /> : <p className="mt-3 text-soft">{t("Select at least one profile to export.")}</p>}
      {found && files && (
        <>
          <Part>{found.included.length === 0 ? t("No skill files are in it") : t("Files of {skills}", { skills: plural(found.included.length, "skill") })}</Part>
          {found.included.length > 0 && (
            <>
              <div className="panel px-3.5 py-2.5">
                <p className="font-medium [overflow-wrap:anywhere]">{list(found.included)}</p>
              </div>
              <p className="mt-2 text-[13px] leading-[18px] text-soft">
                {t("nikothine looked for passwords and keys in them, but read them yourself before you share them.")}
              </p>
            </>
          )}
          {found.left_out.length > 0 && (
            <>
              <Part>{t("Only the name is in it")}</Part>
              <Bullets>
                {found.left_out.map((line) => (
                  <li key={line}>
                    <Message>{backendText(line)}</Message>
                  </li>
                ))}
              </Bullets>
            </>
          )}
        </>
      )}
      {found && (
        <div className="mt-4 panel px-3.5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="text-[13px] tabular-nums">{found.summary}</p>
            <Copy text={found.text}>{t("Copy as text")}</Copy>
          </div>
          <ReviewText text={found.text} />
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-blocked">{t("The file was not saved. {error}", { error: backendText(error) })}</p>}
      {(error || (look && "error" in look)) && (
        <Button className="mt-3" size="sm" onClick={() => { setError(null); setRevision(revision + 1); }}>{t("Refresh preview")}</Button>
      )}
    </Dialog>
  );
}

// Keep up to 20 MB of text out of the page until the user wants to inspect it.
function ReviewText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-1.5 text-[13px]" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium text-accent">{t("Review setup text")}</summary>
      {open && <textarea aria-label={t("Setup text")} readOnly spellCheck={false} rows={7} value={text}
        className={`${AREA} mt-2 resize-y font-mono text-[12px]`} />}
    </details>
  );
}

/** A whole-row switch, like Toggle, with a title and a line of help. */
function SwitchRow(props: { on: boolean; change(on: boolean): void; title: string; children: ReactNode }) {
  return (
    <label className="mt-4 flex cursor-pointer items-start gap-4 panel px-3.5 py-3 transition-colors hover:bg-hover">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-5 font-medium">{props.title}</span>
        <span className="mt-0.5 block text-[12px] leading-4 text-soft">{props.children}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={props.on}
        onChange={(e) => props.change(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-edge bg-field p-0.5 transition-colors duration-150 after:block after:size-3.5 after:rounded-full after:bg-white after:shadow-[0_1px_2px_#00000040] after:transition-transform after:duration-150 after:ease-out peer-checked:border-action peer-checked:bg-action peer-checked:after:translate-x-[14px] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
      />
    </label>
  );
}

type ImportProps = Pick<Data, "home" | "changes" | "scan"> & { imported(profiles: Profile[]): void; close(): void };

export function ImportSetup(props: ImportProps) {
  const { api, destination } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [step, setStep] = useState<"source" | "consent" | "preview">("source");
  const check = (value: string) => {
    const problem = setupProblem(value);
    setError(problem);
    if (problem) return;
    setText(value);
    setStep(destination ? "consent" : "preview");
  };
  const choose = async () => {
    setChoosing(true);
    try {
      const file = await api.openSetup();
      if (file !== null) check(file);
    } catch (e) {
      setError(t("Could not read the file. {error} Try another file or paste the setup below.", { error: backendText(String(e)) }));
    } finally {
      setChoosing(false);
    }
  };
  const back = () => setStep("source");
  if (step === "preview") return <ImportDialog {...props} text={text} back={back} />;
  if (step === "consent") {
    return (
      <Dialog key="consent" frame={frame} title={t("Preview a setup from this Mac")} confirm={t("Send for preview")}
        note={t("No changes will be made yet.")} onClose={props.close} onConfirm={() => setStep("preview")}>
        <p className="mt-0.5 text-soft">{t("The other machine will receive the profiles and any skill files in this setup. You can check what would change before importing.")}</p>
        <Button className="mt-3" size="sm" onClick={back}>{t("Back to setup")}</Button>
      </Dialog>
    );
  }
  return (
    <Dialog
      key="source"
      frame={frame}
      local
      onClose={props.close}
      title={t("Import a setup")}
      note={t("Nothing changes before you see what it brings.")}
      confirm={t("Read the text")}
      onConfirm={!choosing && text.trim() ? () => check(text) : null}
    >
      <p className="mt-0.5 text-soft">{t("Choose an exported file or paste setup text up to 20 MB.")}</p>
      <Button className="mt-4" icon="file" disabled={choosing} onClick={choose}>{t("Choose a file…")}</Button>
      <label className="mt-4 block">
        <span className={LABEL}>{t("Or paste the text")}</span>
        <textarea
          rows={6}
          value={text}
          readOnly={choosing}
          spellCheck={false}
          placeholder={t("The text starts with {char}", { char: "{" })}
          onChange={(e) => { setText(e.target.value); setError(null); }}
          className={`${AREA} resize-y font-mono text-[12px]`}
        />
      </label>
      {error && <p role="alert" className="mt-2 text-blocked">{error}</p>}
    </Dialog>
  );
}

/** The server sets that came with a setup, and what becomes of them. Lives above the preview, which reloads. */
function useAttachedSets(home: string, text: string, remote: boolean) {
  const sets = useMemo(() => {
    const raw = JSON.parse(text).server_sets;
    return raw === undefined ? [] : portableSets(JSON.stringify(raw));
  }, [text]);
  const key = setStorageKey(home, null);
  const [saved, setSaved] = useState(() => remote ? [] : readServerSets(storage.getItem(key)));
  const [message, report] = useState("");
  const [skip, setSkip] = useState(false);
  const existing = new Set(saved?.map(s => s.name.toLowerCase()));
  const fresh = remote ? [] : sets?.filter(s => !existing.has(s.name.toLowerCase())) ?? [];
  const save = () => {
    try {
      const now = readServerSets(storage.getItem(key));
      if (!now || JSON.stringify(now) !== JSON.stringify(saved)) {
        report(t("Your saved sets changed. Reopen this preview before saving."));
        return;
      }
      const updated = [...now, ...fresh];
      storage.setItem(key, JSON.stringify(updated));
      setSaved(updated);
      report(t("Saved. Review switches later under Profiles → Server sets."));
    } catch { report(t("The sets could not be saved on this Mac.")); }
  };
  return { sets, saved, existing, fresh, message, save, skip, setSkip };
}

function AttachedSets({ scan, attached, imports }: Pick<ImportProps, "scan"> & { attached: ReturnType<typeof useAttachedSets>; imports: boolean }) {
  const { sets, saved, existing, fresh, message, save, skip, setSkip } = attached;
  if (!sets || !saved) return <p className="mt-3 text-limited">{t("Server sets could not be read. They will be skipped.")}</p>;
  if (!sets.length) return null;
  const slots = serverSlots(scan);
  return (
    <section>
      <Part>{t("Attached MCP server sets")}</Part>
      {fresh.length > 0 && imports ? (
        <p className="flex items-start gap-2 rounded-control bg-limited/10 px-3.5 py-2.5 text-[13px] font-medium text-limited">
          <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
          {fresh.length === 1
            ? t("Importing profiles does not save this server set. Save it now or leave it out.")
            : t("Importing profiles does not save these server sets. Save them now or leave them out.")}
        </p>
      ) : null}
      <p className="mt-2 text-[13px] text-soft">{t("Existing sets stay unchanged. Nothing is switched on or off.")}</p>
      <ul className="card my-2">
        {sets.map(set => <li className="px-3 py-2 [overflow-wrap:anywhere]" key={set.name}>
          <details>
            <summary className="cursor-pointer font-medium">
              {set.name} · {existing.has(set.name.toLowerCase()) ? t("Already saved") :
                t("{matching} of {total}", { matching: plural(planSwitches(slots, set.choices).selected.size, "matching switch", "matching switches"), total: set.choices.length })}
            </summary>
            {set.choices.map(c => <p className="mt-1 text-[13px] text-soft" key={c.agent + ":" + c.name}>
              {c.name} · {AGENT[c.agent]} · {c.on ? t("On") : t("Off")} {planSwitches(slots, [c]).unavailable[0]?.reason}
            </p>)}
          </details>
        </li>)}
      </ul>
      {!!fresh.length && (
        <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button size="sm" variant="tinted" onClick={save}>{t("Save {sets}", { sets: plural(fresh.length, "new set") })}</Button>
          {imports && (
            <label className="flex cursor-pointer items-center gap-2 text-[13px]">
              <input type="checkbox" className="accent-action" checked={skip} onChange={e => setSkip(e.target.checked)} />
              {fresh.length === 1 ? t("Import without this set") : t("Import without these sets")}
            </label>
          )}
        </div>
      )}
      {message && <p role="status" className="text-soft">{message}</p>}
    </section>
  );
}

function ImportDialog(props: ImportProps & { text: string; back(): void }) {
  const { api, destination } = useMachine();
  const { text, home, changes } = props;
  const frame = useRef<HTMLDialogElement>(null);
  const [take, setTake] = useState(false);
  const [approved, setApproved] = useState<string | null>(null);
  const look = useLook(() => api.previewImport(text, take), take);
  const found = look && "found" in look ? look.found : null;
  const fresh = found?.skills.filter((s) => s.state.kind === "new") ?? [];
  const stays = found?.skills.filter((s) => s.state.kind === "different") ?? [];
  const refused = found?.skills.flatMap((s) => (s.state.kind === "refused" ? [`${s.name}: ${backendText(s.state.why)}`] : [])) ?? [];
  const missing = [...new Map(found?.profiles.flatMap((p) => p.missing).map((m) => [m.skill, m.from])).entries()];
  const replacing = found?.profiles.filter((p) => p.exists).length ?? 0;
  const nothing = found && found.profiles.length === 0 && found.edits.length === 0;
  const attached = useAttachedSets(home, text, !!destination);
  const unsaved = nothing ? 0 : attached.fresh.length;
  const undecided = unsaved > 0 && !attached.skip;
  const confirm = found && found.profiles.length > 0 ? t("Import {profiles}", { profiles: plural(found.profiles.length, "profile") }) : t("Import");
  return (
    <Dialog
      frame={frame}
      wide
      onClose={props.close}
      title={t("Import a setup")}
      note={undecided ? t("Save or leave out {sets} first.", { sets: plural(unsaved, "attached server set") }) : take ? t("Undo removes only the new skills.") : t("This turns nothing on or off.")}
      confirm={unsaved && attached.skip ? t("{action} without sets", { action: confirm }) : confirm}
      destructive={replacing > 0}
      onConfirm={
        found && canImport(found, approved) && !undecided && !changes.busy
          ? () => {
              void changes.perform(async () => {
                const { profiles, receipt } = await api.importSetup(text, take, found.stamp);
                props.imported(profiles);
                return receipt;
              });
              frame.current?.close();
            }
          : null
      }
    >
      <Button size="sm" onClick={props.back}>{t("Back to setup")}</Button>
      <Failure look={look} />
      {found && !destination && <AttachedSets scan={props.scan} attached={attached} imports={!nothing} />}
      {found && destination && attached.sets?.length !== 0 && (
        <p className="mt-3 text-limited">{t("The attached server sets will be left out. They can only be imported on this Mac.")}</p>
      )}
      {found && found.profiles.length > 0 && (
        <>
          <Part>{t("{profiles} · {count} to replace", { profiles: plural(found.profiles.length - replacing, "new profile"), count: number(replacing) })}</Part>
          <ul className="card overflow-hidden">
            {found.profiles.map((p) => (
              <li key={p.name} className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2">
                <b className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{p.name}</b>
                {p.exists && <Badge tone="limited">{t("Replaces yours")}</Badge>}
                <span className="shrink-0 text-[12px] text-soft tabular-nums">{plural(p.skills, "skill")}</span>
              </li>
            ))}
          </ul>
          {replacing > 0 && (
            <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-control bg-removed px-3.5 py-3">
              <input type="checkbox" className="mt-0.5 accent-action" checked={approved === found.stamp}
                onChange={(e) => setApproved(e.target.checked ? found.stamp : null)} />
              <span>{t("Replace {profiles}. Profile replacements can’t be undone.", { profiles: plural(replacing, "existing profile") })}</span>
            </label>
          )}
        </>
      )}
      {(fresh.length > 0 || take) && (
        <SwitchRow on={take} change={(value) => { setApproved(null); setTake(value); }} title={t("Also add {skills} from this file", { skills: plural(fresh.length, "new skill") })}>
          {take
            ? t("They go to ~/.agents/skills, which every agent but Claude Code reads. Agents follow what a skill says, so read the text below before you add one from someone else.")
            : t("They go to ~/.agents/skills, which every agent but Claude Code reads. Agents follow what a skill says, so read the text that this shows before you add one from someone else.")}
        </SwitchRow>
      )}
      {missing.length > 0 && (
        <>
          <Part>{t("Not on this machine")}</Part>
          <Bullets>
            {missing.map(([skill, from]) => (
              <li key={skill}>
                {from ? t("{skill}, from {source}", { skill, source: from }) : skill}
              </li>
            ))}
          </Bullets>
        </>
      )}
      {stays.length > 0 && (
        <>
          <Part>{t("Yours stays")}</Part>
          <p className="text-soft">{t("You have another version of {names}.", { names: some(stays.map((s) => s.name)) })}</p>
        </>
      )}
      {refused.length > 0 && (
        <>
          <Part>{t("Left out by nikothine")}</Part>
          <Bullets>
            {refused.map((line) => (
              <li key={line}>
                <Message>{line}</Message>
              </li>
            ))}
          </Bullets>
        </>
      )}
      {nothing && (
        <div className="mt-4 flex items-start gap-2.5 panel px-3.5 py-3">
          <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
          <p className="min-w-0 text-soft">{t("There is nothing new to import from this file.")}</p>
        </div>
      )}
      {found && found.edits.length > 0 && <Part>{t("What gets added")}</Part>}
      {found?.edits.map((edit) => <Change key={edit.path} edit={edit} home={home} />)}
    </Dialog>
  );
}

export function ImportedNotice({ profiles, dismiss }: { profiles: Profile[]; dismiss(): void }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => { notice.current?.scrollIntoView({ block: "nearest" }); }, [profiles]);
  return (
    <div ref={notice} role="status" className="mb-4 flex items-start gap-2.5 panel px-3.5 py-3">
      <Icon name="check" className="mt-0.5 size-4 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("Imported {profiles}", { profiles: plural(profiles.length, "profile") })}</p>
        <ul className="mt-1 flex max-h-28 flex-wrap gap-x-4 gap-y-1 overflow-y-auto">
          {profiles.map((p) => (
            <li key={p.id} className="min-w-0">
              <a className="text-accent underline underline-offset-2 [overflow-wrap:anywhere]" href={link(["profiles", p.id])}>{p.name}</a>
            </li>
          ))}
        </ul>
      </div>
      <Tool icon="close" label={t("Dismiss imported profiles")} onClick={dismiss} className="-mt-1 -mr-1" />
    </div>
  );
}
