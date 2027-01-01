import { type ReactNode, useState } from "react";
import { desktop, useMachine } from "../api";
import { AppUpdatesCard, UpdatePreview, UpdateStatus, useAppUpdates } from "../app-updates";
import type { SelectMachine } from "../machine";
import { address, destination, managed, MANAGED, recent, RECENT, separate, sshCommand } from "../machines";
import type { Deployment, Destination, Part, Updated } from "../types";
import { build, buildStatus, canUpdateLocal, versionLabel, helperLabel, localState, partOutdated } from "../updates";
import { IconTile } from "../tile";
import { Badge, Button, Icon, Path, Title, Tool } from "../ui";
import { time } from "../words";
import { storage } from "../storage";
import { backendText, rich, t } from "../i18n";

function SectionHeader({ title, about, actions }: { title: string; about?: string; actions?: ReactNode }) {
  return (
    <div className="mt-7 mb-2.5 flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0">
        <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{title}</h2>
        {about && <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{about}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

function CopyCommand({ command, label = t("Copy") }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={copied ? "check" : "copy"}
      title={t("Copy “{command}” to paste in Terminal", { command })}
      onClick={() => void navigator.clipboard.writeText(command).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }, () => {})}
    >
      {copied ? t("Copied") : label}
    </Button>
  );
}

const STEPS: [title: string, about: ReactNode][] = [
  [t("Check SSH in Terminal"), t("It must accept your SSH key. If the test command below says Permission denied, set up a key first. No password is asked for or stored.")],
  [t("Add it here"), t("Type the alias from your SSH config, or user@host. Adding it changes nothing on that machine.")],
  [t("Check, then install"), t("Check reads which nikothine build is there. Install, update, roll back and uninstall each show a preview first.")],
];

function FirstSteps() {
  return (
    <ol className="grid gap-3 @min-[640px]:grid-cols-3">
      {STEPS.map(([title, about], i) => (
        <li key={title} className="flex gap-3 panel p-4">
          <span className="grid size-6 shrink-0 place-items-center rounded-full bg-added text-[12px] font-semibold text-accent tabular-nums">{i + 1}</span>
          <div className="min-w-0">
            <p className="text-[14px] leading-5 font-semibold">{title}</p>
            <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{about}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Machines({ select, held = false, asking = false }: { select?: SelectMachine; held?: boolean; asking?: boolean }) {
  const { destination: active } = useMachine();
  const [list, setList] = useState(managed);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [formError, setFormError] = useState("");
  const [removed, setRemoved] = useState<{ item: Destination; at: number } | null>(null);
  const updates = useAppUpdates(list);
  const { local, localError, reports, checkedAt, checking, busy, error, result, plan, setPlan, refresh, checkOne, confirmPlan, reset } = updates;
  const [connecting, setConnecting] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ label: string; why: string } | null>(null);
  const locked = !!busy || !!plan || !!connecting;
  async function connect(target: Destination | null) {
    if (!select || connecting) return;
    const label = target ? address(target) : "This Mac";
    setConnecting(label);
    setRefused(null);
    try {
      await select(target);
      if (target) {
        const others = recent(storage.getItem(RECENT)).filter(item => address(item) !== label);
        storage.setItem(RECENT, JSON.stringify([target, ...others].slice(0, 8)));
      }
    } catch (e) {
      setRefused({ label, why: backendText(String(e)) });
      setConnecting(null);
    }
  }
  const history = separate(list, recent(storage.getItem(RECENT)));
  const typed = host.trim() ? destination(host, port) : null;
  const change = (next: Destination[]) => {
    setFormError("");
    reset();
    storage.setItem(MANAGED, JSON.stringify(next));
    window.dispatchEvent(new Event("managed-changed"));
    setList(next);
  };
  function add(item: Destination | null) {
    if (!item) {
      return setFormError(port && (!/^\d+$/.test(port) || +port < 1 || +port > 65535)
        ? t("The port is a number from 1 to 65535. Leave it empty for the usual port 22.")
        : t("Enter an alias from your SSH config, or user@host, without spaces or ssh:// in front."));
    }
    if (list.some(existing => address(existing) === address(item))) return setFormError(t("{machine} is already in the list.", { machine: address(item) }));
    setRemoved(null);
    change([...list, item]);
    setHost("");
    setPort("");
  }
  function stop(item: Destination) {
    const at = list.findIndex(other => address(other) === address(item));
    change(list.filter(other => address(other) !== address(item)));
    setRemoved({ item, at });
  }
  function restore() {
    if (!removed) return;
    const next = [...list];
    next.splice(Math.min(removed.at, next.length), 0, removed.item);
    change(next);
    setRemoved(null);
  }
  const localReport = canUpdateLocal(local) ? local : null;
  const outdated = [...reports.values()].filter(r => buildStatus(r).text === t("Update available")).length;
  return (
    <div className="mx-auto max-w-[920px]">
      <Title about={t("Macs and Linux machines that this Mac looks after over SSH.")}>
        {t("Manage machines")}
      </Title>
      {desktop && (
        <div className="mb-4">
          <AppUpdatesCard
            local={local}
            localError={localError}
            reports={reports}
            listCount={list.length}
            locked={locked}
            checking={!!checking}
            onUpdate={setPlan}
          />
        </div>
      )}
      {!desktop && (
        <div className="mb-4 flex items-start gap-2.5 panel px-4 py-3">
          <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
          <p className="min-w-0 text-[13px] leading-[18px] text-soft">
            {rich("{lead} SSH runs only from the app. Here you can still keep the list of machines.",
              { lead: <span className="font-medium text-ink">{t("Checking and installing needs the Mac app.")}</span> })}
          </p>
        </div>
      )}
      {list.length === 0 && (
        <section aria-label={t("How to add a machine")} className="mb-4">
          <h2 className="mb-3 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Add your first machine in three steps")}</h2>
          <FirstSteps />
        </section>
      )}
      <form
        className="card p-4 sm:p-5"
        onSubmit={event => { event.preventDefault(); if (!locked && host) add(destination(host, port)); }}
      >
        <div>
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Add a machine")}</h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
            {t("A machine you trust, reached with your SSH key. It does not need nikothine yet; you can install it from here.")}
          </p>
          <div className="mt-3.5 flex flex-wrap items-end gap-2.5">
            <label className="min-w-[180px] flex-1">
              <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("SSH alias or user@host")}</span>
              <input
                className="field-control w-full"
                value={host}
                onChange={e => { setHost(e.target.value); setFormError(""); }}
                placeholder={t("studio or me@studio.local")}
                aria-invalid={!!formError}
                aria-describedby="machine-form-help"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <label className="w-24">
              <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("Port")}</span>
              <input
                inputMode="numeric"
                className="field-control w-full"
                value={port}
                onChange={e => { setPort(e.target.value); setFormError(""); }}
                placeholder="22"
                aria-invalid={!!formError}
                autoComplete="off"
              />
            </label>
            {/* A real submit button, so that Return in either field adds the machine. */}
            <button type="submit" disabled={locked || !host.trim()}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-control border border-action bg-action px-3 py-1 font-medium text-white shadow-[inset_0_1px_0_#ffffff1c] transition-colors enabled:hover:bg-action-hover disabled:opacity-50">
              <Icon name="plus" className="size-3.5" />{t("Add")}
            </button>
          </div>
          <div id="machine-form-help" className="mt-2 min-h-5 text-[12px] leading-4">
            {formError ? (
              <p role="alert" className="flex items-start gap-1.5 text-blocked"><Icon name="warning" className="mt-px size-3.5 shrink-0" />{formError}</p>
            ) : typed ? (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-soft">
                <span>{t("Test it first in Terminal:")}</span>
                <code className="rounded-[5px] bg-field px-1.5 py-0.5 font-mono text-[12px] text-ink select-text">{sshCommand(typed)}</code>
                <CopyCommand command={sshCommand(typed)} />
              </p>
            ) : (
              <p className="text-soft">{t("The alias is the Host name in ~/.ssh/config. The port is 22 unless you changed it.")}</p>
            )}
          </div>
        </div>
      </form>

      {removed && (
        <div role="status" className="pop-enter mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 panel px-3.5 py-2 text-[12px] leading-4">
          <Icon name="checkCircle" className="size-4 shrink-0 text-loaded" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {rich("Stopped managing {machine}. Nothing changed on that machine.",
              { machine: <b className="font-semibold">{address(removed.item)}</b> })}
          </span>
          <Button size="sm" onClick={restore}>{t("Undo")}</Button>
          <Tool icon="close" label={t("Dismiss")} onClick={() => setRemoved(null)} />
        </div>
      )}

      <SectionHeader
        title={t("Managed machines")}
        about={!list.length ? undefined
          : outdated
            ? list.length === 1
              ? t("{count} machine · {outdated} can update. Check reads each one over SSH; nothing changes until you confirm a preview.", { count: list.length, outdated })
              : t("{count} machines · {outdated} can update. Check reads each one over SSH; nothing changes until you confirm a preview.", { count: list.length, outdated })
            : list.length === 1
              ? t("{count} machine. Check reads each one over SSH; nothing changes until you confirm a preview.", { count: list.length })
              : t("{count} machines. Check reads each one over SSH; nothing changes until you confirm a preview.", { count: list.length })}
        actions={
          desktop && list.length > 0 ? (
            <Button icon="reload" disabled={locked || !!checking} onClick={() => { setFormError(""); void refresh(); }}>
              {checking ? t("Checking…") : t("Check all")}
            </Button>
          ) : undefined
        }
      />

      <UpdateStatus busy={busy} checking={checking} error={error} result={result} />
      {refused && (
        <p role="alert" className="mb-3 flex items-start gap-2 rounded-[10px] border border-blocked/25 bg-removed px-3 py-2.5 text-[12px] leading-4 text-blocked">
          <Icon name="warning" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t("Could not connect to {machine}: {reason}", { machine: refused.label === "This Mac" ? t("This Mac") : refused.label, reason: refused.why })}</span>
        </p>
      )}
      {asking && desktop && list.length > 0 && (
        <p className="mb-3 rounded-[8px] bg-limited/10 px-3 py-2 text-[12px] text-limited">{t("Switching machines stops the agent working on your repair.")}</p>
      )}

      {plan && (
        <div className="mb-4">
          <UpdatePreview local={local} plan={plan} onCancel={() => setPlan(null)} onConfirm={() => void confirmPlan()} />
        </div>
      )}

      <ul className="card overflow-hidden" aria-label={t("Managed machines")}>
        <li className="px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
            <IconTile icon="laptop" tone="solid" />
            <div className="min-w-0 flex-1 basis-44">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="min-w-0 text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]">{t("This Mac")}</h3>
                {desktop && local && <Badge tone={localState(local).tone}>{localState(local).text}</Badge>}
              </div>
              {desktop && local ? (
                <>
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                    {t("Installed {version} · {build}", { version: versionLabel(local.version), build: build(local.installed) })}
                    {local.available && local.available !== local.installed &&
                      t(" · Available {version} · {build}", { version: versionLabel(local.available_version), build: build(local.available) })}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft"><Path>{local.path}</Path></p>
                  {local.cli && <LocalPart name="CLI" part={local.cli} version />}
                  {local.helpers.map(helper => (
                    <LocalPart key={helper.id} name={helperLabel(helper.id)} part={helper} />
                  ))}
                </>
              ) : (
                <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                  {desktop ? (localError ? backendText(localError) : t("Checking the installed build…")) : t("Builds for the other machines come from this Mac.")}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {desktop && active && select && (
                <Button size="sm" variant="tinted" disabled={locked || held} onClick={() => void connect(null)}>
                  {connecting === "This Mac" ? t("Connecting…") : t("Return to this Mac")}
                </Button>
              )}
              {desktop && localReport && (
                <Button size="sm" disabled={locked} onClick={() => setPlan({ kind: "local", report: localReport })}>
                  {t("Update this Mac")}
                </Button>
              )}
            </div>
          </div>
        </li>
        {list.length === 0 ? (
          <li className="px-4 py-5 sm:px-5">
            <div className="flex flex-wrap items-start gap-3">
              <IconTile icon="server" tone="quiet" />
              <div className="min-w-0 flex-1 basis-56">
                <p className="leading-5 font-medium">{t("No other machines yet")}</p>
                <p className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-soft">
                  {t("Add another computer over SSH with the form above. You can then install or update nikothine on it from here.")}
                  {history.length > 0 && t(" Machines you connected to before are listed below.")}
                </p>
              </div>
            </div>
          </li>
        ) : (
          list.map(item => {
            const label = address(item);
            const report = reports.get(label);
            return (
              <MachineRow
                key={label}
                item={item}
                label={label}
                report={report}
                at={checkedAt.get(label) ?? null}
                connected={!!active && address(active) === label}
                locked={locked}
                checking={!!checking}
                checkingThis={checking === label || (!!checking && checking.endsWith("managed machines"))}
                connecting={connecting === label}
                held={held}
                onConnect={select ? () => void connect(item) : undefined}
                onCheck={() => void checkOne(item)}
                onStop={() => stop(item)}
                onPreview={action => report && setPlan({ kind: "machines", action, targets: [report] })}
              />
            );
          })
        )}
      </ul>
      <p className="mt-3 text-[13px] leading-[18px] text-soft">
        {t("Stop managing only takes a machine off this list. Nothing changes on the machine.")}
        {desktop && t(" Build IDs are the first 12 characters of the program’s SHA-256, so two machines with the same ID run the same build.")}
      </p>

      {history.length > 0 && (
        <>
          <SectionHeader title={t("Recent connections")} about={t("Machines you switched to before. Add one to check and update its build here.")} />
          <ul className="card overflow-hidden" aria-label={t("Recent connections")}>
            {history.map(item => (
              <li key={address(item)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                <IconTile icon="server" size="sm" tone="quiet" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{address(item)}</span>
                <Button size="sm" icon="plus" disabled={locked} onClick={() => add(item)}>{t("Add")}</Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {list.length > 0 && (
        <details className="mt-7">
          <summary className="flex list-none items-center gap-1.5 text-[13px] font-medium text-soft hover:text-ink [&::-webkit-details-marker]:hidden">
            <Icon name="next" className="size-3.5 shrink-0 motion-safe:transition-transform [[open]>summary>&]:rotate-90" />
            {t("How adding a machine works")}
          </summary>
          <div className="mt-3"><FirstSteps /></div>
        </details>
      )}
    </div>
  );
}

function LocalPart({ name, part, version }: { name: string; part: Part; version?: boolean }) {
  const outdated = partOutdated(part);
  return (
    <>
      <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
        {name}
        {version && ` ${versionLabel(part.version)}`} · {build(part.installed)}
        {outdated && (
          <>
            {" "}
            {rich("{arrow} available {details}", {
              arrow: <span aria-hidden>→</span>,
              details: version ? `${versionLabel(part.available_version)} · ${build(part.available)}` : build(part.available),
            })}
          </>
        )}
      </p>
      <p className="mt-0.5 text-[13px] leading-[18px] text-soft"><Path>{part.path}</Path></p>
    </>
  );
}

function MachineRow({ item, label, report, at, connected, locked, checking, checkingThis, connecting, held, onConnect, onCheck, onStop, onPreview }: {
  connecting: boolean;
  held: boolean;
  onConnect: (() => void) | undefined;
  item: Destination;
  label: string;
  report: Updated | undefined;
  at: Date | null;
  connected: boolean;
  locked: boolean;
  checking: boolean;
  checkingThis: boolean;
  onCheck(): void;
  onStop(): void;
  onPreview(action: Deployment): void;
}) {
  const state = report ? buildStatus(report) : null;
  const canInstall = !!report?.available && report.available !== report.installed;
  const canRollback = !!report?.backup && report.backup !== report.installed;
  const canUninstall = !!report?.installed;
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
        <IconTile icon="server" tone="quiet" />
        <div className="min-w-0 flex-1 basis-44">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]">{label}</h3>
            {connected ? <Badge tone="accent">{t("Connected")}</Badge> : <Badge tone="neutral">{t("Managed")}</Badge>}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-4 text-soft tabular-nums">
            {checkingThis ? (
              <><Icon name="reload" className="spin-slow size-3" />{t("Checking over SSH…")}</>
            ) : report ? (
              <>{report.os} {report.arch}{at && <> · <Icon name="clock" className="size-3" />{t("Checked at {time}", { time: time(at) })}</>}</>
            ) : desktop ? t("Not checked yet. Check reads its build over SSH.") : t("Not checked yet")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <CopyCommand command={sshCommand(item)} label={t("Copy SSH test")} />
          {onConnect && !connected && (
            <Button size="sm" variant="tinted" label={t("Connect to {machine}", { machine: label })}
              disabled={locked || held || !desktop || (!!report && !report.installed && !report.other_copy)}
              onClick={onConnect}
              title={!desktop ? t("Connecting needs the Mac app") : report && !report.installed && !report.other_copy ? t("Install nikothine on this machine first") : t("Show this machine’s agents and skills")}>
              {connecting ? t("Connecting…") : t("Connect")}
            </Button>
          )}
          <Button size="sm" icon="reload" disabled={locked || checking || !desktop} onClick={onCheck}
            title={desktop ? t("Read the installed build over SSH") : t("Checking needs the Mac app")}>{t("Check")}</Button>
          <Button size="sm" variant="ghost" disabled={locked} onClick={onStop} title={t("Take it off this list. Nothing changes on the machine.")}>{t("Stop managing")}</Button>
        </div>
      </div>

      {report && state && (
        <>
          <dl className="mt-3.5 grid grid-cols-3 divide-x divide-rule overflow-hidden rounded-[10px] bg-field">
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">{t("Installed")}</dt>
              <dd className="mt-0.5 text-[13px] leading-5">
                {report.installed ? (
                  <>
                    <span className="block font-medium [overflow-wrap:anywhere]">{versionLabel(report.version)}</span>
                    <span className="block text-[12px] leading-4 tabular-nums text-soft">{build(report.installed)}</span>
                  </>
                ) : (
                  <span className="text-soft">{t("None")}</span>
                )}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">{t("Available")}</dt>
              <dd className="mt-0.5 text-[13px] leading-5 tabular-nums">
                {report.available ? build(report.available) : <span className="text-soft">{t("None")}</span>}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">{t("Backup")}</dt>
              <dd className="mt-0.5 text-[13px] leading-5 tabular-nums">
                {report.backup ? build(report.backup) : <span className="text-soft">{t("None")}</span>}
              </dd>
            </div>
          </dl>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Badge tone={state.tone}>{state.text}</Badge>
          </div>

          {report.other_copy && (
            <p className="mt-2.5 flex items-start gap-2 rounded-[8px] bg-limited/10 px-2.5 py-2 text-[12px] leading-4 text-limited">
              <Icon name="warning" className="mt-px size-3.5 shrink-0" />
              <span>{rich("Another installation may take precedence. Only {path} will change.", { path: <Path>{report.path}</Path> })}</span>
            </p>
          )}

          {(canInstall || canRollback || canUninstall) && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canInstall && (
                <Button size="sm" disabled={locked} onClick={() => onPreview("install")}>
                  {report.installed ? t("Review update") : t("Review installation")}
                </Button>
              )}
              {canRollback && <Button size="sm" disabled={locked} onClick={() => onPreview("rollback")}>{t("Preview rollback")}</Button>}
              {canUninstall && (
                <Button size="sm" variant="danger" disabled={locked} onClick={() => onPreview("uninstall")}>{t("Preview uninstall")}</Button>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}
