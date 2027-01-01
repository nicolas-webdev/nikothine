import { errorMessage } from "../engine-messages";
import { useEffect, useState } from "react";
import { activityKey, failureOf, recordOutcome } from "../activity";
import { desktop, useMachine } from "../api";
import type { Data } from "../app";
import { capture, elsewhere, insteadOfCurrent, libraryBehind, mirror, prepare, profileSkills, remoteTarget, setupsKey, switches, verifyMasters, type Review, type Setup as Saved } from "../environments";
import { assignments, savePreference } from "../library";
import { address, syncPeers } from "../machines";
import { PreviewBox } from "../preview";
import { link, useRoute } from "../route";
import { readServerSets, setStorageKey } from "../server-sets";
import { AgentTile } from "../tile";
import type { AgentId, Edition, Profile, Receipt } from "../types";
import { Button, Heading, Title } from "../ui";
import { DATES, AGENT, plural } from "../words";
import { storage } from "../storage";
import { backendText, t } from "../i18n";

function readSaved(): Saved[] {
  const value: Saved[] = JSON.parse(storage.getItem(setupsKey) ?? "[]");
  if (!Array.isArray(value) || value.some(v => !v?.name || !Array.isArray(v.skills) ||
      !Array.isArray(v.servers) || !Array.isArray(v.masters))) throw new Error(t("Could not read saved snapshots."));
  return value;
}

const toggle = <T,>(all: T[], value: T) => all.includes(value) ? all.filter(x => x !== value) : [...all, value];

/** "This Mac" also identifies the local host in saved data, so only its display is translated. */
const hostName = (host: string) => host === "This Mac" ? t("This Mac") : host;

export function Setup({ data }: { data: Data }) {
  const { api, session, destination } = useMachine();
  const { query } = useRoute();
  const here = destination ? address(destination) : "This Mac";
  const key = activityKey(data.home, destination);
  const [saved, setSaved] = useState(readSaved);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [masters, setMasters] = useState<Edition[]>([]);
  const [ready, setReady] = useState(false);
  const [source, pick] = useState("");
  const [set, pickSet] = useState("");
  const [library, includeLibrary] = useState(true);
  const [name, setName] = useState("");
  const wantsSave = query.has("save");
  const [saving, saveAs] = useState(wantsSave);
  const [deleting, confirmDelete] = useState(false);
  const [chosen, choose] = useState<AgentId[]>(() => data.scan.agents.map(a => a.id));
  const [left, leave] = useState<AgentId[]>([]);
  const [hosts, select] = useState([here]);
  const [reviews, show] = useState<Review[]>([]);
  const [working, work] = useState("");
  const [error, fail] = useState("");
  const [result, report] = useState<string[]>([]);
  const [retry, retryLoad] = useState(0);
  const sets = readServerSets(storage.getItem(setStorageKey(data.home, destination))) ?? [];
  const peers = desktop && !destination ? syncPeers(destination).filter(d => d !== null) : [];
  const snapshot = saved.find(s => "s" + s.at === source);
  const profile = profiles.find(p => "p" + p.id === source);
  const editable = !working && !data.changes.busy;
  const reference = data.scan.agents.find(a => "a" + a.id === source);
  const local = data.scan.agents.map(a => a.id);
  const remote = hosts.filter(h => h !== here);
  const chosenSet = set && set !== "-" ? sets.find(s => "set:" + s.name === set)?.choices ?? [] : [];
  const others = elsewhere(local, [...(snapshot?.skills ?? []), ...(snapshot?.servers ?? []), ...chosenSet],
    library ? remote : [], library ? snapshot?.masters ?? masters : [], remote.length > 0 && !!(reference || profile));
  // Agents that only another machine has are included until you leave them out.
  const agents = [...chosen, ...others.filter(id => !left.includes(id))];
  const current = reference ? mirror(data.scan, reference.id, agents) : capture(data.scan);
  const active = {
    source: snapshot?.source ?? here, name: snapshot?.name ?? profile?.name ?? "Current switches",
    at: snapshot?.at ?? Date.now(),
    skills: (snapshot?.skills ?? (profile ? profileSkills(profile, agents) : current.skills)).filter(s => agents.includes(s.agent)),
    servers: (set === "-" ? [] : set ? sets.find(s => "set:" + s.name === set)?.choices ?? []
      : snapshot?.servers ?? current.servers).filter(s => agents.includes(s.agent)),
    masters: library ? snapshot?.masters ?? masters.map(({item,digest}) => ({item,digest,upstream:null})) : [],
  };
  useEffect(() => {
    let live = true;
    setReady(false);
    Promise.all([api.profiles(), api.library<Edition[]>({ op: "list" })]).then(([p,m]) => {
      if (live) { setProfiles(p); setMasters(m); setReady(true); }
    }).catch(e => { if (live) fail(errorMessage(e)); });
    return () => { live = false; };
  }, [api, retry]);
  useEffect(() => { show([]); }, [data.scan]);
  useEffect(() => { if (wantsSave) saveAs(true); }, [wantsSave]);
  const idle = !source && (set === "" || set === "-") && hosts.length === 1 && hosts[0] === here;
  const tracked = idle && library && assignments(here, masters).some(a => agents.includes(a.place.agent));
  const asked = JSON.stringify([agents, masters.map(m => m.digest)]);
  const [behind, setBehind] = useState<{ asked: string; scan: unknown; any: boolean } | null>(null);
  useEffect(() => {
    if (!tracked) return;
    let live = true;
    // When the check fails, the review can say why.
    libraryBehind(here, api.checkLibrary, masters, agents).catch(() => true)
      .then(any => { if (live) setBehind({ asked, scan: data.scan, any }); });
    return () => { live = false; };
  }, [api, here, tracked, asked, data.scan]);
  const known = tracked && behind?.asked === asked && behind.scan === data.scan ? behind.any : null;
  const checkingLibrary = tracked && known === null;
  const nothing = idle && ready && !checkingLibrary && !known;
  const reset = () => { show([]); fail(""); report([]); confirmDelete(false); };
  const save = (remove: boolean) => {
    try {
      if (JSON.stringify(saved) !== JSON.stringify(readSaved())) throw new Error(t("Saved snapshots changed. Reopen Snapshots first."));
      const entry = { ...active, at: Date.now(), name: name.trim() };
      if (!remove && (!entry.name || saved.some(v => v.name.toLowerCase() === entry.name.toLowerCase())))
        throw new Error(t("Choose a unique snapshot name."));
      const next = remove ? saved.filter(s => s !== snapshot) : [entry, ...saved];
      storage.setItem(setupsKey, JSON.stringify(next));
      reset(); setSaved(next); pick(remove ? "" : "s" + entry.at); pickSet(""); setName(""); saveAs(false); includeLibrary(true);
      report([remove ? t("Removed the snapshot. Installed files are unchanged.") : t("Snapshot saved on this Mac. No files changed.")]);
    } catch (e) { fail(errorMessage(e)); }
  };
  const review = async () => {
    reset();
    const plans: Review[] = [];
    try {
      if (set && set !== "-" && !sets.some(s => "set:" + s.name === set)) throw new Error(t("Choose an available server set."));
      if (source && !snapshot && !reference && !profile) throw new Error(t("Select a source first."));
      for (const host of hosts) {
        work(t("Checking {machine}…", { machine: hostName(host) }));
        const d = peers.find(p => address(p) === host);
        if (!d && host !== here) throw new Error(t("The list of machines changed. Select a destination again."));
        const target = d ? await remoteTarget(session, d) : {
          host, scan: data.scan, check: api.checkLibrary, preview: api.previewEnvironment, apply: api.applyEnvironment,
        };
        plans.push(await prepare(api, target, active, agents));
      }
      await verifyMasters(api, plans);
      show(plans);
    } catch (e) { fail(errorMessage(e)); recordOutcome(key,"Review snapshot changes","failed",undefined,failureOf(e)); }
    finally { work(""); }
  };
  const pending = reviews.filter(r => r.preview);
  const apply = async () => {
    const results: string[] = [];
    work(t("Checking assignments…"));
    await data.changes.perform(async () => {
      let local: Receipt | null = null;
      for (const [index, row] of pending.entries()) {
        const { target, preview, setup } = row;
        work(t("Applying to {machine}…", { machine: hostName(target.host) }));
        try {
          await verifyMasters(api, [row]);
          const latest = switches(target.scan, target.host, active, agents);
          if (JSON.stringify(latest.skills) !== JSON.stringify(setup.skills) ||
            JSON.stringify(latest.servers) !== JSON.stringify(setup.servers)) {
            throw new Error("Your choices changed. Review again.");
          }
          const receipt = await target.apply(setup, preview!.stamp);
          if (target.host === here) local = receipt;
          results.push(t("{machine} · Verified. Undo is available in Activity → History on that machine.", { machine: hostName(target.host) }));
          recordOutcome(key, "Apply snapshot · " + target.host, "completed");
          for (const {place,digest} of row.assignments) savePreference(target.host,place,{mode:"assigned",baseline:digest});
        } catch (e) {
          fail(t("{machine} · {error} Check Activity → History before retrying.", { machine: hostName(target.host), error: backendText(errorMessage(e)) }));
          recordOutcome(key,"Apply snapshot · " + target.host,"failed",undefined,failureOf(e));
          for (const rest of pending.slice(index+1)) {
            results.push(t("{machine} · Skipped after an earlier failure.", { machine: hostName(rest.target.host) }));
            recordOutcome(key, "Apply snapshot · " + rest.target.host, "skipped");
          }
          break;
        }
      }
      return local;
    });
    show([]); work(""); report(results);
  };
  return <div className="mx-auto max-w-[920px] space-y-5 [overflow-wrap:anywhere]">
    <Title about={t("A snapshot remembers which skills and servers are on. It is not a backup of your files.")}
      aside={<Button icon="folder" onClick={() => location.hash = link(["project"])}>{t("Project setup")}</Button>}>{t("Snapshots")}</Title>
    <fieldset disabled={!editable || !ready || !!reviews.length} className="min-w-0 space-y-4">
      <div className="card space-y-4 p-4">
        <div className="grid gap-4 @min-[580px]:grid-cols-2">
          <label className="font-medium">{t("Skill switches")}
            <select className="field-control mt-1.5 w-full" value={source} onChange={e => {reset();pick(e.target.value);pickSet("");includeLibrary(true);}}>
              <option value="">{t("Current on {machine}", { machine: hostName(here) })}</option>
              <optgroup label={t("Match one agent")}>{data.scan.agents.map(a => <option key={a.id} value={"a"+a.id}>{t("Match {name}", { name: a.name })}</option>)}</optgroup>
              {!!saved.length && <optgroup label={t("Snapshots")}>{saved.map(s => <option key={s.at} value={"s"+s.at}>{s.name}</option>)}</optgroup>}
              {!!profiles.length && <optgroup label={t("Turn on a profile")}>{profiles.map(p => <option key={p.id} value={"p"+p.id}>{p.name}</option>)}</optgroup>}
            </select>
          </label>
          <label className="font-medium">{t("MCP server switches")}
            <select className="field-control mt-1.5 w-full" value={set} onChange={e => {reset();pickSet(e.target.value);}}>
              <option value="">{snapshot ? t("From snapshot") : reference ? t("Match {name}", { name: reference.name }) : t("Current on {machine}", { machine: hostName(here) })}</option>
              <option value="-">{t("Leave unchanged")}</option>
              {sets.map(s => <option key={s.name} value={"set:" + s.name}>{s.name}</option>)}
            </select>
          </label>
        </div>
        <p className="text-[13px] text-soft">
          {reference ? t("Copies the selected agent’s switches where the same skills and server targets exist.")
            : profile ? t("Turns on the profile’s installed skills and leaves unrelated skills alone.")
            : snapshot ? t("Restores saved switches on matching installations. A changed server is skipped.")
            : t("The switches in use now. Save them as a snapshot, or choose what to apply instead.")}
        </p>
        <div className="flex items-start gap-2"><input className="size-4 accent-action" type="checkbox" aria-label={t("Include assigned Library skills and instructions")} checked={library} onChange={e=>includeLibrary(e.target.checked)} />
          <span>{t("Include assigned Library skills and instructions")}
            <span className="block text-[13px] text-soft">{t("Only missing or unedited assignments can change.")} <a className="text-accent" href={link(["library"])}>{t("Manage assignments")}</a></span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-rule pt-3">
          <div className="min-w-44 flex-1 text-[13px] text-soft">
            {snapshot && <p>{hostName(snapshot.source)} · {new Date(snapshot.at).toLocaleString(DATES)}</p>}
            {plural(active.skills.length,"skill switch","skill switches")} · {plural(active.servers.length,"MCP switch","MCP switches")} · {plural(active.masters.length,"Library source")}
          </div>
          {snapshot && <Button size="sm" onClick={()=>deleting ? save(true) : confirmDelete(true)}>{deleting ? t("Confirm removal") : t("Remove…")}</Button>}
          <Button size="sm" icon="profiles" onClick={()=>saveAs(!saving)}>{saving ? t("Cancel") : t("Save snapshot…")}</Button>
        </div>
        {saving && <div>
          <div className="flex flex-wrap gap-2">
            <input className="field-control min-w-0 flex-1" aria-label={t("Snapshot name")} autoFocus placeholder={t("Snapshot name")} maxLength={100} value={name} onChange={e=>setName(e.target.value)} />
            <Button main disabled={!name.trim() || !agents.length || !!data.scan.problems.length} onClick={()=>save(false)}>{t("Save snapshot")}</Button>
          </div>
          <p className="mt-2 text-[13px] text-soft">{t("Saves selected agents’ switches and Library version references on this Mac. Original files, models and sign-ins stay with each agent.")}</p>
        </div>}
      </div>
      <Heading>{t("Apply to")}</Heading>
      <div className="card divide-y divide-rule">
        <div className="flex flex-wrap gap-4 p-4">{[here, ...peers.map(address)].map(h =>
          <label key={h} className="flex items-center gap-2"><input className="size-4 accent-action" type="checkbox" checked={hosts.includes(h)} onChange={()=>select(toggle(hosts,h))}/>{hostName(h)}</label>)}
          {!destination && <a href={link(["sync","machines"])} className="text-accent">{t("Copy files between machines…")}</a>}
        </div>
        <div className="grid gap-3 p-4 @min-[400px]:grid-cols-2 @min-[660px]:grid-cols-3">
          {data.scan.agents.map(({id}) => <label className="flex items-center gap-2" key={id}>
            <input className="size-4 accent-action" type="checkbox" checked={agents.includes(id)} onChange={()=>choose(toggle(agents,id))}/>
            <AgentTile id={id} size="sm"/>{AGENT[id]}
          </label>)}
          {others.map(id => <label className="flex items-center gap-2" key={id}>
            <input className="size-4 accent-action" type="checkbox" checked={agents.includes(id)} onChange={()=>leave(toggle(left,id))}/>
            <AgentTile id={id} size="sm"/>{AGENT[id]} <span className="text-[12px] text-soft">{t("not on {machine}", { machine: hostName(here) })}</span>
          </label>)}
        </div>
      </div>
    </fieldset>
    {reviews.map(({ target, preview, skipped }) => <section key={target.host} className="card space-y-3 p-4">
      <Heading>{hostName(target.host)}</Heading>
      {preview ? <PreviewBox home={target.host === here ? data.home : ""} look={{preview}} /> : <p>{t("No eligible changes.")}</p>}
      {!!skipped.length && <details open={!preview}><summary>{t("{count} skipped", { count: skipped.length })}</summary>{skipped.map((s,i)=><p key={i} className="text-soft">{s}</p>)}</details>}
    </section>)}
    {error && <p role="alert" className="text-blocked">{backendText(error)}</p>}
    {result.map(r=><p key={r} role="status">{r}</p>)}
    <div className="flex flex-wrap items-center gap-3">
      {nothing && !reviews.length && !working ? <p role="status" className="min-w-48 flex-1 text-[13px]">{insteadOfCurrent(hostName(here), {
        agents: data.scan.agents.length, snapshots: saved.length, profiles: profiles.length, sets: sets.length, peers: peers.length,
      })}</p> : <p className="min-w-48 flex-1 text-[13px] text-soft">{working || (reviews.length ? t("Stops at the first error. Earlier changes keep their own Undo.")
        : checkingLibrary ? t("Checking Library copies…") : t("Review checks selected machines. Nothing changes until you confirm."))}</p>}
      {!ready && error && <Button onClick={()=>{fail("");retryLoad(retry+1)}}>{t("Retry")}</Button>}
      {!!reviews.length && <Button disabled={!editable} onClick={reset}>{t("Back to choices")}</Button>}
      {!reviews.length ? !nothing && <Button main disabled={!ready || !editable || checkingLibrary || !hosts.length || !agents.length} onClick={review}>{t("Review changes")}</Button>
       : !!pending.length && <Button main disabled={!editable} onClick={apply}>{t("Apply to {machines}", { machines: plural(pending.length,"machine") })}</Button>}
    </div>
  </div>;
}
