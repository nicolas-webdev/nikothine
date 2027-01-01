import { BrandTile } from "./tile";
import { useRef, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { Dialog, Part } from "./dialog";
import { type Candidate, agentsWithServer, gaps, isManual, targetText, template, wayOf } from "./discover";
import { keepAgents, lastAgents } from "./install";
import { Copy } from "./open-agent";
import { AgentPicker, Failed, PreviewBox, useLook } from "./preview";
import type { AgentId, FoundServer } from "./types";
import { Badge, Icon } from "./ui";
import { list } from "./words";
import { t } from "./i18n";

export function AddServerDialog(props: { data: Data; choice: { candidate: Candidate; about: FoundServer | null }; remote: boolean; /** The agents to start with. Otherwise those of your last choice. */ start?: AgentId[]; close(): void }) {
  const { api } = useMachine();
  const { data, choice, remote, close } = props;
  const { about } = choice;
  const frame = useRef<HTMLDialogElement>(null);
  const ways = about ? about.ways : [wayOf(choice.candidate)];
  const [at, setAt] = useState(0);
  const [name, setName] = useState(choice.candidate.name);
  const agents = data.scan.agents.map((a) => a.id);
  const way = ways[at];
  const having = way ? agentsWithServer(data.scan, way.target) : [];
  const [wanted, choose] = useState<AgentId[]>(() => props.start ?? lastAgents(agents));
  const chosen = wanted.filter((id) => !having.includes(id));
  const nameOk = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);
  const ready = !remote && way && !isManual(way) && nameOk && chosen.length > 0;
  const server = way && { name, target: way.target };
  const look = useLook(ready ? JSON.stringify([server, chosen]) : null, () => api.previewNewServer(server!, chosen));
  const preview = look && "preview" in look ? look.preview : null;
  const note = remote
    ? t("Return to this Mac to add it.")
    : !way || isManual(way)
      ? t("Nothing has changed.")
      : !nameOk
        ? t("Correct the name first.")
        : !chosen.length
          ? having.length === agents.length ? t("All your agents have it.") : t("Choose at least one agent.")
          : t("You can undo this.");
  return (
    <Dialog
      frame={frame}
      wide
      tile={<BrandTile name={about?.title ?? choice.candidate.name} size="lg" />}
      title={about?.title ?? (name ? t("Add {name}", { name }) : t("Add an MCP server"))}
      onClose={close}
      confirm={chosen.length > 1 ? t("Add to {count} agents", { count: chosen.length }) : t("Add server")}
      note={data.changes.busy ? t("Another change is being made…") : note}
      onConfirm={ready && preview && !data.changes.busy ? () => {
        keepAgents(chosen);
        void data.changes.perform(() => api.addNewServer(server!, chosen, preview.stamp));
        frame.current?.close();
      } : null}
    >
      {about && (
        <>
          <p className="max-w-[72ch] cursor-text text-[13px] leading-5 select-text">{about.description}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[18px] text-soft">
            <span className="font-mono [overflow-wrap:anywhere]">{about.id}</span>
            {about.version && <Badge>{t("Version {version}", { version: about.version })}</Badge>}
            {about.repo && !remote && (
              <button type="button" onClick={() => void api.openGitHub(about.repo!)} className="font-medium text-accent hover:underline">{t("Open on GitHub")}</button>
            )}
          </p>
        </>
      )}
      {remote && <div className="mt-3"><Failed>{t("A server can be added this way only on this Mac. On another machine, use Library or the agent itself.")}</Failed></div>}
      {!way && (
        <p className="mt-4 text-[13px] leading-5 text-soft">
          {about?.repo
            ? t("The registry has no address or package for this server that nikothine knows. Its repository on GitHub explains how to set it up.")
            : t("The registry has no address or package for this server that nikothine knows.")}
        </p>
      )}
      {ways.length > 1 && (
        <div className="mt-4">
          <label htmlFor="server-way" className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("How it runs")}</label>
          <select id="server-way" value={at} onChange={(e) => setAt(Number(e.target.value))} className="field-control w-full">
            {ways.map((one, i) => (
              <option key={targetText(one.target)} value={i}>
                {one.target.kind === "remote" ? t("Web address: {target}", { target: targetText(one.target) }) : t("On this Mac: {target}", { target: targetText(one.target) })}{gaps(one).length ? t(" (needs something from you)") : isManual(one) ? t(" (copy the setup)") : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      {way && (
        <>
          <Part>{way.target.kind === "remote" ? t("Address") : t("Command")}</Part>
          <p className="cursor-text rounded-[10px] bg-field px-3 py-2 font-mono text-[12px] leading-[18px] select-text [overflow-wrap:anywhere]">{targetText(way.setup ? { kind: "program", command: way.setup } : way.target)}</p>
          {isManual(way) ? (
            <div className="mt-4 rounded-[12px] border border-limited/25 bg-limited/5 px-4 py-3.5">
              <p className="flex items-start gap-2 text-[13px] leading-5 font-medium">
                <Icon name="info" className="mt-0.5 size-4 shrink-0 text-limited" />
                {gaps(way).length
                  ? t("This server needs {items} from you", { items: list(gaps(way)) })
                  : t("This server needs {items} with it", { items: list(Object.keys(way.given)) })}
              </p>
              <p className="mt-1 mb-3 pl-6 text-[13px] leading-[18px] text-soft">
                {gaps(way).length
                  ? t("nikothine never reads or stores keys. Copy the setup, put your own values in the gaps, and add it to the agent’s settings file.")
                  : t("nikothine can add only an address or a command. Copy the setup, which has these values already, and add it to the agent’s settings file.")}
              </p>
              <div className="pl-6"><Copy text={template(name, way)}>{t("Copy setup")}</Copy></div>
            </div>
          ) : (
            <>
              <label className="mt-4 block">
                <span className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("Name in your agents")}</span>
                <input value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} autoComplete="off" aria-invalid={!nameOk} className="field-control w-full max-w-72" />
                {!nameOk && <span role="alert" className="mt-1 block text-[12px] text-blocked">{t("Use letters, digits, - and _, and start with a letter or digit.")}</span>}
              </label>
              {!remote && (
                <div className="@container mt-5">
                  <AgentPicker agents={agents} chosen={chosen} having={having} onChange={choose} />
                </div>
              )}
              {ready && (
                <>
                  <Part>{t("What changes")}</Part>
                  <PreviewBox look={look} home={data.home} />
                </>
              )}
            </>
          )}
        </>
      )}
    </Dialog>
  );
}
