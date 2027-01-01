import { type RefObject, useState, useSyncExternalStore } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { MachineButton, MachineUsage, type Readings } from "./machine";
import { Tokens } from "./parts";
import { link } from "./route";
import { Icon, type IconName, Tool } from "./ui";
import { number } from "./words";
import { t } from "./i18n";

const wide = matchMedia("(min-width: 1010px)");
function subscribe(changed: () => void) {
  wide.addEventListener("change", changed);
  return () => wide.removeEventListener("change", changed);
}

/** Keep the dock preference while Repair uses the right side for evidence. */
export function useInspector(screen: string) {
  const roomy = useSyncExternalStore(subscribe, () => wide.matches);
  const [pinned, pin] = useState(false);
  const canDock = roomy && screen !== "repair";
  return { canDock, docked: canDock && pinned, toggle: () => pin(!pinned) };
}

export function Shortcuts({ data }: { data: Data }) {
  const { destination } = useMachine();
  const { scan, cloud } = data;
  const unread = scan.problems.length > 0;
  const items: [path: string[], name: string, value: string, icon: IconName, about: string][] = [
    [["skills"], t("Skills"), number(scan.skills.length), "skills", t("Skills found in the folders of every agent")],
    [["mcp"], t("MCP servers"), unread ? t("Unknown") : number(scan.servers.length), "mcp",
      unread ? t("Some agent settings could not be read, so the number of servers is unknown") : t("Servers set up in the settings of your agents")],
    [["sync", "github"], t("Sync with GitHub"), destination ? t("Local only") : syncState(cloud), "sync",
      destination ? t("Sync runs only from the app on that machine") : t("Keeps profiles and skills the same on your Macs")],
  ];
  return items.map(([path, name, value, icon, about]) => (
    <a key={path.join("/")} href={link(path)} title={about} className="group flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-hover">
      <span className="flex min-w-0 items-center gap-2.5">
        <Icon name={icon} className="size-4 text-soft" />
        <span className="truncate">{name}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-soft tabular-nums">
        {value}
        <Icon name="next" className="size-3 text-soft opacity-0 transition-opacity group-hover:opacity-100" />
      </span>
    </a>
  ));
}

function syncState({ connection, waiting, error }: Data["cloud"]): string {
  if (error) return t("Error");
  if (!connection) return t("Checking");
  if (!connection.repo) return t("Off");
  return waiting > 0 ? t("{count} waiting", { count: number(waiting) }) : t("On");
}

export function Inspector({ data, readings, choose, dialog }: {
  data: Data | null;
  readings: Readings;
  choose(): void;
  dialog: RefObject<HTMLDialogElement | null> | null;
}) {
  const close = () => dialog?.current?.close();
  const controls = (
    <div className="flex shrink-0 items-center gap-1 px-1.5 py-1.5">
      <div className="min-w-0 flex-1">
        <MachineButton placement="inspector" open={() => { close(); choose(); }}
          disabled={!!data?.changes.busy} host={readings.resources?.hostname ?? null} />
      </div>
      {dialog && <Tool icon="close" label={t("Close inspector")} onClick={close} />}
    </div>
  );
  const panel = (
    <>
      {data && (
        <>
          <a href={link(["instructions"])} className="group block px-3.5 py-3 transition-colors hover:bg-hover">
            <h2 className="flex items-center gap-2 font-semibold">
              <Icon name="instructions" className="size-4 text-soft" />
              {t("Read before you type")}
            </h2>
            <p className="mt-0.5 pl-6 text-[13px] leading-[18px] text-soft">
              {t("Estimated tokens of the instructions each agent reads at the start of every session")}
            </p>
          </a>
          <div className="px-3.5 py-3.5">
            <Tokens {...data} />
            <p className="mt-3 text-[11px] leading-4 text-soft">
              {data.instructions === null
                ? t("Unknown: the instruction files could not be read. Read again with ⌘R.")
                : data.scan.agents.some((a) => !data.instructions?.agents.some((i) => i.agent === a.id))
                  ? t("Unknown means the agent’s files could not be read. Fewer tokens leave more room for your work.")
                  : t("About four characters make one token. Fewer tokens leave more room for your work.")}
            </p>
          </div>
          <div className="py-1"><Shortcuts data={data} /></div>
        </>
      )}
      <MachineUsage readings={readings} />
    </>
  );
  const style = "w-[262px] shrink-0 panel divide-y divide-rule text-ink";
  return dialog ? (
    <dialog ref={dialog} aria-label={t("Machine inspector")} className={`${style} mt-12 mr-2 ml-auto max-h-[calc(100%-56px)] flex-col overflow-hidden shadow-[var(--popover-shadow)] open:flex`}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) close();
        if (event.target === event.currentTarget && !event.currentTarget.matches(":hover")) close();
      }}>
      {controls}
      <div className="min-h-0 divide-y divide-rule overflow-y-auto">{panel}</div>
    </dialog>
  ) : (
    <aside aria-label={t("Machine inspector")} className={`${style} max-h-full self-start overflow-y-auto`}>{controls}{panel}</aside>
  );
}
