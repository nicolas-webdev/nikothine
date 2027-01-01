import { useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Select } from "../change";
import { Dialog, Part } from "../dialog";
import { address } from "../machines";
import { type ProfileDraft, loadedSkills, nameTaken, startProfile } from "../profile-draft";
import {
  type Availability, type Selection, editorSkills, filterEditorSkills, profileChanges, profileConflict,
} from "../profile-edit";
import { link, replace } from "../route";
import { sourcesOf } from "../summary";
import { SkillTile } from "../tile";
import type { Profile } from "../types";
import { Button, Segmented, Title } from "../ui";
import { AGENT, list, number, order, plural } from "../words";
import { HELP, LABEL, ProfileFilter } from "./profile-preview";

type Decision = "reset" | "discard" | "review" | "copy";

export function Editor(props: Data & { draft: ProfileDraft; profiles: Profile[]; saved(): Promise<void> }) {
  const { api, destination } = useMachine();
  const { scan, draft, profiles } = props;
  // A refresh can change the scan or other profiles while you're naming this one.
  const [profile] = useState(() => startProfile(draft, profiles, scan));
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!profile.id && profile.name) nameField.current?.select();
  }, [profile]);
  const initialView = draft.kind === "current" && profile.skills.length ? "chosen" : "all";
  const [show, setShow] = useState<Selection>(initialView);
  const [availability, setAvailability] = useState<Availability>("any");
  const [decision, setDecision] = useState<Decision | null>(null);
  const [conflicting, setConflicting] = useState<Profile[] | null>(null);
  const frame = useRef<HTMLDialogElement>(null);
  const [previous, setPrevious] = useState<Set<string> | null>(null);
  const [name, setName] = useState(profile.name);
  const [about, setAbout] = useState(profile.about);
  const [chosen, setChosen] = useState(() => new Set(profile.skills));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sources = useMemo(() => {
    const copies = new Map(scan.copies.map((c) => [c.id, c]));
    return new Map(scan.skills.map((s) => [s.name, sourcesOf(s, copies)]));
  }, [scan]);
  const loaded = useMemo(() => loadedSkills(scan), [scan]);
  const names = useMemo(() => editorSkills(profile.skills, sources, chosen), [profile, sources, chosen]);
  const groups = useMemo(() => {
    const saved = profiles.filter((p) => p.id !== profile.id).map((p) => ({
      key: `profile:${p.id}`,
      title: p.name,
      skills: p.skills,
    }));
    const agents = scan.agents.map((a) => ({
      key: `agent:${a.id}`,
      title: `Loaded in ${a.name}`,
      skills: [...loadedSkills(scan, a.id)],
    }));
    const from = [...new Set([...sources.values()].flat())].sort((a, b) => order(a, b));
    const places = from.map((source) => ({
      key: `from:${source}`,
      title: source,
      skills: [...sources].filter(([, all]) => all.includes(source)).map(([skill]) => skill),
    }));
    return { "By profile": saved, "By agent": agents, "By source": places };
  }, [scan, sources, profiles, profile.id]);

  const filtered = !!text.trim() || show !== "all" || availability !== "any";
  const shown = filterEditorSkills(names, sources, loaded, chosen, show, availability, text);
  const clearFilters = () => {
    setShow("all");
    setAvailability("any");
    setText("");
  };
  const choose = (skills: string[], on: boolean, bulk = true) => {
    const next = new Set(chosen);
    for (const skill of skills) on ? next.add(skill) : next.delete(skill);
    if (next.size === chosen.size) return;
    setPrevious(bulk ? chosen : null);
    setChosen(next);
    setError(null);
  };
  const reset = () => {
    clearFilters();
    setShow(initialView);
    setName(profile.name);
    setAbout(profile.about);
    setChosen(new Set(profile.skills));
    setPrevious(null);
    setError(null);
  };
  const all = shown.length > 0 && shown.every((n) => chosen.has(n));
  const delta = profileChanges(profile, name, about, chosen);
  const review = !!profile.id && !!(delta.added.length || delta.removed.length);
  const conflict = profileConflict(profile, conflicting ?? profiles);
  const nameError = !conflict && nameTaken(profiles, name, profile.id) ? "Name already in use."
    : [...name.trim()].length > 100 ? "Limit to 100 characters." : null;
  const aboutTooLong = [...about.trim()].length > 2000;
  const emptySnapshot = draft.kind === "current" && !chosen.size;
  const canSave = !busy && !!name.trim() && !nameError && !aboutTooLong && !emptySnapshot
    && (!profile.id || delta.dirty || !!conflict);
  const save = async (copyName?: string) => {
    if (!canSave) return;
    setDecision(null);
    setBusy(true);
    setError(null);
    try {
      const expected = profile.id && !copyName ? profile : undefined;
      // Older remote helpers don't yet check the starting version while writing.
      if (destination && expected) {
        const latest = await api.profiles();
        if (profileConflict(expected, latest)) {
          setConflicting(latest);
          setBusy(false);
          setDecision("copy");
          return;
        }
      }
      const { id } = await api.saveProfile(
        { id: expected?.id ?? "", name: copyName ?? name, about, skills: [...chosen] }, { expected },
      );
      await props.saved();
      replace(link(["profiles", id]));
    } catch (e) {
      const latest = profile.id && !copyName ? await api.profiles().catch(() => null) : null;
      if (latest && profileConflict(profile, latest)) {
        setConflicting(latest);
        setDecision("copy");
      } else setError(String(e));
      setBusy(false);
    }
  };
  const submit = () => {
    if (!canSave || decision) return;
    if (conflict) setDecision("copy");
    else if (review) setDecision("review");
    else void save();
  };
  const leave = () => replace(link("source" in draft && conflict !== "deleted" ? ["profiles", draft.source.id] : ["profiles"]));
  const machine = destination ? address(destination) : "this Mac";
  const agent = draft.kind === "current" && draft.agent ? AGENT[draft.agent] : null;
  const heading = {
    current: "Save current as Profile",
    duplicate: "Duplicate profile",
    edit: `Edit ${profile.name}`,
    new: "New profile",
  };
  const help = {
    current: agent ? `Start with the ${plural(profile.skills.length, "skill")} loaded by ${agent} on ${machine}. Saving leaves all switches unchanged.`
      : profile.skills.length
      ? `Includes ${plural(profile.skills.length, "skill")} loaded on ${machine}, counted once across agents. Saving leaves all switches unchanged.`
      : `No skills are loaded on ${machine}. Choose skills below or cancel and scan again.`,
    duplicate: "Save a separate copy with its own name, description and skills. The original stays unchanged.",
    edit: "Change the name, description or skills in this profile.",
    new: "Name the profile and choose the skills it turns on or off together.",
  };
  const close = () => setDecision(null);
  return (
    <div className="mx-auto flex h-full w-full max-w-[920px] flex-col [overflow-wrap:anywhere] [&>header]:shrink-0 [@media(max-height:680px)]:[&>header]:mb-3"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          submit();
        }
      }}>
      <Title about={help[draft.kind]}>{heading[draft.kind]}</Title>

      <section className="panel shrink-0 p-4 @min-[640px]:p-5 [@media(max-height:680px)]:p-3" aria-label="Profile details">
        <div className="grid gap-x-5 gap-y-4 @min-[460px]:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div>
            <label htmlFor="profile-name" className={LABEL}>
              Name
            </label>
            <input
              id="profile-name"
              autoFocus={!profile.id}
              value={name}
              disabled={busy}
              aria-describedby="profile-name-help"
              aria-invalid={!!nameError}
              ref={nameField}
              onChange={(e) => { setName(e.target.value); setError(null); }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
              }}
              className="field-control min-h-[46px] w-full"
            />
            <p id="profile-name-help" aria-live="polite" className={HELP}>
              {nameError ? <span className="text-blocked">{nameError}</span> : "Up to 100 characters."}
            </p>
          </div>
          <div>
            <label htmlFor="profile-about" className={LABEL}>
              Description
            </label>
            <textarea
              id="profile-about"
              rows={2}
              value={about}
              disabled={busy}
              aria-describedby="profile-about-help"
              aria-invalid={aboutTooLong}
              onChange={(e) => { setAbout(e.target.value); setError(null); }}
              className="field-control block min-h-[46px] w-full resize-none py-1.5! leading-4!"
            />
            <p id="profile-about-help" aria-live="polite" className={HELP}>
              {aboutTooLong ? <span className="text-blocked">Limit to 2,000 characters.</span> : "Optional · 2,000 characters max."}
            </p>
          </div>
        </div>
      </section>

      <div className="mt-5 mb-2 flex shrink-0 items-end justify-between gap-x-4 gap-y-2.5 [@media(max-height:680px)]:mt-3">
        <div className="min-w-0">
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">Skills</h2>
          <p role="status" className="mt-0.5 text-[12px] leading-4 text-soft tabular-nums">
            <span className={chosen.size > 0 ? "font-medium text-ink" : ""}>{plural(chosen.size, "skill")} chosen</span>
            {filtered && (
              <>
                {" "}· {number(shown.length)} shown
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-x-2">
          <label htmlFor="profile-group" className="text-[12px] leading-4 text-soft @max-[500px]:sr-only">
            Add group
          </label>
          <div className="min-w-0 max-w-full [&_select]:w-40 @min-[590px]:[&_select]:w-52 [&_select]:text-[13px]">
            <Select
              id="profile-group"
              value=""
              onChange={(key) => {
                const group = Object.values(groups).flat().find((g) => g.key === key);
                if (group) choose(group.skills, true);
              }}
            >
              <option value="">Choose a group…</option>
              {Object.entries(groups).filter(([, some]) => some.length).map(([label, some]) => (
                <optgroup key={label} label={label}>
                  {some.map((g) => (
                    <option key={g.key} value={g.key} disabled={busy || g.skills.every((skill) => chosen.has(skill))}>
                      {g.title} ({number(g.skills.length)})
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5 [&>div:first-child]:min-w-32">
        <ProfileFilter placeholder="Find skills" label="Filter by name or source" value={text} onChange={setText} />
        <div className="hidden @min-[680px]:block">
          <Segmented<Selection>
            label="Skill selection"
            className="tabular-nums [&>button:nth-child(2)]:min-w-[100px]"
            value={show}
            options={{ all: "All", chosen: `Chosen (${number(chosen.size)})`, unchosen: "Unchosen" }}
            onChange={setShow}
          />
        </div>
        <select aria-label="Skill selection" value={show} onChange={(e) => setShow(e.target.value as Selection)}
          className="field-control px-1.5 text-[12px] @min-[680px]:hidden">
          <option value="all">All</option>
          <option value="chosen">Chosen</option>
          <option value="unchosen">Unchosen</option>
        </select>
        <select aria-label="Skill availability" value={availability} onChange={(e) => setAvailability(e.target.value as Availability)}
          className="field-control px-1.5 text-[12px]">
          <option value="any">Any status</option>
          <option value="loaded">Loaded</option>
          <option value="off">Not loaded</option>
          <option value="missing">Missing</option>
        </select>
        <Button className="min-w-[136px] tabular-nums" disabled={busy || shown.length === 0} onClick={() => choose(shown, !all)}>
          {all ? "Clear" : "Choose"} {filtered ? "these" : "all"} {number(shown.length)}
        </Button>
      </div>

      <ul className="card min-h-20 flex-1 overflow-y-auto" aria-label="Skills">
        {shown.length === 0 ? (
          <li className="px-4 py-8 text-center text-soft">
            {names.length === 0 ? (
              "No skills were found on this machine."
            ) : (
              <>
                {show === "chosen" && !chosen.size ? "No skills chosen." : "No skills match these filters."}{" "}
                <button type="button" onClick={clearFilters} className="text-accent hover:underline">
                  Show all skills
                </button>
              </>
            )}
          </li>
        ) : (
          shown.map((skill) => {
            const from = sources.get(skill)?.join(", ");
            return (
              <li key={skill}>
                <label className="flex min-h-9 cursor-pointer items-center gap-3 px-4 py-1.5 transition-colors hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={chosen.has(skill)}
                    disabled={busy}
                    onChange={(e) => choose([skill], e.target.checked, false)}
                    className="size-4 shrink-0 accent-action"
                  />
                  <SkillTile name={skill} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{skill}</span>
                  <span
                    title={from || undefined}
                    className="max-w-[45%] shrink-0 truncate text-[12px] leading-4 text-soft"
                  >
                    {from || (sources.has(skill) ? "Unknown source" : "Not on this machine")}
                  </span>
                </label>
              </li>
            );
          })
        )}
      </ul>

      <div className="sticky bottom-0 z-10 mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-edge bg-ground pt-3 pb-1">
        <div className="min-w-0 flex-1 text-[12px] leading-4">
          {error ? (
            <p role="alert" className="text-blocked">
              It was not saved: {error}.
            </p>
          ) : conflict ? (
            <p role="alert" className="text-limited">This profile was {conflict} elsewhere. Save a separate copy to keep your work.</p>
          ) : previous ? (
            <span role="status" className="inline-flex flex-wrap items-center gap-2 text-soft">
              {chosen.size > previous.size ? "Added" : "Cleared"} {plural(Math.abs(chosen.size - previous.size), "skill")}.
              <button type="button" className="font-medium text-accent hover:underline" disabled={busy}
                onClick={() => { setChosen(previous); setPrevious(null); }}>Undo</button>
            </span>
          ) : !name.trim() ? (
            <p className="text-soft">Add a name to save this profile.</p>
          ) : emptySnapshot ? (
            <p className="text-soft">Choose at least one skill to save.</p>
          ) : review ? (
            <p role="status" className="text-soft">{number(delta.added.length)} added · {number(delta.removed.length)} removed</p>
          ) : profile.id && !delta.dirty ? (
            <p className="text-soft">No changes yet.</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" disabled={busy || !delta.dirty} onClick={() => setDecision("reset")}>Reset</Button>
          <Button onClick={() => delta.dirty ? setDecision("discard") : leave()} disabled={busy}>
            Cancel
          </Button>
          <Button className={profile.id ? "min-w-40" : "min-w-24"} main icon={conflict ? "copy" : review ? "eye" : "check"} disabled={!canSave} onClick={submit} title="Save (⌘S)">
            {busy ? "Saving…" : conflict ? "Save as new…" : review ? "Review changes…" : "Save"}
          </Button>
        </div>
      </div>
      {(decision === "discard" || decision === "reset") && (
        <Dialog
          frame={frame}
          local
          title={decision === "reset" ? "Reset this draft?" : "Discard unsaved changes?"}
          confirm={decision === "reset" ? "Reset draft" : "Discard"}
          destructive
          cancelLabel="Keep editing"
          onClose={close}
          onConfirm={() => {
            close();
            if (decision === "reset") reset();
            else leave();
          }}
        >
          <p className="text-soft">
            {decision === "reset" ? "Restore the name, description and skills you started with." : "Your edits to this profile will be lost."}
            {" "}Saved profiles and agent switches stay unchanged.
          </p>
        </Dialog>
      )}
      {(decision === "review" || decision === "copy") && (
        <Review
          original={profile} name={name.trim()} about={about.trim()} delta={delta} size={chosen.size}
          conflict={conflict} profiles={conflicting ?? profiles} scan={scan} save={save} close={close}
        />
      )}
    </div>
  );
}

function Review(props: {
  original: Profile; name: string; about: string; delta: ReturnType<typeof profileChanges>; size: number;
  conflict: ReturnType<typeof profileConflict>; profiles: Profile[]; scan: Data["scan"];
  save(copyName?: string): void; close(): void;
}) {
  const { original, name, about, delta, conflict, profiles } = props;
  const frame = useRef<HTMLDialogElement>(null);
  const [copyName, setCopyName] = useState(() => nameTaken(profiles, name, "")
    ? startProfile({ kind: "duplicate", source: { ...original, name } }, profiles, props.scan).name
    : name);
  const invalid = !copyName.trim() ? "Enter a name." : nameTaken(profiles, copyName, "") ? "Choose an unused name."
    : [...copyName.trim()].length > 100 ? "Limit to 100 characters." : null;
  return (
    <Dialog
      frame={frame}
      title={conflict ? `This profile was ${conflict} elsewhere` : `Review changes to ${original.name}`}
      note="Agent switches stay unchanged."
      cancelLabel="Keep editing"
      confirm={conflict ? "Save as new" : "Save"}
      onClose={props.close}
      onConfirm={conflict && invalid ? null : () => props.save(conflict ? copyName.trim() : undefined)}
    >
      {conflict ? (
        <>
          <p className="text-soft">Keep your draft as a new profile. This leaves other profiles unchanged.</p>
          <label className="mt-4 block">
            <span className={LABEL}>New profile name</span>
            <input autoFocus value={copyName} onChange={(e) => setCopyName(e.target.value)}
              aria-invalid={!!invalid} className="field-control min-h-[46px] w-full" />
          </label>
          {invalid && <p role="alert" className="mt-1 text-blocked">{invalid}</p>}
        </>
      ) : name !== original.name && <p>New name <b>{name}</b></p>}
      {about !== original.about && (
        <>
          <Part>Description</Part>
          <p className="whitespace-pre-line text-soft">{about || "Description removed"}</p>
        </>
      )}
      {delta.added.length > 0 && (
        <>
          <Part>Added to the profile ({number(delta.added.length)})</Part>
          <p className="text-soft">{list(delta.added)}</p>
        </>
      )}
      {delta.removed.length > 0 && (
        <>
          <Part>Removed from the profile ({number(delta.removed.length)})</Part>
          <p className="text-soft">{list(delta.removed)}</p>
        </>
      )}
      <p className="mt-4 font-medium">{props.size ? `${plural(props.size, "skill")} after saving` : "This profile will be empty."}</p>
    </Dialog>
  );
}
