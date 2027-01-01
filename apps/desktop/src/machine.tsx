import { IconTile } from "./tile";
import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "./api";
import { address, destination, managed, RECENT, recent, separate, space } from "./machines";
import { link, useRoute } from "./route";
import type { Destination, Resources } from "./types";
import { Button, Icon, Tool } from "./ui";
import { storage } from "./storage";

export type SelectMachine = (target: Destination | null, compareWith?: string) => Promise<void>;

export type Readings = {
  resources: Resources | null;
  at: Date | null;
};

/** Stop sampling when hidden. Never queue a second read behind a slow one. */
export function useReadings(): Readings {
  const { api } = useMachine();
  const [resources, setResources] = useState<Resources | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  useEffect(() => {
    let current = true;
    let pending = false;
    let timer: number | undefined;
    const sample = async () => {
      window.clearTimeout(timer);
      if (document.hidden || pending) return;
      pending = true;
      const data = await api.resources().catch(() => null);
      pending = false;
      if (!current) return;
      setResources(data);
      setAt(new Date());
      if (desktop) timer = window.setTimeout(sample, 10_000);
    };
    void sample();
    document.addEventListener("visibilitychange", sample);
    return () => {
      current = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sample);
    };
  }, [api]);
  return { resources, at };
}

export function Meter({ percent }: { percent: number | null }) {
  return (
    <span aria-hidden className="block h-1 min-w-0 overflow-hidden rounded-full bg-chosen">
      {percent !== null && <span className="block h-full rounded-full bg-ink/75" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />}
    </span>
  );
}

export function UsageRows({ resources, loading }: { resources: Resources | null; loading: boolean }) {
  const cpu = resources?.cpu ?? null;
  const memory = space(resources?.memory ?? null);
  const disk = space(resources?.disk ?? null);
  const unknown = loading ? "…" : "unknown";
  const why = loading ? "Reading…" : "Not measured: this figure could not be read";
  return (
    <dl className="grid grid-cols-[auto_minmax(12px,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 text-[12px] tabular-nums">
      <dt className="text-soft">CPU</dt>
      <dd className="contents"><Meter percent={cpu} /><span className="text-right" title={cpu === null ? why : "Share of all cores in use"}>{cpu === null ? unknown : `${Math.round(cpu)}%`}</span></dd>
      <dt className="text-soft">Memory</dt>
      <dd className="contents"><Meter percent={memory?.percent ?? null} /><span className="text-right" title={memory ? "Used of total memory" : why}>{memory?.text ?? unknown}</span></dd>
      <dt className="text-soft">Disk</dt>
      <dd className="contents"><Meter percent={disk?.percent ?? null} /><span className="text-right" title={disk ? "Used of the volume with your home folder" : why}>{disk?.text ?? unknown}</span></dd>
    </dl>
  );
}

export function MachineButton({ open, disabled, placement, host }: {
  open(): void; disabled: boolean; placement: "sidebar" | "toolbar" | "inspector"; host: string | null;
}) {
  const { destination } = useMachine();
  const hostname = host?.replace(/\.local$/, "");
  const sidebar = placement === "sidebar";
  const label = destination ? address(destination) : sidebar ? "This Mac" : hostname || "This Mac";
  const about = destination ? "Connected over SSH" : hostname || "Local machine";
  return (
    <button
      type="button"
      onClick={open}
      disabled={disabled}
      aria-haspopup="dialog"
      title={`Switch machine · ${label}${destination ? " (SSH)" : " (This Mac)"}`}
      className={`group flex min-w-0 shrink-0 items-center gap-x-2.5 rounded-[10px] text-left transition-colors duration-100 enabled:hover:bg-hover disabled:opacity-60 ${
        placement === "toolbar" ? "mx-1 h-8 max-w-[30%] px-2" : sidebar ? "w-full px-2 py-2" : "h-11 w-full px-2.5"
      }`}
    >
      <span className={`grid shrink-0 place-items-center rounded-[9px] tile-black ${sidebar ? "size-8" : "size-7"}`}>
        <Icon name={destination ? "server" : "laptop"} className={sidebar ? "size-[17px]" : "size-4"} />
      </span>
      <span className="sr-only">Switch machine, </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate font-semibold ${placement === "toolbar" ? "text-[13px]" : "text-[13px]"}`}>{label}</span>
        {sidebar && <span className="block truncate text-[11px] leading-4 font-normal text-soft">{about}</span>}
      </span>
      {destination && placement !== "toolbar" && (
        <span className="shrink-0 rounded-[5px] bg-field px-1.5 text-[10px] leading-4 font-medium text-soft">SSH</span>
      )}
      <Icon name="down" className="size-3.5 shrink-0 text-soft transition-colors group-enabled:hover:text-ink" />
    </button>
  );
}

/** One line at the foot of the sidebar. The page behind it has the exact figures. */
export function MachineGauges({ readings }: { readings: Readings }) {
  const { resources, at } = readings;
  const route = useRoute();
  const figures: [name: string, percent: number | null][] = [
    ["CPU", resources?.cpu ?? null],
    ["Memory", space(resources?.memory ?? null)?.percent ?? null],
    ["Disk", space(resources?.disk ?? null)?.percent ?? null],
  ];
  const unknown = at ? "unknown" : "…";
  const row = "flex h-8 items-center rounded-[8px] px-2.5 text-[11px] text-soft tabular-nums transition-colors hover:bg-hover hover:text-ink";
  const now = route.path[0] === "machine";
  return (
    <div className="shrink-0 pt-1">
      <a href={link(["machine"])} aria-current={now ? "page" : undefined} title="Show machine details" className={`${row} justify-between gap-2 aria-[current]:bg-chosen`}>
        {at && figures.every(([, percent]) => percent === null) ? "CPU, memory, disk unknown" : figures.map(([name, percent]) => (
          <span key={name} className="flex items-center gap-1">
            <span className="sr-only">{name} </span>
            <span aria-hidden>{name === "Memory" ? "Mem" : name}</span>
            <span className={percent !== null && percent > 90 ? "font-semibold text-limited" : "text-ink/80"}>{percent === null ? unknown : `${Math.round(percent)}%`}</span>
          </span>
        ))}
      </a>
    </div>
  );
}

export function MachineUsage({ readings }: { readings: Readings }) {
  const { resources, at } = readings;
  const route = useRoute();
  const onMachine = route.path[0] === "machine";
  return (
    <div className="py-0.5">
      <a
        href={link(["machine"])}
        aria-current={onMachine ? "page" : undefined}
        className={`mx-1 block rounded-[8px] px-1.5 py-2 transition-colors ${onMachine ? "bg-chosen" : "hover:bg-hover"}`}
        title="Show machine details"
      >
        <UsageRows resources={resources} loading={!at} />
      </a>
    </div>
  );
}

export { RECENT };

export function MachinePicker({ close, select, asking }: { close(): void; select: SelectMachine; asking: boolean }) {
  const { destination: active } = useMachine();
  const [saved, setSaved] = useState(() => recent(storage.getItem(RECENT)));
  const pinned = managed();
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
  }, []);
  const save = (items: Destination[]) => {
    setSaved(items);
    storage.setItem(RECENT, JSON.stringify(items));
  };
  const others = (item: Destination) => saved.filter((s) => address(s) !== address(item));
  const connect = async (target: Destination | null) => {
    if (pending) return;
    setPending(target ? address(target) : "This Mac");
    setError(null);
    try {
      await select(target);
      if (target) save([target, ...others(target)].slice(0, 8));
    } catch (e) {
      setError(String(e));
      setPending(null);
    }
  };
  const rows = [...pinned, ...separate(pinned, saved)];
  return (
    <dialog
      ref={dialog} onClose={close} onCancel={(e) => { if (pending) e.preventDefault(); }}
      aria-labelledby="choose-machine"
      className="m-auto max-h-[calc(100%-40px)] w-[min(460px,calc(100%-40px))] overflow-y-auto panel p-0 text-ink shadow-[var(--dialog-shadow)] backdrop:bg-(--scrim)"
    >
      <header className="flex items-start justify-between gap-3 px-5 pt-5 pb-3">
        <div>
          <h2 id="choose-machine" className="text-[17px] leading-6 font-semibold">Choose a machine</h2>
          <p className="mt-0.5 text-[12px] text-soft">Readings, repairs and skills follow the machine you pick.</p>
        </div>
        <Tool icon="close" label="Close" onClick={() => dialog.current?.close()} className="-mt-1 -mr-2" />
      </header>
      {asking && <p className="mx-5 mb-3 rounded-[8px] bg-limited/10 px-3 py-2 text-[12px] text-limited">Switching machines stops the agent working on your repair.</p>}
      <div className="px-5">
        <div className="card overflow-hidden">
          <button
            type="button" disabled={!active || !!pending}
            onClick={() => connect(null)}
            className="flex min-h-12 w-full items-center gap-3 px-3.5 text-left transition-colors enabled:hover:bg-hover disabled:opacity-70"
          >
            <IconTile icon="laptop" size="sm" tone="solid" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">This Mac</span>
              <span className="block text-[11px] leading-4 text-soft">The machine this window runs on</span>
            </span>
            {active ? <span className="text-[12px] text-soft">Disconnect SSH</span> : <Icon name="check" className="size-4 text-accent" />}
          </button>
          {rows.map((target) => {
            const label = address(target);
            const current = active && address(active) === label;
            return (
              <div key={label} className="flex items-center gap-2 pr-1.5">
                <button
                  type="button" disabled={!!current || !!pending}
                  onClick={() => connect(target)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-3 px-3.5 text-left transition-colors enabled:hover:bg-hover disabled:opacity-70"
                >
                  <IconTile icon="server" size="sm" tone="quiet" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" title={label}>{label}</span>
                    <span className="block text-[11px] leading-4 text-soft">{pinned.includes(target) ? "Managed by this Mac" : "Recent connection"}</span>
                  </span>
                  {current && <Icon name="check" className="size-4 text-accent" />}
                </button>
                {!pinned.includes(target) && !current && (
                  <Tool icon="close" label={`Forget ${label}`} disabled={!!pending} onClick={() => save(others(target))} />
                )}
              </div>
            );
          })}
          {rows.length === 0 && (
            <p className="px-3.5 py-3 text-[12px] text-soft">No recent machines yet. Connect with an alias or user@host below.</p>
          )}
        </div>
        <button className="mt-2 text-[12px] font-medium text-accent hover:underline" disabled={!!pending}
          onClick={() => { location.hash = "#/machines"; close(); }}>Manage machines and installations…</button>
      </div>
      <form
        className="mt-4 border-t border-rule px-5 pt-4 pb-5"
        onSubmit={(event) => {
          event.preventDefault();
          const target = destination(host, port);
          if (!target) {
            setError("Enter a host or user@host. If you specify a port, use 1 to 65535.");
            return input.current?.focus();
          }
          void connect(target);
        }}
      >
        <div className="flex gap-3">
          <label className="min-w-0 flex-1 text-[12px] font-medium">
            SSH destination
            <input ref={input} type="text" name="host" value={host} onChange={(e) => setHost(e.target.value)}
              spellCheck={false} autoComplete="off" autoCapitalize="none" placeholder="Alias or user@host…"
              disabled={!!pending} className="field-control mt-1.5 w-full" />
          </label>
          <label className="w-20 text-[12px] font-medium">
            Port
            <input type="text" inputMode="numeric" name="port" value={port} onChange={(e) => setPort(e.target.value)}
              autoComplete="off" placeholder="Default" disabled={!!pending}
              className="field-control mt-1.5 w-full" />
          </label>
        </div>
        <p className="mt-2 text-[13px] leading-[18px] text-soft">
          {desktop
            ? "Use a host you can already reach with ssh in Terminal, using a key instead of a password. The other machine needs the nikothine app or CLI."
            : "Open the desktop app to connect over SSH."}
        </p>
        {error && <p role="alert" className="mt-2 text-[12px] text-blocked [overflow-wrap:anywhere]">{error}</p>}
        <div className="mt-4 flex items-center justify-end gap-2">
          {pending && <span role="status" className="mr-auto truncate text-[12px] text-soft">Connecting to {pending}…</span>}
          <Button disabled={!!pending} onClick={() => dialog.current?.close()}>Cancel</Button>
          <button type="submit" disabled={!!pending || !desktop}
            className="inline-flex min-h-8 items-center rounded-control border border-action bg-action px-3 text-[13px] font-medium text-white transition-colors enabled:hover:bg-action-hover disabled:opacity-50">
            Connect
          </button>
        </div>
      </form>
    </dialog>
  );
}
