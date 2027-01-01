import { useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Dialog, Part } from "../dialog";
import { Change } from "../edits";
import { Logo } from "../parts";
import { profileActions, turnPreview, turnTargets, wouldEmpty } from "../profile-actions";
import type { AgentId, Profile, Scan, Turn } from "../types";
import { Button, Heading, Icon, Message } from "../ui";
import { AGENT, list, number, plural } from "../words";
import { Bullets, Failure, useLook } from "./profile-preview";
import { backendText, rich, t } from "../i18n";

export type Asked = { agents: AgentId[]; turn: Turn };

const TURN: Record<Turn, string> = { on: t("Turn on…"), off: t("Turn off…"), only: t("Use only these…") };

function SkillGroups({ groups }: { groups: [string, string[]][] }) {
  return (
    <dl className="grid max-h-60 grid-cols-[auto_1fr] gap-x-4 gap-y-2 overflow-y-auto text-[12px] leading-[18px]">
      {groups.map(([label, skills]) => skills.length > 0 && (
        <div key={label} className="contents">
          <dt className="font-medium">{label} ({number(skills.length)})</dt>
          <dd className="cursor-text text-soft select-text [overflow-wrap:anywhere]">{list(skills)}</dd>
        </div>
      ))}
    </dl>
  );
}

function toggle(ids: AgentId[], id: AgentId) {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
}

export function ProfileAgents(props: { scan: Scan; profile: Profile; busy: boolean; ask(value: Asked): void }) {
  const { scan, profile } = props;
  const [selection, setSelection] = useState<AgentId[] | null>(null);
  const [expanded, setExpanded] = useState<AgentId[]>([]);
  const agents = useMemo(() => {
    const names = new Set(profile.skills);
    return scan.agents.map(({ id }) => profileActions(scan.skills, names, id));
  }, [scan, profile]);
  const active = agents.filter(({ can }) => can.on || can.off || can.only);
  const selected = selection ? active.filter(({ id }) => selection.includes(id)) : active;
  const buttons = (rows: typeof agents, main: boolean) => (
    <span
      role="group"
      aria-label={main ? selection ? t("Selected agents") : t("All agents") : AGENT[rows[0]!.id]}
      className={`flex flex-wrap items-center ${main ? "gap-1.5" : "gap-0.5"}`}
    >
      {(Object.keys(TURN) as Turn[]).map((turn) => {
        const targets = rows.filter(({ can }) => can[turn]).map(({ id }) => id);
        return (
          <Button
            key={turn}
            main={main && turn === "on"}
            variant={main ? undefined : "ghost"}
            size={main ? "md" : "sm"}
            className={main ? undefined : "text-ink/80"}
            disabled={props.busy || !targets.length}
            title={targets.length ? t("Preview in {agents}", { agents: list(targets.map((id) => AGENT[id])) }) : t("Nothing to change")}
            onClick={() => props.ask({ agents: targets, turn })}
          >
            {TURN[turn]}
          </Button>
        );
      })}
    </span>
  );
  return (
    <>
      <Heading aside={(active.length > 1 || selection) && (
        <Button size="sm" variant="ghost" icon={selection ? "close" : "users"} onClick={() => setSelection(selection ? null : [])}>
          {selection ? t("Cancel selection") : t("Choose agents")}
        </Button>
      )}>{t("In each agent")}</Heading>
      <ul className="card overflow-hidden">
        <li className="flex min-h-[56px] flex-wrap items-center gap-x-3 gap-y-2 bg-side/70 px-4 py-2.5">
          <span className="min-w-[120px] flex-1">
            <span role="status" className="block text-[13px] leading-5 font-semibold">
              {selection ? t("{agents} selected", { agents: plural(selected.length, "agent") }) : t("All agents")}
            </span>
            {active.length < agents.length && (
              <span className="block text-[12px] leading-4 text-soft tabular-nums">
                {t("{count} of {total} can switch skills for this profile", { count: number(active.length), total: number(agents.length) })}
              </span>
            )}
          </span>
          {active.length > 0 && buttons(selected, true)}
        </li>
        {agents.map((row) => {
          const { id, here, loaded, why } = row;
          const open = expanded.includes(id);
          const eligible = active.includes(row);
          return (
            <li key={id}>
              <div className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
                {selection && (
                  <input
                    type="checkbox"
                    aria-label={t("Include {agent}", { agent: AGENT[id] })}
                    checked={eligible && selection.includes(id)}
                    disabled={!eligible}
                    onChange={() => setSelection(toggle(selection, id))}
                    className="size-4 shrink-0 cursor-pointer accent-action disabled:cursor-default disabled:opacity-40"
                  />
                )}
                <button
                  type="button"
                  aria-expanded={open}
                  title={t("Inspect profile skills in {agent}", { agent: AGENT[id] })}
                  onClick={() => setExpanded(toggle(expanded, id))}
                  className="flex min-w-[152px] flex-1 items-center gap-2 rounded-control text-left hover:text-accent"
                >
                  <Icon name={open ? "down" : "next"} className="size-3 shrink-0 text-soft" />
                  <Logo id={id} className="size-[18px] shrink-0 text-[16px]" />
                  <span className="min-w-0">
                    <span className="block text-[13px] leading-5 font-medium">{AGENT[id]}</span>
                    <span className="block text-[12px] leading-4 text-soft tabular-nums">
                      {here === 0 ? t("None of these skills available") : t("{count} of {total} loaded", { count: number(loaded), total: number(here) })}
                      {here > 0 && row.absent.length > 0 && ` · ${t("{count} absent", { count: number(row.absent.length) })}`}
                    </span>
                  </span>
                </button>
                {why ? (
                  <span className="max-w-[42ch] text-[12px] leading-4 text-soft">{backendText(why)}</span>
                ) : !selection && eligible && buttons([row], false)}
              </div>
              {open && (
                <div className="mx-4 mb-3 rounded-control bg-field px-3.5 py-3">
                  <SkillGroups groups={[[t("Loaded"), row.present], [t("Not loaded"), row.inactive], [t("Absent"), row.absent]]} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function TurnDialog(props: Data & Asked & { profile: Profile; close(): void }) {
  const { api } = useMachine();
  const { scan, profile, agents, turn, home, changes } = props;
  const frame = useRef<HTMLDialogElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Native previews read the last scan. Invalidate the stamp as soon as that scan or the profile changes.
  const targets = useMemo(() => turnTargets(scan, profile.skills, agents, turn), [scan, profile, agents, turn]);
  const look = useLook(() => targets.length ? api.previewTurn(profile, targets, turn) : Promise.resolve(null), targets);
  const found = !refreshing && look && "found" in look ? look.found : null;
  const what = { on: t("Turn on"), off: t("Turn off"), only: t("Use only") }[turn];
  const edits = found?.plan.edits ?? [];
  const preview = found && turnPreview(found, turn);
  const affected = preview?.agents.length ? preview.agents : agents;
  const unsafe = preview && turn === "only" ? wouldEmpty(scan.skills, profile.skills, preview) : [];
  const ready = found && edits.length > 0 && !changes.busy && !unsafe.length;
  const refresh = async () => {
    setRefreshing(true);
    try {
      await props.refresh();
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <Dialog
      frame={frame}
      wide
      onClose={props.close}
      title={{
        on: t("Turn on {name} in {agents}", { name: profile.name, agents: list(affected.map((a) => AGENT[a])) }),
        off: t("Turn off {name} in {agents}", { name: profile.name, agents: list(affected.map((a) => AGENT[a])) }),
        only: t("Use only {name} in {agents}", { name: profile.name, agents: list(affected.map((a) => AGENT[a])) }),
      }[turn]}
      note={edits.length > 0 ? t("You can undo this.") : undefined}
      confirm={what}
      onConfirm={
        ready
          ? () => {
              void changes.perform(() => api.turn(profile, targets, turn, found.plan.stamp));
              frame.current?.close();
            }
          : null
      }
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-[200px] flex-1 text-soft" aria-live="polite">
          {refreshing ? t("Reading this machine again…") : !targets.length ? (
            <span>{t("None of the chosen agents can make this change now.")}</span>
          ) : preview ? (
            <div className="flex items-start gap-2">
              {!edits.length && (
                <Icon
                  name={preview.limited ? "info" : "checkCircle"}
                  className={`mt-0.5 size-4 shrink-0 ${preview.limited ? "text-limited" : "text-loaded"}`}
                />
              )}
              <p>{preview.summary}</p>
            </div>
          ) : <Failure look={look} />}
        </div>
        <Button icon="reload" size="sm" disabled={refreshing || changes.busy || !look} onClick={refresh}>
          {look && "error" in look ? t("Try again") : t("Refresh preview")}
        </Button>
      </div>
      {found && preview && (
        <>
          {unsafe.length > 0 && (
            <p className="mt-3 text-blocked" role="alert">
              {t("{agents} would lose other skills without loading any from this profile. Cancel and choose different agents, or resolve the skipped changes and refresh the preview.", { agents: list(unsafe.map((id) => AGENT[id])) })}
            </p>
          )}
          {preview.outside.length > 0 && (
            <details className="mt-3 rounded-control bg-field px-3.5 py-2.5">
              <summary className="cursor-pointer font-medium">{t("Skills that will turn off outside this profile")}</summary>
              <p className="mt-1 text-soft [overflow-wrap:anywhere]">{list(preview.outside)}</p>
            </details>
          )}
          {preview.byAgent.size > 0 && (
            <div className="mt-3 card">
              {[...preview.byAgent].map(([id, { on, off }]) => (
                <details key={id} className="px-3.5 py-2.5">
                  <summary className="cursor-pointer font-medium">
                    {AGENT[id]}
                    <span className="ml-2 text-soft tabular-nums">{t("{on} on · {off} off", { on: number(on.length), off: number(off.length) })}</span>
                  </summary>
                  <div className="mt-2">
                    <SkillGroups groups={[[t("Turn on"), on], [t("Turn off"), off]]} />
                  </div>
                </details>
              ))}
            </div>
          )}
          {preview.limited && (
            <>
              <Part>{t("Stays as it is")}</Part>
              <Bullets>
                {found.skipped.map(({ why, skills }) => (
                  <li key={why} className="[overflow-wrap:anywhere]">
                    {skills.length > 8 ? (
                      <details>
                        <summary className="cursor-pointer">{rich("{why} · {count}", { why: <Message>{backendText(why)}</Message>, count: plural(skills.length, "skill") })}</summary>
                        <p className="mt-1 cursor-text select-text">{list(skills)}</p>
                      </details>
                    ) : <>{rich("{skills}: {why}.", { skills: list(skills), why: <Message>{backendText(why)}</Message> })}</>}
                  </li>
                ))}
                {found.plan.refused.map((line) => (
                  <li key={line}>
                    {rich("{why}.", { why: <Message>{backendText(line)}</Message> })}
                  </li>
                ))}
              </Bullets>
            </>
          )}
          {edits.length > 0 && <Part>{t("What changes")}</Part>}
          {edits.map((edit) => (
            <Change key={edit.path} edit={edit} home={home} />
          ))}
        </>
      )}
    </Dialog>
  );
}
