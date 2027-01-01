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

function CopyCommand({ command, label = "Copy" }: { command: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      icon={copied ? "check" : "copy"}
      title={`Copy “${command}” to paste in Terminal`}
      onClick={() => void navigator.clipboard.writeText(command).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }, () => {})}
    >
      {copied ? "Copied" : label}
    </Button>
  );
}

const STEPS: [title: string, about: ReactNode][] = [
  ["Check SSH in Terminal", "It must accept your SSH key. If the test command below says Permission denied, set up a key first. No password is asked for or stored."],
  ["Add it here", "Type the alias from your SSH config, or user@host. Adding it changes nothing on that machine."],
  ["Check, then install", "Check reads which nikothine build is there. Install, update, roll back and uninstall each show a preview first."],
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
      setRefused({ label, why: String(e) });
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
        ? "The port is a number from 1 to 65535. Leave it empty for the usual port 22."
        : "Enter an alias from your SSH config, or user@host, without spaces or ssh:// in front.");
    }
    if (list.some(existing => address(existing) === address(item))) return setFormError(`${address(item)} is already in the list.`);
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
  const outdated = [...reports.values()].filter(r => buildStatus(r).text === "Update available").length;
  return (
    <div className="mx-auto max-w-[920px]">
      <Title about="Macs and Linux machines that this Mac looks after over SSH.">
        Manage machines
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
            <span className="font-medium text-ink">Checking and installing needs the Mac app.</span> SSH runs only from
            the app. Here you can still keep the list of machines.
          </p>
        </div>
      )}
      {list.length === 0 && (
        <section aria-label="How to add a machine" className="mb-4">
          <h2 className="mb-3 text-[17px] leading-6 font-semibold tracking-[-0.01em]">Add your first machine in three steps</h2>
          <FirstSteps />
        </section>
      )}
      <form
        className="card p-4 sm:p-5"
        onSubmit={event => { event.preventDefault(); if (!locked && host) add(destination(host, port)); }}
      >
        <div>
          <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">Add a machine</h2>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
            A machine you trust, reached with your SSH key. It does not need nikothine yet; you can install it from here.
          </p>
          <div className="mt-3.5 flex flex-wrap items-end gap-2.5">
            <label className="min-w-[180px] flex-1">
              <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">SSH alias or user@host</span>
              <input
                className="field-control w-full"
                value={host}
                onChange={e => { setHost(e.target.value); setFormError(""); }}
                placeholder="studio or me@studio.local"
                aria-invalid={!!formError}
                aria-describedby="machine-form-help"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </label>
            <label className="w-24">
              <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">Port</span>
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
              <Icon name="plus" className="size-3.5" />Add
            </button>
          </div>
          <div id="machine-form-help" className="mt-2 min-h-5 text-[12px] leading-4">
            {formError ? (
              <p role="alert" className="flex items-start gap-1.5 text-blocked"><Icon name="warning" className="mt-px size-3.5 shrink-0" />{formError}</p>
            ) : typed ? (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-soft">
                <span>Test it first in Terminal:</span>
                <code className="rounded-[5px] bg-field px-1.5 py-0.5 font-mono text-[12px] text-ink select-text">{sshCommand(typed)}</code>
                <CopyCommand command={sshCommand(typed)} />
              </p>
            ) : (
              <p className="text-soft">The alias is the Host name in ~/.ssh/config. The port is 22 unless you changed it.</p>
            )}
          </div>
        </div>
      </form>

      {removed && (
        <div role="status" className="pop-enter mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 panel px-3.5 py-2 text-[12px] leading-4">
          <Icon name="checkCircle" className="size-4 shrink-0 text-loaded" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            Stopped managing <b className="font-semibold">{address(removed.item)}</b>. Nothing changed on that machine.
          </span>
          <Button size="sm" onClick={restore}>Undo</Button>
          <Tool icon="close" label="Dismiss" onClick={() => setRemoved(null)} />
        </div>
      )}

      <SectionHeader
        title="Managed machines"
        about={list.length
          ? `${list.length} ${list.length === 1 ? "machine" : "machines"}${outdated ? ` · ${outdated} can update` : ""}. Check reads each one over SSH; nothing changes until you confirm a preview.`
          : undefined}
        actions={
          desktop && list.length > 0 ? (
            <Button icon="reload" disabled={locked || !!checking} onClick={() => { setFormError(""); void refresh(); }}>
              {checking ? "Checking…" : "Check all"}
            </Button>
          ) : undefined
        }
      />

      <UpdateStatus busy={busy} checking={checking} error={error} result={result} />
      {refused && (
        <p role="alert" className="mb-3 flex items-start gap-2 rounded-[10px] border border-blocked/25 bg-removed px-3 py-2.5 text-[12px] leading-4 text-blocked">
          <Icon name="warning" className="mt-px size-4 shrink-0" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Could not connect to {refused.label}: {refused.why}</span>
        </p>
      )}
      {asking && desktop && list.length > 0 && (
        <p className="mb-3 rounded-[8px] bg-limited/10 px-3 py-2 text-[12px] text-limited">Switching machines stops the agent working on your repair.</p>
      )}

      {plan && (
        <div className="mb-4">
          <UpdatePreview local={local} plan={plan} onCancel={() => setPlan(null)} onConfirm={() => void confirmPlan()} />
        </div>
      )}

      <ul className="card overflow-hidden" aria-label="Managed machines">
        <li className="px-4 py-4 sm:px-5">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-3">
            <IconTile icon="laptop" tone="solid" />
            <div className="min-w-0 flex-1 basis-44">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="min-w-0 text-[15px] leading-5 font-semibold [overflow-wrap:anywhere]">This Mac</h3>
                {desktop && local && <Badge tone={localState(local).tone}>{localState(local).text}</Badge>}
              </div>
              {desktop && local ? (
                <>
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                    Installed {versionLabel(local.version)} · {build(local.installed)}
                    {local.available && local.available !== local.installed && (
                      <> · Available {versionLabel(local.available_version)} · {build(local.available)}</>
                    )}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft"><Path>{local.path}</Path></p>
                  {local.cli && <LocalPart name="CLI" part={local.cli} version />}
                  {local.helpers.map(helper => (
                    <LocalPart key={helper.id} name={helperLabel(helper.id)} part={helper} />
                  ))}
                </>
              ) : (
                <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                  {desktop ? (localError || "Checking the installed build…") : "Builds for the other machines come from this Mac."}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {desktop && active && select && (
                <Button size="sm" variant="tinted" disabled={locked || held} onClick={() => void connect(null)}>
                  {connecting === "This Mac" ? "Connecting…" : "Return to this Mac"}
                </Button>
              )}
              {desktop && localReport && (
                <Button size="sm" disabled={locked} onClick={() => setPlan({ kind: "local", report: localReport })}>
                  Update this Mac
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
                <p className="leading-5 font-medium">No other machines yet</p>
                <p className="mt-0.5 max-w-[56ch] text-[13px] leading-[18px] text-soft">
                  Add another computer over SSH with the form above. You can then install or update nikothine on it from here.
                  {history.length > 0 && " Machines you connected to before are listed below."}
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
        Stop managing only takes a machine off this list. Nothing changes on the machine.
        {desktop && " Build IDs are the first 12 characters of the program’s SHA-256, so two machines with the same ID run the same build."}
      </p>

      {history.length > 0 && (
        <>
          <SectionHeader title="Recent connections" about="Machines you switched to before. Add one to check and update its build here." />
          <ul className="card overflow-hidden" aria-label="Recent connections">
            {history.map(item => (
              <li key={address(item)} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                <IconTile icon="server" size="sm" tone="quiet" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{address(item)}</span>
                <Button size="sm" icon="plus" disabled={locked} onClick={() => add(item)}>Add</Button>
              </li>
            ))}
          </ul>
        </>
      )}
      {list.length > 0 && (
        <details className="mt-7">
          <summary className="flex list-none items-center gap-1.5 text-[13px] font-medium text-soft hover:text-ink [&::-webkit-details-marker]:hidden">
            <Icon name="next" className="size-3.5 shrink-0 motion-safe:transition-transform [[open]>summary>&]:rotate-90" />
            How adding a machine works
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
            {" "}<span aria-hidden>→</span> available
            {version ? ` ${versionLabel(part.available_version)} · ` : " "}{build(part.available)}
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
            {connected ? <Badge tone="accent">Connected</Badge> : <Badge tone="neutral">Managed</Badge>}
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-4 text-soft tabular-nums">
            {checkingThis ? (
              <><Icon name="reload" className="spin-slow size-3" />Checking over SSH…</>
            ) : report ? (
              <>{report.os} {report.arch}{at && <> · <Icon name="clock" className="size-3" />Checked at {time(at)}</>}</>
            ) : desktop ? "Not checked yet. Check reads its build over SSH." : "Not checked yet"}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <CopyCommand command={sshCommand(item)} label="Copy SSH test" />
          {onConnect && !connected && (
            <Button size="sm" variant="tinted" label={`Connect to ${label}`}
              disabled={locked || held || !desktop || (!!report && !report.installed && !report.other_copy)}
              onClick={onConnect}
              title={!desktop ? "Connecting needs the Mac app" : report && !report.installed && !report.other_copy ? "Install nikothine on this machine first" : "Show this machine’s agents and skills"}>
              {connecting ? "Connecting…" : "Connect"}
            </Button>
          )}
          <Button size="sm" icon="reload" disabled={locked || checking || !desktop} onClick={onCheck}
            title={desktop ? "Read the installed build over SSH" : "Checking needs the Mac app"}>Check</Button>
          <Button size="sm" variant="ghost" disabled={locked} onClick={onStop} title="Take it off this list. Nothing changes on the machine.">Stop managing</Button>
        </div>
      </div>

      {report && state && (
        <>
          <dl className="mt-3.5 grid grid-cols-3 divide-x divide-rule overflow-hidden rounded-[10px] bg-field">
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">Installed</dt>
              <dd className="mt-0.5 text-[13px] leading-5">
                {report.installed ? (
                  <>
                    <span className="block font-medium [overflow-wrap:anywhere]">{versionLabel(report.version)}</span>
                    <span className="block text-[12px] leading-4 tabular-nums text-soft">{build(report.installed)}</span>
                  </>
                ) : (
                  <span className="text-soft">None</span>
                )}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">Available</dt>
              <dd className="mt-0.5 text-[13px] leading-5 tabular-nums">
                {report.available ? build(report.available) : <span className="text-soft">None</span>}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2.5">
              <dt className="text-[12px] leading-4 text-soft">Backup</dt>
              <dd className="mt-0.5 text-[13px] leading-5 tabular-nums">
                {report.backup ? build(report.backup) : <span className="text-soft">None</span>}
              </dd>
            </div>
          </dl>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Badge tone={state.tone}>{state.text}</Badge>
          </div>

          {report.other_copy && (
            <p className="mt-2.5 flex items-start gap-2 rounded-[8px] bg-limited/10 px-2.5 py-2 text-[12px] leading-4 text-limited">
              <Icon name="warning" className="mt-px size-3.5 shrink-0" />
              <span>Another installation may take precedence. Only <Path>{report.path}</Path> will change.</span>
            </p>
          )}

          {(canInstall || canRollback || canUninstall) && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {canInstall && (
                <Button size="sm" disabled={locked} onClick={() => onPreview("install")}>
                  {report.installed ? "Review update" : "Review installation"}
                </Button>
              )}
              {canRollback && <Button size="sm" disabled={locked} onClick={() => onPreview("rollback")}>Preview rollback</Button>}
              {canUninstall && (
                <Button size="sm" variant="danger" disabled={locked} onClick={() => onPreview("uninstall")}>Preview uninstall</Button>
              )}
            </div>
          )}
        </>
      )}
    </li>
  );
}
