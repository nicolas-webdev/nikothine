import { useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Dialog } from "../dialog";
import { Failed } from "../preview";
import { link } from "../route";
import { setStorageKey, chooseSwitches, planSwitches, readServerSets, replaceSet, setNameProblem, type ServerSet, registrationKey, serverSlots, type Choice, type Setting, type Slot } from "../server-sets";
import { ServerReview, type SwitchReview } from "../server-review";
import { AgentTile, BrandTile } from "../tile";
import { Button, Icon, Segmented, Title, Tool } from "../ui";
import { AGENT, plural } from "../words";
import { ShareServerSet } from "./share-server-set";
import { storage } from "../storage";
import { rich, t } from "../i18n";

type Edit = "create" | "update" | "delete";
const options = { skip: t("Skip"), off: t("Off"), on: t("On") };

export function ServerSets({ data }: { data: Data }) {
  const { destination } = useMachine();
  const key = setStorageKey(data.home, destination);
  return (
    <div className="@container mx-auto max-w-[920px]">

      <Title about={t("Choose which servers to turn on for a task. Save your choices for later or review a one-time change.")}>
        {t("Server sets")}
      </Title>
      {data.batchChanges ? <Editor data={data} key={key} storageKey={key} /> : (
        <p className="card p-4">{t("Update nikothine on this machine to use server sets. Individual switches are still available in MCP servers.")}</p>
      )}
    </div>
  );
}

function Editor({ data, storageKey }: { data: Data; storageKey: string }) {
  const [raw, setRaw] = useState(() => storage.getItem(storageKey));
  const saved = useMemo(() => readServerSets(raw), [raw]);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<Choice[] | null>(null);
  const [query, filter] = useState("");
  const [modal, edit] = useState<Edit | null>(null);
  const [review, setReview] = useState<SwitchReview | null>(null);
  const [sharing, setSharing] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, switchTo] = useState<string | null>(null);
  const discard = useRef<HTMLDialogElement>(null);
  const slots = useMemo(() => serverSlots(data.scan), [data.scan]);
  const current = useMemo(() => chooseSwitches([], slots, "current"), [slots]);
  const base = saved?.find(s => s.name === name)?.choices ?? current;
  const choices = draft ?? base;
  const { selected, actions, unavailable } = planSwitches(slots, choices);
  const original = new Map(base.map(c => [registrationKey(c), c]));
  const dirty = choices.length !== base.length || choices.some(c => {
    const start = original.get(registrationKey(c));
    return start?.on !== c.on || start.identity !== c.identity;
  });
  const needle = query.trim().toLowerCase();
  const visible = slots.filter(r => [r.name, AGENT[r.agent], r.target].some(s => s.toLowerCase().includes(needle)));
  const groups = [...new Set(visible.map(r => r.agent))];
  const change = (next: Choice[]) => { setDraft(next); setMessage(""); };
  const choose = (rows: Slot[], setting: Setting | "current") => change(chooseSwitches(choices, rows, setting));
  const load = (next: string) => {
    setName(next);
    setDraft(null);
    filter("");
    setMessage("");
  };
  const persist = (all: ServerSet[]) => {
    if (raw !== storage.getItem(storageKey)) throw new Error(t("Your saved sets changed. Reopen Server sets before saving."));
    const text = JSON.stringify(all);
    storage.setItem(storageKey, text);
    setRaw(text);
  };
  const save = (next: string) => {
    if (!saved || !modal) return;
    const problem = modal === "create" || (modal === "update" && next !== name) ? setNameProblem(next) : null;
    if (problem) throw new Error(problem);
    const all = modal === "create" ? [...saved] : saved.filter(set => set.name !== name);
    if (modal !== "delete") all.push({ name: next, choices });
    persist(all);
    load(modal === "delete" ? "" : next);
    setMessage(modal === "delete" ? t("Set deleted. No switches changed.") : t("Set saved here. No switches changed."));
    edit(null);
  };
  const locked = data.changes.busy;
  return (
    <>
      {!saved && <Failed>{t("Saved sets could not be read. They have been left untouched.")}</Failed>}
      <div className="panel mb-5 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-44 flex-1 items-center gap-2">
            <span className="shrink-0 font-medium">{t("Start from")}</span>
            <select className="field-control min-w-0 flex-1" value={name} disabled={locked}
              onChange={e => dirty ? switchTo(e.target.value) : load(e.target.value)}>
              <option value="">{t("Current switches")}</option>
              {saved?.map(set => <option key={set.name} value={set.name}>{set.name}</option>)}
            </select>
          </label>
          <Button disabled={!saved || locked || !choices.length} onClick={() => edit("create")}>{t("Save as…")}</Button>
          <Button className="min-w-24" disabled={!name || locked || !choices.length} onClick={() => edit("update")}>{name && dirty ? t("Update…") : t("Rename…")}</Button>
          <Button disabled={!saved || locked || dirty} title={dirty ? t("Save or reset your draft to share sets.") : t("Copy, import or sync with GitHub")}
            onClick={() => setSharing(true)}>{t("Share sets…")}</Button>
          <Tool label={t("Delete set")} icon="trash" disabled={!name || locked} onClick={() => edit("delete")} />
        </div>
        <p role="status" className="mt-2 text-[12px] leading-4 text-soft">
          {message || t("Saved on this Mac for the selected machine. Saving leaves agent settings unchanged.")}
        </p>
      </div>
      {!!unavailable.length && (
        <div className="panel mb-4 px-4 py-3">
          <p className="font-medium text-limited">{t("{switches} unavailable", { switches: plural(unavailable.length, "saved switch", "saved switches") })}</p>
          <p className="text-[13px] text-soft">{t("These choices stay in the set but will be skipped.")}</p>
          {unavailable.map(entry => (
            <div className="mt-1.5 flex items-center justify-between gap-3 text-[13px]" key={registrationKey(entry)}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{entry.name} · {AGENT[entry.agent]} · {entry.reason}</span>
              <Button size="sm" variant="ghost" disabled={locked}
                onClick={() => change(choices.filter(c => registrationKey(c) !== registrationKey(entry)))}>{t("Forget switch")}</Button>
            </div>
          ))}
        </div>
      )}
      {!!data.scan.problems.length && <p className="mb-3 text-limited">{t("The scan was incomplete. Check unreadable settings before switching servers.")}</p>}
      {slots.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="relative min-w-44 flex-1">
              <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-soft" />
              <input type="search" aria-label={t("Filter switches")} placeholder={t("Filter by server or agent")} className="quiet-input w-full pl-8"
                value={query} onChange={e => filter(e.target.value)} />
            </div>
            <p className="text-[13px] text-soft">{t("Skip leaves the switch unchanged.")}</p>
          </div>
          {!visible.length && <p className="py-5 text-soft">{t("No switches match.")} <button className="text-accent hover:underline" onClick={() => filter("")}>{t("Clear filter")}</button></p>}
          {groups.map(agent => {
            const rows = visible.filter(r => r.agent === agent);
            const editable = rows.filter(r => !r.reason);
            return (
              <section key={agent} className="mt-5" aria-label={AGENT[agent]} inert={locked}>
                <div className="mb-2.5 flex min-h-8 items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                    <AgentTile id={agent} size="sm" />{AGENT[agent]}
                  </h2>
                  {editable.length > 1 && (
                    <select className="field-control text-[12px]" aria-label={t("Set shown switches in {agent}", { agent: AGENT[agent] })}
                      value="" onChange={e => choose(editable, e.target.value as Setting | "current")}>
                      <option disabled value="">{t("Set {count} shown…", { count: editable.length })}</option>
                      <option value="on">{t("All on")}</option><option value="off">{t("All off")}</option>
                      <option value="skip">{t("Skip all")}</option><option value="current">{t("Use current switches")}</option>
                    </select>
                  )}
                </div>
                <ul className="card">
                  {rows.map(slot => {
                    const id = registrationKey(slot);
                    const value = selected.get(id) ?? "skip";
                    const changed = value !== "skip" && (value === "on") !== slot.on;
                    return (
                      <li key={id} className="flex min-h-14 items-center gap-3 px-4 py-2">
                        <BrandTile name={slot.name} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium [overflow-wrap:anywhere]">{slot.name}</span>
                          <span className="block truncate text-[12px] leading-[18px] text-soft" title={slot.target}>
                            {slot.on === null ? t("Unknown") : slot.on ? t("On now") : t("Off now")}{slot.target && ` · ${slot.target}`}
                          </span>
                        </span>
                        {slot.reason ? (
                          <a className="max-w-[52%] text-right text-[12px] leading-4 text-soft hover:text-accent hover:underline"
                            href={link(["mcp"], { q: slot.name })}>{slot.reason}</a>
                        ) : (
                          <Segmented<Setting> label={t("{name} in {agent}", { name: slot.name, agent: AGENT[agent] })} value={value} options={options}
                            className={changed ? "ring-1 ring-action/50" : ""} onChange={next => choose([slot], next)} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </>
      ) : <p className="card p-4">{rich("Server sets switch MCP servers in Codex, Grok Build and OpenCode. Add a server in {link} to get started.", {
        link: <a className="text-accent hover:underline" href={link(["discover", "servers"])}>{t("Discover")}</a>,
      })}</p>}
      <div className="sticky -bottom-8 z-10 mt-4 -mb-8 flex flex-wrap items-center gap-2 border-t border-rule bg-ground py-3">
        <p className="min-w-0 flex-1 text-[13px] leading-[18px] text-soft tabular-nums" role="status">
          {t("{switches} in set · {changes}", { switches: plural(selected.size, "switch", "switches"), changes: plural(actions.length, "change") })}{needle && t(" across all rows")}
        </p>
        <Button variant="ghost" disabled={locked || !dirty} onClick={() => { setDraft(null); setMessage(""); }}>{t("Reset")}</Button>
        <Button main disabled={locked || !actions.length} onClick={() => setReview({ actions, scan: data.scan })}>{t("Review changes…")}</Button>
      </div>
      {sharing && saved && <ShareServerSet sets={saved} selected={name} slots={slots} repository={data.cloud.connection?.repo ?? null}
        close={() => setSharing(false)} done={text => { setMessage(text); setSharing(false); }}
        save={set => { persist(replaceSet(saved, set)); load(set.name); }} />}
      {review && <ServerReview review={review} data={data} close={() => setReview(null)} />}
      {modal && <SetDialog mode={modal} name={name} taken={saved?.map(s => s.name) ?? []} count={choices.length} dirty={dirty} save={save} close={() => edit(null)} />}
      {pending !== null && (
        <Dialog frame={discard} title={t("Discard the unsaved choices?")} confirm={t("Discard choices")} destructive cancelLabel={t("Keep editing")}
          onClose={() => switchTo(null)} onConfirm={() => { load(pending); switchTo(null); }}>
          {t("Loading another set replaces your draft. It leaves the agents’ settings unchanged.")}
        </Dialog>
      )}
    </>
  );
}

function SetDialog({ mode, name, taken, count, dirty, save, close }: {
  mode: Edit; name: string; taken: string[]; count: number; dirty: boolean; save(name: string): void; close(): void;
}) {
  const frame = useRef<HTMLDialogElement>(null);
  const [value, setName] = useState(mode === "create" ? "" : name);
  const [error, fail] = useState("");
  const text = value.trim();
  const remove = mode === "delete";
  const rename = mode === "update" && !dirty;
  // Protect the display label only when naming a set here. A language
  // change must never invalidate an existing set or an imported file.
  const reserved = text.toLowerCase() === t("Current switches").toLowerCase() && (mode === "create" || text !== name);
  const takenName = reserved || text.toLowerCase() === "current switches" || taken.some(s => (mode === "create" || s !== name) && s.toLowerCase() === text.toLowerCase());
  const problem = remove || !text ? null : setNameProblem(text);
  // A set saved under an older name can still be updated.
  const kept = mode === "update" && text === name;
  const valid = remove || (text && !takenName && (!problem || kept) && (!rename || name !== text));
  const confirm = () => {
    try { save(text); } catch (e) { fail(e instanceof Error ? e.message : t("The set could not be saved.")); }
  };
  return (
    <Dialog frame={frame} title={remove ? t("Delete “{name}”?", { name }) : mode === "create" ? t("Save server set") : rename ? t("Rename server set") : t("Update server set")}
      onClose={close} destructive={remove} confirm={remove ? t("Delete set") : mode === "create" ? t("Save set") : rename ? t("Rename set") : t("Update set")}
      onConfirm={valid ? confirm : null} note={t("No agent settings change.")}>
      {remove ? t("This removes the saved set and discards any unsaved choices. Your servers stay configured.") : (
        <form onSubmit={e => { e.preventDefault(); if (valid) confirm(); }}>
          <label className="block font-medium">{t("Set name")}
            <input autoFocus className="field-control mt-1.5 w-full" maxLength={100} value={value}
              placeholder={t("For example, Design review")} onChange={e => setName(e.target.value)} />
          </label>
          <p className="mt-2 text-[13px] text-soft">{t("{switches} saved for this machine. New servers will stay as they are.", { switches: plural(count, "switch", "switches") })}</p>
          {takenName && <p role="alert" className="mt-2 text-blocked">{t("That name is already in use.")}</p>}
          {problem && (kept
            ? <p className="mt-2 text-limited">{t("This set works here but cannot be shared under this name. {problem}", { problem })}</p>
            : <p role="alert" className="mt-2 text-blocked">{problem}</p>)}
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-blocked">{error}</p>}
    </Dialog>
  );
}
