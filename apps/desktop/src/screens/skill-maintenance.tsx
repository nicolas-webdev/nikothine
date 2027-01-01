import { useMemo, useState } from "react";
import { useMachine } from "../api";
import { recorded, unrecorded } from "../insights";
import { itemKey, itemName, updatesText } from "../library";
import { link } from "../route";
import { lowUsage, overlaps } from "../skill-maintenance";
import type { Scan, SourceState, Usage } from "../types";
import { Badge, Button, Heading, Title } from "../ui";
import { AGENT, list, number, plural } from "../words";

const skillLink = (name: string) => (
  <a key={name} href={link(["skills", name])} className="font-medium text-accent hover:underline [overflow-wrap:anywhere]">{name}</a>
);

export function SkillMaintenance({ scan, usage, back }: { scan: Scan; usage: Usage | null; back: string }) {
  const { api } = useMachine();
  const groups = useMemo(() => overlaps(scan), [scan]);
  const rows = useMemo(() => usage ? lowUsage(scan, usage) : [], [scan, usage]);
  const readable = !!usage && !usage.unread.length && usage.agents.some(a => a.label !== "unknown");
  const measured = readable && usage.agents.some(a => recorded(usage, a.agent));
  const unknown = measured ? unrecorded(scan, usage) : [];
  const [updates, setUpdates] = useState<SourceState[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(false);
  const check = async () => {
    setChecking(true);
    setError(false);
    setUpdates(null);
    try {
      const states = await api.library<SourceState[]>({ op: "updates" });
      setUpdates(states.filter(state => state.item.kind === "skill"));
    } catch { setError(true); }
    finally { setChecking(false); }
  };
  return (
    <div className="mx-auto h-full w-full max-w-[920px] overflow-y-auto pb-5 text-[13px]">
      <Title about="Review loaded skills on this machine. Open a skill to inspect its copies or turn it off with undo."
        aside={<Button onClick={() => { location.hash = back; }}>Back to skills</Button>}>Skill maintenance</Title>
      <section className="panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-semibold">GitHub sources in this Mac’s Library</h2>
          <Button size="sm" icon="reload" disabled={checking} onClick={() => void check()}>{checking ? "Checking…" : "Check for updates"}</Button>
        </div>
        {error && <p role="alert" className="text-blocked">Could not check GitHub. Try again or open the Library.</p>}
        {updates && <p role="status" className="mt-1 text-soft">{updatesText(updates)}</p>}
        {updates?.filter(s => s.changed || s.error).map(s => (
          <p key={itemKey(s.item)} className="mt-1 text-limited [overflow-wrap:anywhere]">
            <a href={link(["library"], { item: itemKey(s.item) })} className="font-medium text-accent hover:underline">{itemName(s.item)}</a>
            {" · "}{s.error ? `Check failed. ${s.error}` : "New version available"}
          </p>
        ))}
        <a className="mt-1 inline-block text-accent hover:underline" href={link(["library"])}>Review sources and assigned copies in Library</a>
      </section>
      <Heading aside={number(groups.length)}>Possible overlap</Heading>
      <p className="mb-2 text-soft">Compare skills with identical files or descriptions before choosing which to keep. Supporting files may differ.</p>
      {groups.length ? <ul className="card divide-y divide-rule">
        {groups.map(({ agent, names, reason }) => (
          <li key={JSON.stringify([agent, ...names])} className="flex flex-wrap items-center gap-2 px-4 py-2">
            <span>{AGENT[agent]}</span><Badge>{reason}</Badge>{names.map(skillLink)}
          </li>
        ))}
      </ul> : <p>No matching skills loaded together.</p>}
      <Heading aside={measured ? number(rows.length) : "Unknown"}>Unused and rarely used skills</Heading>
      <p className="mb-2 text-soft">Zero or one recorded call in available logs. Unknown usage is skipped. Automatic descriptions can add context every session, estimated at one token per four bytes.</p>
      {unknown.length > 0 && <p role="status" className="mb-2 text-limited">
        Usage is unknown for {list(unknown.map(a => AGENT[a]))}, with no recorded skill use. {unknown.length === 1 ? "Its" : "Their"} skills are not listed here.
      </p>}
      {!readable ? (
        <p role="status" className="text-limited">Usage logs are unavailable or incomplete. No unused skills can be confirmed.</p>
      ) : !measured ? (
        <p role="status" className="text-limited">Usage is unknown. No agent has recorded any skill use yet, so no skill can be called unused.</p>
      ) : rows.length ? <ul className="card divide-y divide-rule">
        {rows.map(row => (
          <li key={JSON.stringify([row.name, row.agent])} className="flex flex-wrap items-center gap-2 px-4 py-2">
            {skillLink(row.name)}<span className="mr-auto text-soft">{AGENT[row.agent]}</span>
            <Badge>{row.calls ? "1 call" : "No recorded calls"}{row.inferred ? " · inferred" : ""}</Badge>
            {row.tokens > 0 && <span className="text-soft">~{plural(row.tokens, "token")} per session</span>}
          </li>
        ))}
      </ul> : <p>No candidates in the available usage data.</p>}
    </div>
  );
}
