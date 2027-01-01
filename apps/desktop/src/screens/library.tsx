import { composing } from "../keyboard";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Dialog } from "../dialog";
import {
  type Overview, type Preference, agents, assignments, baselineFor, destinationPath, drift, installerManaged, itemKey, itemName, overview, overviewText, undetected,
  preference, savePreference, standing, updatesText,
} from "../library";
import { type Diff, type DiffEntry, type Plan, type Review, failure, previewAssignments, reviewUpdates } from "../library-batch";
import { address, managed } from "../machines";
import { Logo } from "../parts";
import { backendText, rich, t } from "../i18n";
import { PreviewBox } from "../preview";
import { link, parse } from "../route";

import type { LibraryCommand, Document, Edition, FileInfo, Inventory, Item, Placement, Presence, SourceState } from "../types";
import { IconTile, SkillTile } from "../tile";
import { Badge, Button, EmptyState, Icon, Mark, Path, Skeleton, Title, Tool } from "../ui";
import { AGENT, day, list, number, plural, time } from "../words";

type Updates = { at: Date; states: Map<string, SourceState> };

/** "This Mac" is also the stored key of the machine, so it is translated only where it is shown. */
const machineName = (host: string) => (host === "This Mac" ? t("This Mac") : host);

/** Where a master copy came from, in a few words. */
function originText(entry: Edition): string {
  if (entry.upstream) return `${entry.upstream.repo} · ${entry.upstream.commit.slice(0, 7)}`;
  return entry.item.kind === "instructions" ? t("AGENTS.md · Personal instructions") : t("SKILL.md · Personal skill");
}

const DIFF_LINES = 14;

/** One file of a source review, drawn the way Change draws a repair. */
function SourceDiff({ name, change }: { name: string; change: DiffEntry }) {
  const total = change.lines.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  const [all, setAll] = useState(total <= DIFF_LINES + 4);
  let left = all ? Infinity : DIFF_LINES;
  const hunks = change.lines.flatMap(hunk => {
    const lines = hunk.lines.slice(0, left);
    left -= lines.length;
    return lines.length ? [{ ...hunk, lines }] : [];
  });
  const flags = [change.removed ? t("Removed") : null, change.executable ? t("Program") : null].filter(Boolean).join(" · ");
  return (
    <div className="panel mb-3 overflow-hidden">
      <p className="flex justify-between gap-4 bg-side px-3.5 py-2">
        <b className="min-w-0 font-semibold"><Path>{name}</Path></b>
        {flags && <span className="shrink-0 text-soft">{flags}</span>}
      </p>
      {hunks.map(hunk => (
        <div key={hunk.line} className="cursor-text border-t border-rule font-mono text-[12px] leading-5 select-text">
          {hunk.lines.map((line, i) => (
            <p key={i} className={`flex gap-2 px-3.5 ${line.side === "first" ? "bg-removed" : line.side === "second" ? "bg-added" : ""}`}>
              <span className={`w-2 shrink-0 select-none ${line.side === "first" ? "text-blocked" : line.side === "second" ? "text-loaded" : "text-soft"}`}>
                {line.side === "first" ? "−" : line.side === "second" ? "+" : ""}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">{line.text || " "}</span>
            </p>
          ))}
        </div>
      ))}
      {!all && (
        <button type="button" onClick={() => setAll(true)}
          className="w-full border-t border-rule bg-side px-3.5 py-1.5 text-left font-semibold text-accent hover:underline">
          {t("Show all {count} lines", { count: number(total) })}
        </button>
      )}
    </div>
  );
}

export function Library({ data }: { data: Data }) {
  const { api, destination } = useMachine();
  const here = destination ? address(destination) : "This Mac";
  const machines = [...new Set(["This Mac", ...managed().map(address), here])];
  const [host, setHost] = useState(here);
  const [entries, setEntries] = useState<Edition[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loads, retry] = useState(0);
  const [requested] = useState(() => parse(location.hash).query.get("item"));
  const [opened, setOpened] = useState(requested);
  const requestedRow = useRef<HTMLLIElement>(null);
  const loaded = entries !== null;
  useEffect(() => {
    if (loaded) requestedRow.current?.scrollIntoView({ block: "start" });
  }, [loaded]);
  const [repo, setRepo] = useState("");
  const [path, setPath] = useState("");
  const [newSkill, setNewSkill] = useState<string | null>(null);

  const [github, setGithub] = useState(false);
  const [personal, setPersonal] = useState<FileInfo[] | null>(null);
  const [draft, edit] = useState<Document | null>(null);
  const [contents, setContents] = useState<Document | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof reviewUpdates>> | null>(null);
  const [selected, setSelected] = useState<Review[]>([]);
  const [savedCount, setSavedCount] = useState(0);
  const [deployment, setDeployment] = useState<Awaited<ReturnType<typeof previewAssignments>> | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [, redraw] = useState(0);
  const [revision, recheck] = useState(0);
  const [readingCopies, setReadingCopies] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [copies, setCopies] = useState<Map<string, Presence[]>>(new Map());
  const [updates, setUpdates] = useState<Updates | null>(null);
  const [checking, setChecking] = useState(false);
  const [forget, setForget] = useState<Edition | null>(null);
  const [exception, setException] = useState<Placement | null>(null);
  const [reason, setReason] = useState("");
  const frame = useRef<HTMLDialogElement>(null);
  const busy = pending || checking || data.changes.busy;
  // With one source there is nothing to choose, so it stands open.
  const current = opened === null && entries?.length === 1 ? entries[0] : entries?.find(e => itemKey(e.item) === opened);
  const fromGitHub = entries?.filter(e => e.upstream) ?? [];

  useEffect(() => {
    let live = true;
    setLoadError(null);
    void api.library<Edition[]>({ op: "list" }).then(items => {
      if (!live) return;
      setEntries(items);
      setLoadError(null);
    }, e => { if (live) setLoadError(failure(e)); });
    return () => { live = false; };
  }, [api, loads]);

  // Every copy of every source at once, so the list can say what is out of date.
  useEffect(() => {
    setCopyError("");
    if (!entries?.length || host !== here) {
      setReadingCopies(false);
      setCopies(new Map());
      return;
    }
    setReadingCopies(true);
    let live = true;
    const places = entries.flatMap(entry => agents.map(agent => ({ agent, item: entry.item })));
    void api.checkLibrary(places).then(found => {
      if (!live) return;
      const next = new Map<string, Presence[]>();
      entries.forEach((entry, e) => {
        const some = found.slice(e * agents.length, (e + 1) * agents.length);
        next.set(itemKey(entry.item), some);
        agents.forEach((agent, a) => {
          const place = { agent, item: entry.item };
          const pref = preference(host, place);
          const copy = some[a];
          // A copy that reached the master another way is up to date again.
          if (pref?.mode === "assigned" && pref.baseline !== entry.digest && copy?.state === "present" && copy.digest === entry.digest) {
            savePreference(host, place, { mode: "assigned", baseline: entry.digest });
          }
        });
      });
      setCopies(next);
    }, e => {
      if (live) {
        setCopies(new Map());
        setCopyError(failure(e));
      }
    }).finally(() => { if (live) setReadingCopies(false); });
    return () => { live = false; };
  }, [api, entries, here, host, data.scan, revision]);

  const run = async (job: () => Promise<void>) => {
    setError("");
    setSavedCount(0);
    setPending(true);
    try { await job(); } catch (e) { setError(failure(e)); } finally { setPending(false); }
  };
  const reviewSource = async (document: Document) => {
    const old = entries?.find(e => itemKey(e.item) === itemKey(document.item));
    const diff = await api.library<Diff>({ op: "diff", document });
    setReview({ document, previous: old?.digest ?? null, diff });
  };
  const fetchSource = (request: Extract<LibraryCommand, { op: "fetch" }>, expected?: Item) => run(async () => {
    const doc = await api.library<Document>(request);
    if (expected && itemKey(expected) !== itemKey(doc.item)) throw new Error(t("The skill has another name on GitHub now. Import it as a new source."));
    await reviewSource(doc);
  });
  const checkUpdates = async () => {
    setError("");
    setSavedCount(0);
    setChecking(true);
    try {
      const states = await api.library<SourceState[]>({ op: "updates" });
      setUpdates({ at: new Date(), states: new Map(states.map(s => [itemKey(s.item), s])) });
      const first = states.find(s => s.changed);
      if (first) setOpened(itemKey(first.item));
    } catch (e) {
      setError(t("GitHub could not be checked: {error}", { error: failure(e) }));
    } finally {
      setChecking(false);
    }
  };
  const saveSource = ({ document, previous }: Review) => api.library<Edition[]>({ op: "save", document, previous });
  // Publish one list after all saves, so the destination scan runs once.
  const savedSources = (saved: Edition[], keys: Set<string>) => {
    setEntries(saved);
    setDeployment(null);
    setOpened(keys.values().next().value ?? null);
    edit(null);
    setPersonal(null);
    setUpdates(old => {
      if (!old) return old;
      const states = new Map(old.states);
      for (const key of keys) {
        const state = states.get(key);
        if (!saved.some(e => itemKey(e.item) === key && e.upstream)) states.delete(key);
        else if (state) states.set(key, { ...state, changed: false, error: null });
      }
      return { ...old, states };
    });
    window.dispatchEvent(new Event("library-changed"));
  };
  const previewGroup = async (sources: Edition[]) => {
    setDeployment(null);
    if (host !== here) return;
    const targets = assignments(host, sources);
    if (targets.length) setDeployment(await previewAssignments(api, targets));
  };
  const saveSelected = () => run(async () => {
    setBatch(null);
    setSelected([]);
    const keys = new Set<string>();
    const failures: string[] = [];
    let saved: Edition[] = [];
    for (const review of selected) {
      try {
        saved = await saveSource(review);
        keys.add(itemKey(review.document.item));
      } catch (error) {
        failures.push(`${itemName(review.document.item)} · ${failure(error)}`);
      }
    }
    if (keys.size) {
      savedSources(saved, keys);
      if (!failures.length) setSavedCount(keys.size);
    }
    try {
      await previewGroup(saved.filter(e => keys.has(itemKey(e.item))));
    } catch (error) {
      failures.push(t("Could not preview agent copies · {error}", { error: failure(error) }));
    }
    if (failures.length) setError(t("{saved} of {total} saved. {errors}", { saved: keys.size, total: selected.length, errors: failures.join(" · ") }));
  });
  const preview = (place: Placement, baseline: string | null, saved: string | null, digest: string, write: Plan["write"]) => run(async () => {
    if (here !== host) return;
    const document = await api.library<Document>({ op: "read", item: place.item });
    const delivery = { document, agent: place.agent, baseline };
    setPlan({ delivery, preview: await api.previewLibrary(delivery), digest, write, saved });
  });
  const apply = (plan: Plan) => data.changes.perform(async () => {
    const { delivery, preview, digest } = plan;
    const place = { item: delivery.document.item, agent: delivery.agent };
    const saved = await api.library<Edition[]>({ op: "list" });
    const pref = preference(host, place);
    if (host !== here || pref?.mode !== "assigned" || pref.baseline !== (plan.saved === undefined ? delivery.baseline : plan.saved) ||
      !saved.some(e => itemKey(e.item) === itemKey(place.item) && e.digest === digest)) {
      // Activity classifies the original cause before it is localized.
      throw new Error("The assignment or the master copy changed. Preview again");
    }
    const receipt = await api.applyLibrary(delivery, preview.stamp);
    setSavedCount(0);
    savePreference(host, place, { mode: "assigned", baseline: digest });
    setDeployment(group => group && {
      ...group,
      plans: group.plans.filter(p => p.delivery.agent !== place.agent || itemKey(p.delivery.document.item) !== itemKey(place.item)),
    });
    return receipt;
  });
  const openInventory = () => void run(async () => {
    const inventory = await api.library<Inventory>({ op: "inventory" });
    setPersonal(inventory.files.filter(f => f.digest && !f.protected));
  });
  const writeInstructions = () => void run(async () => {
    const existing = entries?.find(e => e.item.kind === "instructions");
    edit(existing ? await api.library<Document>({ op: "read", item: existing.item }) :
      { item: { kind: "instructions" }, files: { "AGENTS.md": "" }, programs: [], upstream: null });
  });
  const remove = (entry: Edition) => run(async () => {
    setEntries(await api.library<Edition[]>({ op: "forget", item: entry.item, previous: entry.digest }));
    for (const machine of machines) for (const agent of agents) savePreference(machine, { item: entry.item, agent }, null);
    setDeployment(null);
    setUpdates(null);
    setForget(null);
    setOpened(null);
    edit(null);
  });
  const reload = () => {
    setLoadError(null);
    retry(n => n + 1);
  };
  const locked = busy || !!draft || entries === null;
  const nameTaken = newSkill !== null && !!entries?.some(e => itemKey(e.item).toLowerCase() === `skill:${newSkill.toLowerCase()}`);
  const nameOk = newSkill !== null && /^[a-z0-9_-][a-z0-9_.-]{0,127}$/i.test(newSkill) && !nameTaken;
  const startDraft = newSkill !== null && nameOk ? () => {
    edit({ item: { kind: "skill", name: newSkill }, files: { "SKILL.md": `---\nname: ${newSkill}\ndescription: \n---\n\n` }, programs: [], upstream: null });
    frame.current?.close();
  } : null;
  const changed = fromGitHub.filter(e => updates?.states.get(itemKey(e.item))?.changed);
  const changedCount = changed.length;
  const assigned = host === here && entries && assignments(host, entries).length > 0;
  const hasInstructions = entries?.some(e => e.item.kind === "instructions");
  const adders = (main: boolean) => (
    <>
      <Button main={main} icon="plus" disabled={locked} onClick={() => setNewSkill("")}>{t("Write a skill")}</Button>
      <Button icon="download" disabled={locked} onClick={openInventory}>{t("Import from this Mac")}</Button>
      <Button icon="globe" disabled={locked} onClick={() => setGithub(true)}>{t("Import from GitHub…")}</Button>

      {!hasInstructions && <Button icon="instructions" disabled={locked} onClick={writeInstructions}>{t("Write shared instructions")}</Button>}
    </>
  );

  return (
    <div className="mx-auto w-full max-w-[920px] pb-4">
      <Title
        about={t("Save skills and instructions here, then preview updates for each agent.")}
        count={entries?.length ? number(entries.length) : undefined}
        aside={fromGitHub.length > 0 && (
          <Button icon="reload" disabled={checking || busy || !!draft} onClick={() => void checkUpdates()}
            title={t("Ask GitHub whether {sources} changed there", { sources: plural(fromGitHub.length, "source") })}>
            {t("Check for updates")}
          </Button>
        )}
      >
        {t("Library")}
        {(pending || checking) && <Icon name="reload" className="ml-2 inline-block size-4 spin-slow text-soft" />}
      </Title>
      {error && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-[10px] border border-blocked/30 bg-raised px-3.5 py-2.5 text-[12px] leading-5 text-blocked">
          <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{error}</span>
          <Tool icon="close" label={t("Dismiss")} onClick={() => setError("")} className="-my-1 -mr-1.5" />
        </p>
      )}
      {(pending || checking) && (
        <p role="status" className="sr-only">
          {checking ? t("Asking GitHub about {sources}…", { sources: plural(fromGitHub.length, "source") }) : t("Reading or saving the Library copy…")}
        </p>
      )}
      {updates && (
        <p role="status" className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 panel px-3.5 py-2.5 text-[12px] leading-5">
          <Icon name={changedCount > 0 ? "info" : "checkCircle"} className={`size-4 shrink-0 ${changedCount > 0 ? "text-accent" : "text-loaded"}`} />
          <span className="min-w-0 flex-1">
            {savedCount > 0
              ? t("Saved {updates} in the Library. Agent files stay unchanged until you confirm.", { updates: plural(savedCount, "update") })
              : updatesText([...updates.states.values()])}
            {changedCount > 0 && !savedCount && t(" Review each update before saving it to the Library.")}
          </span>
          {changedCount > 0 && (
            <Button main size="sm" disabled={locked || checking} onClick={() => void run(async () => {
              setSelected([]);
              setBatch(await reviewUpdates(api, changed));
            })}>{t("Review {updates}…", { updates: plural(changedCount, "update") })}</Button>
          )}
          <span className="text-soft">{t("Checked at {time}", { time: time(updates.at) })}</span>
        </p>
      )}

      {deployment && (
        <section aria-label={t("Assigned previews")} className="panel mb-4 space-y-3 p-4">
          <div className="flex items-center gap-2">
            <h2 className="mr-auto font-semibold">{t("Assigned copies on {machine}", { machine: machineName(host) })}</h2>
            <Tool icon="close" label={t("Close previews")} onClick={() => setDeployment(null)} />
          </div>
          <p className="text-[13px] text-soft">{deployment.plans.length
            ? t("Confirm each agent copy separately. You can undo each change.")
            : t("No pending changes to preview.")}</p>
          {deployment.skipped.map((reason, i) => <p key={i} className="text-[12px] text-limited [overflow-wrap:anywhere]">{t("Skipped · {reason}", { reason })}</p>)}
          {deployment.plans.map(p => {
            const names = { name: itemName(p.delivery.document.item), agent: AGENT[p.delivery.agent] };
            const title = p.write === "update" ? t("Update {name} in {agent}", names) : t("Install {name} in {agent}", names);
            return (
              <div key={title} className="space-y-2 border-t border-rule pt-3">
                <h3 className="font-medium [overflow-wrap:anywhere]">{title}</h3>
                <PreviewBox look={{ preview: p.preview }} home={data.home} />
                <Button size="sm" disabled={busy} label={title} onClick={() => void apply(p)}>{p.write === "update" ? t("Update") : t("Install")}</Button>
              </div>
            );
          })}
        </section>
      )}

      {entries !== null && entries.length > 0 && (
        <section aria-label={t("Add to the Library")} className="mb-5 flex flex-wrap items-center gap-2">
          {adders(false)}
          <a href={link(["discover"])} className="ml-1 inline-flex items-center gap-1 rounded-[6px] text-[12px] font-medium text-accent hover:underline">
            {t("Discover skills")}
            <Icon name="next" className="size-3" />
          </a>
        </section>
      )}

      {personal && (
        <PersonalList files={personal} entries={entries ?? []} busy={busy} close={() => setPersonal(null)}
          pick={(file, digest) => void run(async () => reviewSource(await api.library<Document>({ op: "capture", file, digest })))} />
      )}
      {draft && (
        <section aria-label={t("Edit {name}", { name: itemName(draft.item) })} className="card mb-5 overflow-hidden">
          <header className="flex flex-wrap items-center gap-2 px-4 py-3">
            <h2 className="min-w-0 flex-1 [overflow-wrap:anywhere] text-[17px] leading-6 font-semibold tracking-[-0.01em]">{itemName(draft.item)}</h2>
            <Badge tone="neutral">{draft.item.kind === "instructions" ? t("Instructions") : t("Skill")}</Badge>
          </header>
          {draft.item.kind === "instructions" && (
            <p className="px-4 pt-3 text-[13px] leading-[18px] text-soft">{t("Write rules for all projects here. After saving, choose which agents receive them.")}</p>
          )}
          {Object.entries(draft.files).map(([name, value]) => (
            <div key={name} className="px-4 py-3">
              <label className="block">
                <span className="flex items-center gap-2 text-[12px] leading-4 font-medium text-soft">
                  <Icon name="file" className="size-3.5 shrink-0" />
                  <span className="[overflow-wrap:anywhere] font-mono">{name}</span>
                </span>
                <textarea
                  className="mt-1.5 block min-h-56 w-full resize-y rounded-control border border-edge bg-ground px-3 py-2 font-mono text-[12px] leading-5"
                  spellCheck={false}
                  autoFocus={name === "SKILL.md" || name === "AGENTS.md"}
                  value={value}
                  onKeyDown={e => {
                    if (composing(e.nativeEvent)) return;
                    if (e.key === "s" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      if (!busy) void run(() => reviewSource(draft));
                    }
                  }}
                  onChange={e => edit({ ...draft, upstream: null, files: { ...draft.files, [name]: e.target.value } })}
                />
              </label>
            </div>
          ))}
          {draft.upstream && (
            <p className="flex items-start gap-2 px-4 py-2.5 text-[12px] leading-4 text-limited">
              <Icon name="warning" className="mt-px size-3.5 shrink-0" />
              {t("A change makes this your own copy, and updates from GitHub stop.")}
            </p>
          )}
          <footer className="flex flex-wrap items-center gap-2 px-4 py-3">
            <span className="mr-auto text-[12px] text-soft">{t("Saving to the Library leaves agent files unchanged.")}</span>
            <Button disabled={busy} onClick={() => edit(null)}>{t("Cancel")}</Button>
            <Button main disabled={busy} onClick={() => void run(() => reviewSource(draft))}>{t("Review and save…")}</Button>
          </footer>
        </section>
      )}
      {entries === null && loadError !== null && (
        <EmptyState art="error" title={t("The Library could not be read")}
          actions={<Button main icon="reload" onClick={reload}>{t("Try again")}</Button>}>
          <span className="[overflow-wrap:anywhere]">{loadError}</span>
        </EmptyState>
      )}
      {entries === null && loadError === null && (
        <div className="card overflow-hidden p-2">
          <Skeleton lines={4} />
        </div>
      )}
      {entries?.length === 0 && !draft && personal === null && (
        <EmptyState art="door" title={t("Add your first skill or instructions")} actions={<div className="flex flex-wrap gap-2">{adders(true)}</div>}>
          <ol className="list-decimal space-y-1 pl-4 text-left">
            <li>{t("Write or import a file to save a copy in the Library.")}</li>
            <li>{t("Choose which agents get it, and see where their copies differ.")}</li>
            <li>{t("Preview the files and confirm each install or update.")}</li>
          </ol>
        </EmptyState>
      )}

      {entries && entries.length > 0 && (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.014em]">{t("Saved on this Mac")}</h2>
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-[12px] text-soft">
              {assigned && <Button size="sm" icon="eye" disabled={locked || readingCopies}
                onClick={() => void run(() => previewGroup(entries))}>{t("Preview assigned copies…")}</Button>}
              <label className="flex min-w-0 items-center gap-2">
                <span className="shrink-0">{t("Agent copies on")}</span>
                {machines.length > 1 ? (
                  <select className="field-control h-7 min-w-0 max-w-60 text-[12px] text-ink" value={host}
                    disabled={busy} onChange={e => { setDeployment(null); setHost(e.target.value); }}>
                    {machines.map(machine => <option key={machine} value={machine}>{machineName(machine)}</option>)}
                  </select>
                ) : <b className="font-medium text-ink">{machineName(host)}</b>}
              </label>
              <Tool icon="reload" label={t("Recheck agent copies")} disabled={busy || readingCopies || host !== here}
                className={host !== here ? "invisible" : undefined}
                iconClassName={readingCopies ? "size-3.5 spin-slow" : "size-3.5"} onClick={() => recheck(n => n + 1)} />
            </div>
          </div>
          {copyError && <p role="alert" className="mb-3 text-blocked [overflow-wrap:anywhere]">{t("Could not check agent files. {error} Use Recheck agent copies to try again.", { error: copyError })}</p>}
          <ul className="card overflow-hidden">
            {entries.map(entry => {
              const key = itemKey(entry.item);
              const open = current !== undefined && itemKey(current.item) === key;
              const found = host === here ? copies.get(key) ?? [] : [];
              const view = overview(host, entry, found);
              const summary = overviewText(view);
              const update = updates?.states.get(key);
              return (
                <li key={key} ref={key === requested ? requestedRow : null} className="border-b border-rule last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpened(open ? "" : key)}
                    className={`flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-left transition-colors duration-100 hover:bg-hover ${open ? "bg-side/70" : ""}`}
                  >
                    {entry.item.kind === "skill" ? <SkillTile name={itemName(entry.item)} /> : <IconTile icon="instructions" tone="quiet" />}
                    <span className="min-w-[10rem] flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]">{itemName(entry.item)}</span>
                        {update?.changed && <Badge tone="accent"><Icon name="download" className="size-3" />{t("New version on GitHub")}</Badge>}
                        {update?.error && <Badge tone="limited">{t("Not checked")}</Badge>}
                      </span>
                      <span className="block text-[12px] leading-4 text-soft [overflow-wrap:anywhere]">{originText(entry)}</span>
                    </span>
                    <span className="hidden @min-[680px]:flex"><Holders view={view} entry={entry} host={host} copies={found} /></span>
                    <Badge tone={summary.tone}>{summary.text}</Badge>
                    <Icon name="next" className={`size-3.5 shrink-0 text-soft motion-safe:transition-transform ${open ? "rotate-90" : ""}`} />
                  </button>
                  {open && (
                    <SourceDetail
                      entry={entry}
                      update={update}
                      host={host}
                      here={here}
                      reading={readingCopies}
                      copies={found}
                      busy={busy}
                      draft={!!draft}
                      remove={() => { setError(""); setForget(entry); }}
                      view={() => void run(async () => setContents(await api.library<Document>({ op: "read", item: entry.item })))}
                      review={() => entry.upstream && void fetchSource({ op: "fetch", repo: entry.upstream.repo, path: entry.upstream.path }, entry.item)}
                      edit={() => void run(async () => edit(await api.library<Document>({ op: "read", item: entry.item })))}
                      preview={(place, baseline, saved, write) => void preview(place, baseline, saved, entry.digest, write)}
                      change={(place, value) => { setDeployment(null); savePreference(host, place, value); redraw(n => n + 1); }}
                      exclude={(place) => { setReason(""); setException(place); }}
                    />
                  )}
                </li>
              );
            })}
          </ul>
          {current === undefined && entries.length > 1 && (
            <p className="mt-2 text-[12px] text-soft">{t("Open a row to see the saved files and track copies in each agent.")}</p>
          )}
        </>
      )}
      {newSkill !== null && (
        <Dialog local frame={frame} title={t("Write a skill")} confirm={t("Start writing")} onClose={() => setNewSkill(null)}
          note={t("Nothing is saved yet.")}
          onConfirm={startDraft}>
          <label className="mt-2 block text-[12px] font-medium">
            {t("Name")}
            <input className="field-control mt-1.5 w-full" value={newSkill} maxLength={128} autoFocus spellCheck={false} autoCapitalize="none"
              placeholder="my-skill" onChange={e => setNewSkill(e.target.value)}
              onKeyDown={e => { if (!composing(e.nativeEvent) && e.key === "Enter" && startDraft) { e.preventDefault(); startDraft(); } }} />
          </label>
          <p className="mt-2 text-[13px] leading-[18px] text-soft">{t("You type it after a slash to call the skill. Use letters, numbers, dashes, underscores or dots, and no spaces.")}</p>
          {nameTaken && <p role="alert" className="mt-2 text-[12px] leading-4 text-blocked">{t("A skill with this name is already in the Library.")}</p>}
        </Dialog>
      )}

      {github && (
        <Dialog local frame={frame} title={t("Import a skill from GitHub")} confirm={t("Read from GitHub")} onClose={() => setGithub(false)}
          note={t("You review every file before it is saved.")}
          onConfirm={!repo.trim() || busy || !!draft ? null : () => { setGithub(false); void fetchSource({ op: "fetch", repo: repo.trim(), path: path.trim() }); }}>
          <p className="mt-1 text-[13px] leading-5 text-soft">
            {t("nikothine reads the folder at its latest commit with gh on this Mac, and keeps that version. Check for updates later to see whether it changed.")}
          </p>
          <div className="mt-4 space-y-3">
            <label className="block text-[12px] font-medium">
              {t("Repository")}
              <input className="field-control mt-1.5 w-full" placeholder="owner/repository" value={repo} spellCheck={false} autoCapitalize="none" autoFocus
                onChange={e => setRepo(e.target.value)} />
            </label>
            <label className="block text-[12px] font-medium">
              {t("Folder that holds SKILL.md")}
              <input className="field-control mt-1.5 w-full" placeholder={t("skills/my-skill, or empty for the top folder")} value={path} spellCheck={false} autoCapitalize="none"
                onChange={e => setPath(e.target.value)} />
            </label>
          </div>
          <p className="mt-3 text-[13px] leading-[18px] text-soft">
            {rich("To search skills.sh instead, use {link}.", {
              link: <a href={link(["discover"])} onClick={() => setGithub(false)} className="font-medium text-accent hover:underline">{t("Discover")}</a>,
            })}
          </p>
        </Dialog>
      )}
      {contents && (
        <Dialog local wide frame={frame} title={itemName(contents.item)} note={t("Library copy on this Mac")}
          cancelLabel={t("Done")} confirm={t("Edit Library copy")} onClose={() => setContents(null)}
          onConfirm={busy || draft ? null : () => { setContents(null); edit(contents); }}>
          {Object.entries(contents.files).sort(([a], [b]) => Number(b === "SKILL.md") - Number(a === "SKILL.md"))
            .map(([name, text], i) => (
              <details key={name} open={i === 0} className="mb-2 rounded-control bg-field">
                <summary className="cursor-pointer px-3 py-2 font-medium [overflow-wrap:anywhere]">
                  {name} {contents.programs.includes(name) && <Badge tone="limited">{t("Executable")}</Badge>}
                </summary>
                <pre className="cursor-text border-t border-rule p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{text}</pre>
              </details>
            ))}
        </Dialog>
      )}
      {forget && (
        <Dialog local frame={frame} title={t("Remove {name} from the Library?", { name: itemName(forget.item) })}
          destructive confirm={t("Remove from Library")} onClose={() => setForget(null)}
          onConfirm={busy ? null : () => void remove(forget)} note={t("Installed copies stay in place.")}>
          <p>{t("This removes the saved copy on this Mac and its assignments and exclusions across machines. You can’t undo it.")}</p>
          {error && <p role="alert" className="mt-2 text-blocked [overflow-wrap:anywhere]">{error}</p>}
        </Dialog>
      )}
      {exception && (
        <Dialog local frame={frame} title={t("Exclude {agent} from {name}", { agent: AGENT[exception.agent], name: itemName(exception.item) })}
          confirm={t("Exclude")} onClose={() => setException(null)} note={t("On {machine}. Files stay where they are.", { machine: machineName(host) })}
          onConfirm={!reason.trim() ? null : () => {
            setDeployment(null);
            savePreference(host, exception, { mode: "excluded", reason: reason.trim(), date: day(Date.now() / 1000) });
            setException(null);
            redraw(n => n + 1);
          }}>
          <p className="mt-1 text-[13px] leading-5 text-soft">{t("This removes any assignment and saves a dated reason on this Mac. Clear the exclusion to assign this agent again.")}</p>
          <label className="mt-3 block text-[12px] font-medium">
            {t("Reason")}
            <input className="field-control mt-1.5 w-full" value={reason} maxLength={300} autoFocus placeholder={t("For example, Codex has its own version")}
              onChange={e => setReason(e.target.value)} />
          </label>
        </Dialog>
      )}
      {batch && (
        <Dialog local wide frame={frame} title={t("Review GitHub updates")}
          note={host === here ? t("Save to the Library and preview assigned copies. Agent files stay unchanged.") : t("Only the Library changes. Connect to the selected machine to preview its files.")}
          confirm={t("Save selected ({count})", { count: selected.length })} onClose={() => { setBatch(null); setSelected([]); }}
          onConfirm={busy || !selected.length ? null : () => void saveSelected()}>
          {batch.errors.map((message, i) => <p key={i} className="mb-2 text-limited [overflow-wrap:anywhere]">{message}</p>)}
          {batch.reviews.length > 1 && (
            <Button size="sm" onClick={() => setSelected(selected.length === batch.reviews.length ? [] : batch.reviews)}>
              {selected.length === batch.reviews.length ? t("Clear selection") : t("Select all")}
            </Button>
          )}
          {batch.reviews.map(r => (
            <section key={itemKey(r.document.item)} className="mt-4 border-t border-rule pt-3">
              <label className="flex items-center gap-2 font-semibold [overflow-wrap:anywhere]">
                <input type="checkbox" checked={selected.includes(r)}
                  onChange={event => setSelected(event.target.checked ? [...selected, r] : selected.filter(s => s !== r))} />
                {itemName(r.document.item)}
              </label>
              <p className="my-2 text-[12px] text-soft [overflow-wrap:anywhere]">{r.document.upstream?.repo} · {r.document.upstream?.commit}</p>
              {Object.entries(r.diff).map(([file, change]) => <SourceDiff key={file} name={file} change={change} />)}
            </section>
          ))}
        </Dialog>
      )}
      {review && (
        <Dialog local wide frame={frame} title={review.previous ? t("Update {name} in the Library", { name: itemName(review.document.item) }) : t("Save {name} in the Library", { name: itemName(review.document.item) })}
          note={t("Only the Library on this Mac changes. Agent files stay as they are.")}
          confirm={review.previous ? t("Update Library copy") : t("Save to Library")}
          onConfirm={review.previous && Object.keys(review.diff).length === 0 ? null : () => {
            setReview(null);
            void run(async () => savedSources(await saveSource(review), new Set([itemKey(review.document.item)])));
          }}
          onClose={() => setReview(null)}>
          {review.document.upstream && (
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-[18px] text-soft">
              <Icon name="globe" className="size-3.5 shrink-0" />
              <span className="[overflow-wrap:anywhere] text-ink">{review.document.upstream.repo}</span>
              <span aria-hidden>·</span>
              <span className="[overflow-wrap:anywhere] font-mono text-[11px]">{review.document.upstream.commit}</span>
            </p>
          )}
          {Object.keys(review.diff).length === 0 && (
            <p className="mt-2 flex items-center gap-2 text-[13px] leading-5 text-soft">
              <Icon name="checkCircle" className="size-4 text-loaded" />
              {review.previous ? t("The Library copy already matches.") : t("It has no files.")}
            </p>
          )}
          {Object.keys(review.diff).length > 0 && (
            <p className="mt-2 text-[13px] leading-[18px] text-soft">
              {review.previous
                ? t("{files} to change in the Library.", { files: plural(Object.keys(review.diff).length, "file") })
                : t("{files} to save on this Mac.", { files: plural(Object.keys(review.diff).length, "file") })}
            </p>
          )}
          <div className="mt-3">
            {Object.entries(review.diff).map(([file, change]) => <SourceDiff key={file} name={file} change={change} />)}
          </div>
        </Dialog>
      )}
      {plan && (
        <Dialog wide frame={frame}
          title={plan.write === "update"
            ? t("Update {name} in {agent}", { name: itemName(plan.delivery.document.item), agent: AGENT[plan.delivery.agent] })
            : t("Install {name} in {agent}", { name: itemName(plan.delivery.document.item), agent: AGENT[plan.delivery.agent] })}
          note={t("Undo restores the previous files. The agent stays assigned.")} confirm={plan.write === "update" ? t("Update") : t("Install")}
          onConfirm={data.changes.busy ? null : () => { setPlan(null); void apply(plan); }} onClose={() => setPlan(null)}>
          <p className="mb-3 text-[13px] leading-5 text-soft">{plan.write === "update"
            ? rich("The Library on this Mac will replace the following files on {machine}.", { machine: <b>{machineName(here)}</b> })
            : rich("The Library on this Mac will create the following files on {machine}.", { machine: <b>{machineName(here)}</b> })}</p>
          <PreviewBox look={{ preview: plan.preview }} home={data.home} />
        </Dialog>
      )}
    </div>
  );
}

/** The agents that get a source, each with the mark of its copy. */
function Holders({ view, entry, host, copies }: { view: Overview; entry: Edition; host: string; copies: (Presence | undefined)[] }) {
  if (view.assigned.length === 0) return null;
  const words = view.assigned.map(agent => {
    const i = agents.indexOf(agent);
    const pref = preference(host, { item: entry.item, agent });
    const state = drift(entry.digest, pref?.mode === "assigned" ? baselineFor(pref, copies[i]) : null, copies[i]);
    return { agent, status: standing(pref, copies[i], state) };
  });
  return (
    <span className="flex shrink-0 items-center gap-1.5" title={words.map(w => t("{agent}: {status}", { agent: AGENT[w.agent], status: w.status.label })).join("\n")}>
      {words.map(({ agent, status }) => (
        <span key={agent} className="relative inline-flex">
          <Logo id={agent} className="size-4 text-[15px]" />
          <span className="absolute -right-1 -bottom-1 grid size-2.5 place-items-center rounded-full bg-raised">
            <Mark state={status.mark} className="size-2" />
          </span>
        </span>
      ))}
      <span className="sr-only">{list(words.map(w => t("{agent} {status}", { agent: AGENT[w.agent], status: w.status.label.toLowerCase() })))}</span>
    </span>
  );
}

function SourceDetail(props: {
  entry: Edition;
  update: SourceState | undefined;
  host: string;
  here: string;
  reading: boolean;
  copies: (Presence | undefined)[];
  busy: boolean;
  draft: boolean;
  remove(): void;
  view(): void;
  review(): void;
  edit(): void;
  preview(place: Placement, baseline: string | null, saved: string | null, write: "install" | "update"): void;
  change(place: Placement, value: Preference | null): void;
  exclude(place: Placement): void;
}) {
  const { entry, update, host, here, busy, copies } = props;
  // Agents that are not on this machine stay out of the way unless something is saved for them.
  const [showAbsent, setShowAbsent] = useState(false);
  const present = copies.filter(copy => !undetected(copy));
  const allManaged = copies.length === agents.length && present.length > 0 && present.every(installerManaged);
  const absent = agents.filter((agent, i) => undetected(copies[i]) && !preference(host, { item: entry.item, agent }));
  const hide = !showAbsent && absent.length < agents.length;
  const canCheck = here === host;
  const checking = canCheck && props.reading && !copies.length;
  const instructions = entry.item.kind === "instructions";
  return (
    <div className="border-t border-rule px-4 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
        <p className="min-w-0 flex-1 basis-60 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">
          {entry.upstream ? (
            rich("Saved from {source}. Editing stops GitHub updates.", {
              source: <b className="font-medium text-ink">{entry.upstream.repo}{entry.upstream.path && "/" + entry.upstream.path}</b>,
            })
          ) : instructions ? (
            t("These rules apply across projects. Editing here changes the Library copy only.")
          ) : (
            t("This skill is saved here. Each agent keeps its own copy until you update it.")
          )}
          {update?.error && <span className="mt-1 block text-limited">{t("GitHub could not be checked. {error}", { error: backendText(update.error) })}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {entry.upstream && (
            <Button size="sm" main={update?.changed} icon={update?.changed ? "download" : "reload"} disabled={busy || props.draft} onClick={props.review}>
              {update?.changed ? t("Review update…") : t("Check GitHub…")}
            </Button>
          )}
          <Button size="sm" icon="eye" disabled={busy} onClick={props.view}>{instructions ? t("View rules") : t("View files")}</Button>
          <Button size="sm" icon="edit" disabled={busy || props.draft} onClick={props.edit}>{t("Edit")}</Button>
          <Button size="sm" variant="ghost" icon="trash" disabled={busy || props.draft} onClick={props.remove}>{t("Remove…")}</Button>
        </div>
      </div>
      <div className="overflow-hidden rounded-[10px] border border-rule">
        <div className="flex min-h-16 items-center gap-2.5 bg-field/70 px-3 py-2">
          <Icon name={allManaged ? "shield" : "agents"} className="size-4 text-soft" />
          <div className="min-w-0 flex-1 text-[12px] leading-[17px] text-soft">
            <h3 className="text-[13px] font-semibold text-ink [overflow-wrap:anywhere]">{t("Agent copies on {machine}", { machine: machineName(host) })}</h3>
            <p>{allManaged
              ? t("The Library can’t overwrite these files. Use the installer to update them.")
              : canCheck
              ? t("Assign to track differences. Preview and confirm to change files.")
              : t("You can assign agents here. Select this machine in the sidebar to check its files and preview changes.")}</p>
          </div>
        </div>
        <ul aria-label={t("Agent copies on {machine}", { machine: machineName(host) })} aria-busy={props.reading} className="divide-y divide-rule">
          {agents.map((agent, i) => {
            if (hide && absent.includes(agent)) return null;
            const place = { item: entry.item, agent };
            const pref = preference(host, place);
            const copy = copies[i];
            const baseline = pref?.mode === "assigned" ? baselineFor(pref, copy) : null;
            const state = drift(entry.digest, baseline, copy);
            const status = standing(pref, copy, state);
            const blocked = copy?.state === "blocked";
            const path = destinationPath(place);
            const excluded = pref?.mode === "excluded";
            return (
              <li key={agent}
                className="flex min-h-[60px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                <div className="flex min-w-0 flex-1 basis-52 items-center gap-2.5">
                  <Logo id={agent} className="size-[18px] shrink-0 text-[16px]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-[13px] leading-5 font-medium">{AGENT[agent]}</span>
                      <Badge tone={status.tone}>
                        {blocked && !excluded ? <Icon name="shield" className="size-3" /> : <Mark state={status.mark} className="size-2.5" />}
                        {checking && !excluded ? t("Checking…") : status.label}
                      </Badge>
                    </div>
                    <p className={`mt-0.5 text-[12px] leading-4 text-soft ${status.detail ? "[overflow-wrap:anywhere]" : "truncate"}`}
                      title={path}>{status.detail ?? path}</p>
                  </div>
                </div>
                <div role="group" aria-label={AGENT[agent]}
                  className="ml-auto flex flex-wrap items-center justify-end gap-1.5 @max-[635px]:gap-0.5 @max-[635px]:[&_button]:px-1.5">
                  {pref?.mode === "assigned" && status.write && canCheck && (
                    <Button variant="tinted" icon="eye" size="sm" disabled={busy || props.reading}
                      className="@max-[635px]:[&_svg]:hidden" title={status.write === "install" ? t("Preview install") : t("Preview update")}
                      onClick={() => status.write && props.preview(place, baseline, pref.baseline, status.write)}>
                      <span className="@max-[635px]:sr-only">{status.write === "install" ? t("Preview install…") : t("Preview update…")}</span>
                      <span aria-hidden className="@min-[635px]:hidden">{t("Preview…")}</span>
                    </Button>
                  )}
                  {pref ? (
                    <Button size="sm" disabled={busy} onClick={() => props.change(place, null)}
                      title={excluded ? t("Remove the saved reason. This agent stays unassigned.") : t("Stop tracking this copy. Its files stay in place.")}>
                      {excluded ? t("Clear exclusion") : t("Unassign")}
                    </Button>
                  ) : !blocked && (
                    <Button size="sm" disabled={busy || (canCheck && !copy)} title={t("Track this copy without changing any files.")}
                      onClick={() => props.change(place, { mode: "assigned", baseline: state === "Current" ? entry.digest : null })}>
                      {t("Assign")}
                    </Button>
                  )}
                  {!excluded && (
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => props.exclude(place)}
                      title={t("Keep this agent separate and record a reason.")}>{t("Exclude…")}</Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {absent.length > 0 && absent.length < agents.length && (
          <button type="button" aria-expanded={showAbsent} onClick={() => setShowAbsent(!showAbsent)}
            className="w-full border-t border-rule px-3 py-2 text-left text-[12px] leading-4 text-soft hover:bg-hover hover:text-ink">
            {showAbsent
              ? t("Hide {agents} not on this machine", { agents: plural(absent.length, "agent") })
              : t("Show {agents} not on this machine", { agents: plural(absent.length, "agent") })}
          </button>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-[17px] text-soft">
        {rich("{unassign} stops tracking. {exclude} also saves a reason. Both leave files in place.", {
          unassign: <b className="font-medium text-ink">{t("Unassign")}</b>,
          exclude: <b className="font-medium text-ink">{t("Exclude")}</b>,
        })}
      </p>
    </div>
  );
}

/** The skills and instructions on this Mac that can become master copies. */
function PersonalList(props: {
  files: FileInfo[];
  entries: Edition[];
  busy: boolean;
  close(): void;
  pick(file: FileInfo["file"], digest: string): void;
}) {
  const [text, setText] = useState("");
  const kept = useMemo(() => new Set(props.entries.map(e => itemKey(e.item))), [props.entries]);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = props.files.filter(f => words.every(w => f.file.name.toLowerCase().includes(w)));
  const keyOf = (file: FileInfo["file"]) => file.kind === "skill" ? `skill:${file.name}` : "instructions";
  return (
    <section aria-label={t("Import from this Mac")} className="card mb-5 overflow-hidden">
      <header className="flex items-start gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Import from this Mac")}</h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
            {t("Choose a file to review before saving it in the Library. Files managed by installers or plugins stay with their source.")}
          </p>
        </div>
        <Tool icon="close" label={t("Close the import list")} onClick={props.close} className="-mt-0.5 -mr-1.5" />
      </header>
      {props.files.length > 8 && (
        <div className="px-4 pb-2.5">
          <label className="flex h-8 items-center gap-2 rounded-control bg-field px-2.5 text-soft focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent">
            <Icon name="search" className="size-3.5 shrink-0" />
            <input type="search" aria-label={t("Filter by name")} placeholder={t("Filter {count} files by name", { count: number(props.files.length) })} value={text} autoFocus
              onChange={e => setText(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-hidden placeholder:text-soft" />
          </label>
        </div>
      )}
      {props.files.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-soft">{t("No skill or instruction file of yours can be imported.")}</p>
      ) : shown.length === 0 ? (
        <p className="px-4 py-3 text-[13px] text-soft">{t("No file matches.")}</p>
      ) : (
        <ul className="max-h-72 divide-y divide-rule overflow-y-auto border-t border-rule">
          {shown.map(({ file, digest }) => (
            <li key={`${file.kind}:${file.name}`} className="[contain-intrinsic-size:auto_44px] [content-visibility:auto]">
              <button
                type="button"
                disabled={props.busy}
                onClick={() => digest && props.pick(file, digest)}
                className="flex min-h-11 w-full items-center gap-3 px-4 py-1.5 text-left transition-colors duration-100 enabled:hover:bg-hover disabled:opacity-50"
              >
                <Icon name={file.kind === "skill" ? "sparkles" : "instructions"} className="size-4 text-soft" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-[13px] font-medium">{file.name}</span>
                {kept.has(keyOf(file)) && <Badge tone="accent">{t("In the Library")}</Badge>}
                <Badge tone="neutral">{file.kind === "skill" ? t("Skill") : t("Instructions")}</Badge>
                <Icon name="next" className="size-3.5 shrink-0 text-soft" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
