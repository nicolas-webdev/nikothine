import { type ReactNode, useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "../api";
import type { Data } from "../app";
import { Dialog } from "../dialog";
import { Change } from "../edits";
import { backendText, rich, t } from "../i18n";
import { Logos } from "../parts";
import type { Fix } from "../types";
import type { useMonitor } from "../use-monitor";
import { managed } from "../machines";
import { FINDINGS } from "../monitor";
import { link } from "../route";
import { IconTile } from "../tile";
import { Badge, Button, Heading, Icon, Mark, Message, Title } from "../ui";
import { DATES, plural, time } from "../words";

function CheckRow({ icon, label, children }: { icon: "laptop" | "server" | "warning"; label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-[13px] leading-5 @min-[600px]:grid-cols-[auto_8rem_1fr] @min-[600px]:px-5">
      <dt className="contents">
        <span className="row-span-2 self-start @min-[600px]:row-span-1 @min-[600px]:self-center"><IconTile icon={icon} size="sm" tone="quiet" /></span>
        <span className="font-medium">{label}</span>
      </dt>
      <dd className="text-pretty text-soft">{children}</dd>
    </div>
  );
}

function summary(count: number, attention: number, failing: number) {
  const parts = [plural(count, "machine")];
  if (attention) parts.push(attention === 1 ? t("{count} needs attention", { count: attention }) : t("{count} need attention", { count: attention }));
  if (failing) parts.push(t("{count} could not be checked", { count: failing }));
  if (!attention && !failing) parts.push(t("all fine"));
  return parts.join(" · ");
}

function elapsed(date: Date, now: number): string {
  const seconds = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (seconds < 45) return t("Just now");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes === 1 ? t("1 minute ago") : t("{count} minutes ago", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? t("1 hour ago") : t("{count} hours ago", { count: hours });
  const days = Math.round(hours / 24);
  return days === 1 ? t("1 day ago") : t("{count} days ago", { count: days });
}

export function Monitoring({ monitor, data }: { monitor: ReturnType<typeof useMonitor>; data: Data | null }) {
  const { destination } = useMachine();
  const { enabled, toggle, approval, approve, readings, checking, error, outcome } = monitor;
  const [preview, review] = useState<Fix | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const frame = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  const fixes = data?.fixes.filter(f => f.mode === "automatic" && !f.command && !f.error && f.edits.length);
  const approved = fixes?.find(f => !destination && f.id === approval?.id);
  const machines = managed().length;
  const all = [...readings.values()];
  const failing = all.filter(r => r.keys.includes("unknown")).length;
  const attention = all.filter(r => r.details.length > 0 && !r.keys.includes("unknown")).length;
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <Title about={t("Get alerts while nikothine is running. Repairs need your approval.")}>{t("Monitoring")}</Title>
      <section aria-label={t("Monitoring status")} className="card">
        <div className="flex flex-wrap items-center gap-3 p-4 @min-[600px]:px-5">
          <IconTile icon="activity" tone={enabled ? "green" : "quiet"} />
          <div className="min-w-[13rem] flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[16px] leading-6 font-semibold tracking-[-0.01em]">{t("Background checks")}</h2>
              <Badge tone={enabled ? "loaded" : "neutral"} className="w-12 justify-center">
                <Mark state={enabled ? "green" : "gray"} className="size-2.5" />
                {enabled ? t("On") : t("Off")}
              </Badge>
            </div>
            <p className="mt-0.5 text-[13px] leading-[18px] text-pretty text-soft">
              {t("Checks run immediately, then every five minutes and whenever your Library or machine list changes.")}
              {!desktop && t(" Requires the Mac app.")}
            </p>
          </div>
          <Button className="ml-auto w-40" main={!enabled} icon={enabled ? "pause" : "play"} disabled={!desktop} onClick={() => toggle(!enabled)}>
            {enabled ? t("Stop monitoring") : t("Start monitoring")}
          </Button>
        </div>
        <dl className="divide-y divide-rule">
          <CheckRow icon="laptop" label={t("This Mac")}>
            {t("Rechecks when skills, plugins, settings or instructions change.")}
          </CheckRow>
          <CheckRow icon="server" label={t("Other machines")}>
            {machines
              ? rich("Checks {machines} over SSH with your keys. No password is saved.", { machines: <a className="text-accent hover:underline" href={link(["machines"])}>{plural(machines, "managed machine")}</a> })
              : rich("{link} to include it in SSH checks. Only managed machines are checked.", { link: <a className="text-accent hover:underline" href={link(["machines"])}>{t("Add a machine")}</a> })}
          </CheckRow>
          <CheckRow icon="warning" label={t("Notifications")}>
            {t("macOS alerts you to new issues, unreachable machines and mismatched Library copies. Checks include ignored issues.")}
          </CheckRow>
        </dl>
      </section>
      {error && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-[10px] border border-blocked/30 bg-raised px-3.5 py-2.5 text-[12px] leading-5 text-blocked">
          <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{error}</span>
        </p>
      )}
      {outcome && (
        <p role="status" className="mt-3 flex items-start gap-2 panel px-3.5 py-2.5 text-[12px] leading-5">
          <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{outcome}</span>
        </p>
      )}
      {enabled && (
        <>
          <Heading aside={
            <Button main icon="reload" className="w-32" disabled={checking} onClick={() => window.dispatchEvent(new Event("check-remotes"))}>
              {checking ? t("Checking…") : t("Check now")}
            </Button>
          }>
            {t("Last check")}{" "}
            <span role="status" className="ml-2 text-[13px] font-normal tracking-normal text-soft tabular-nums">
              {readings.size > 0 && summary(all.length, attention, failing)}
            </span>
          </Heading>
          <div className="card">
            {!readings.size && (
              <p className="flex items-center gap-2 px-4 py-3 text-[13px] text-soft">
                {checking && <Icon name="reload" className="size-3.5 spin-slow" />}
                {checking ? t("Checking now…") : t("Waiting for the first check.")}
              </p>
            )}
            {[...readings].map(([host, reading]) => {
              const clean = reading.details.length === 0;
              const unknown = reading.keys.includes("unknown");
              return (
                <div key={host} className="flex items-start gap-3 px-4 py-3">
                  <Mark state={clean ? "green" : unknown ? "gray" : "amber"} className="mt-1 size-3.5" />
                  <span className="sr-only">{clean ? t("Fine") : unknown ? t("Could not check") : t("Needs attention")}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <strong className="[overflow-wrap:anywhere] text-[13px] leading-5 font-semibold">{host === "This Mac" ? t("This Mac") : host}</strong>
                      <time dateTime={reading.at.toISOString()} title={reading.at.toLocaleString(DATES)} className="text-[12px] leading-4 text-soft tabular-nums">
                        {elapsed(reading.at, now)} · {time(reading.at)}
                      </time>
                    </div>
                    {clean ? (
                      <p className="mt-1 text-[13px] leading-[18px] text-soft">{t("No problems found. Assigned Library copies are up to date.")}</p>
                    ) : (
                      <ul className="mt-1 space-y-1">
                        {reading.details.map(text => (
                          <li key={text} className={`text-[12px] leading-4 [overflow-wrap:anywhere] ${unknown ? "text-soft" : "text-limited"}`}>{text}</li>
                        ))}
                      </ul>
                    )}
                    {!clean && !unknown && (
                      <p className="mt-1.5 flex flex-wrap gap-x-3 text-[12px] leading-4">
                        {host === "This Mac" && reading.details.includes(FINDINGS) && <a className="font-medium text-accent hover:underline" href={link(["repair"])}>{t("Open Problems")}</a>}
                        {reading.details.some(d => d.includes(" · ")) && <a className="font-medium text-accent hover:underline" href={link(["library"])}>{t("Open Library")}</a>}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <Heading>{t("Automatic repair")}</Heading>
          <p className="mb-3 max-w-[72ch] text-[13px] leading-[18px] text-soft">
            {t("Preview and approve one repair for the next check on this Mac. That check runs within five minutes, or sooner when any watched file changes. If the files this repair touches change first, the repair is not applied. Stopping monitoring cancels approval. You can undo a completed repair in Activity → History.")}
          </p>
          {approval ? (
            <div className="flex flex-wrap items-center gap-3 panel p-4">
              <IconTile icon="clock" tone="amber" />
              <div className="min-w-0 flex-1">
                <Badge tone="limited">
                  <Mark state="amber" className="size-2.5" />
                  {t("Approved once")}
                </Badge>
                <p className="mt-1 break-words text-[13px] leading-5 font-medium">
                  {approved ? backendText(approved.title) : approval.id}
                </p>
                <p className="text-[13px] leading-[18px] text-soft">{t("This Mac · next check")}</p>
              </div>
              <Button onClick={() => approve(null)}>{t("Revoke approval")}</Button>
            </div>
          ) : destination ? (
            <div className="card px-4 py-3 text-[13px] leading-5 text-soft">{t("Select This Mac to review eligible repairs.")}</div>
          ) : !fixes?.length ? (
            <div className="card px-4 py-3 text-[13px] leading-5 text-soft">{data ? t("None of the open problems has a repair that can run on its own. Problems lists the others.") : t("Waiting for the agents to be read.")}</div>
          ) : (
            <div className="card">
              {fixes.map(f => (
                <div key={f.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1 break-words text-[13px] leading-5">{backendText(f.title)}</span>
                  {f.agents.length > 0 && <Logos agents={f.agents} />}
                  <Button icon="eye" onClick={() => review(f)}>{t("Preview")}</Button>
                </div>
              ))}
            </div>
          )}
          {preview && data && (
            <Dialog wide frame={frame} title={backendText(preview.title)} confirm={t("Approve once")} note={t("This Mac · Next check")}
              onConfirm={() => { approve(preview); review(null); }} onClose={() => review(null)}>
              <p className="mb-2 text-[13px] leading-5"><Message>{backendText(preview.action)}</Message></p>
              <p className="mb-2 text-[13px] leading-[18px] text-soft">{t("It runs at the next check, within five minutes or as soon as any watched file changes. A change to the files below cancels it.")}</p>
              {preview.note && <p className="mb-3 text-[13px] leading-[18px] text-soft"><Message>{backendText(preview.note)}</Message></p>}
              {preview.edits.map(edit => <Change key={edit.path} edit={edit} home={data.home} />)}
            </Dialog>
          )}
        </>
      )}
    </div>
  );
}
