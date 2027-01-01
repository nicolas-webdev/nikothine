import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "./api";
import type { Data } from "./app";
import { Command } from "./ask";
import { Dialog, Part } from "./dialog";
import { Change } from "./edits";
import { Logo } from "./parts";
import { plain } from "./preview";
import { BrandTile } from "./tile";
import type { AgentId, Preview, ServerAction } from "./types";
import { Button, Icon, Message } from "./ui";
import { AGENT } from "./words";

export type ServerChange = ServerAction | { agents: AgentId[] };

const CHEVRON = "size-4 motion-safe:transition-transform motion-safe:duration-150 [[open]>summary>&]:rotate-180";

/**
 * Adds the public Zapier MCP server to several agents in one reviewed change.
 * `open` expands the panel. Without it, the panel opens only when Zapier is already set up.
 */
export function ZapierSetup({ data, open, filter, className = "mt-3" }: {
  data: Data; open?: boolean; filter?: string; className?: string;
}) {
  const [action, setAction] = useState<ServerChange | null>(null);
  const { api, destination } = useMachine();
  const [selection, setSelection] = useState<AgentId[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { scan } = data;
  const agents = scan.agents.filter((a) => !filter || a.id === filter);
  const zapier = scan.servers.find((s) => s.zapier);
  const registered = (id: AgentId) => zapier?.places.find((p) => p.agent === id);
  const conflict = (id: AgentId) => scan.servers.some((s) =>
    !s.zapier && s.places.some((p) => p.agent === id && p.name.toLowerCase() === "zapier"));
  const available = agents.map((a) => a.id).filter((id) => !registered(id) && !conflict(id));
  const chosen = available.filter((id) => selection.includes(id));
  return (
    <>
    <details className={`card overflow-hidden ${className}`} open={open ?? !!zapier}>
      <summary className="flex items-center gap-3 px-4 py-3 hover:bg-hover focus-visible:-outline-offset-2">
        <BrandTile name="Zapier" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] leading-5 font-semibold">Shared connectors via Zapier</span>
          <span className="mt-0.5 block text-[12px] leading-4 text-soft">
            Connect Gmail, Google Drive and other apps once, for all your agents and computers.
          </span>
        </span>
        <span className="grid size-7 shrink-0 place-items-center rounded-control text-soft">
          <Icon name="down" className={CHEVRON} />
        </span>
      </summary>
      <div className="px-4 pt-3.5 pb-4">
        <p className="max-w-[70ch]">
          Sign in to the same Zapier account in each agent. Connect your apps in Zapier and review which actions all
          clients on that server can run.
        </p>
        <p className="mt-1.5 max-w-[70ch] text-[13px] leading-[18px] text-soft">
          Zapier handles credentials and requests. Its pricing applies. Registration does not confirm sign-in.
        </p>
        {agents.length === 0 ? (
          <p className="mt-3 rounded-[10px] bg-field px-3.5 py-3 text-[13px] text-soft">No agents found on this machine.</p>
        ) : (
          <ul className="-mx-4 mt-3 divide-y divide-rule border-y border-rule">
            {agents.map(({ id, name }) => {
              const place = registered(id);
              const blocked = conflict(id);
              const selectable = !place && !blocked;
              return (
                <li key={id}>
                  <label className={`flex min-h-10 items-center gap-2.5 px-4 py-1.5 ${selectable ? "cursor-pointer hover:bg-hover" : ""}`}>
                    <Logo id={id} />
                    <span className="min-w-0 flex-1 font-medium">{name}</span>
                    {place && (
                      <span className="shrink-0 text-[12px] text-soft">
                        {place.on === null ? "Unknown" : place.on ? "Registered" : "Off"}
                      </span>
                    )}
                    {!place && blocked && (
                      <span className="shrink-0 text-[12px] text-soft" title="Another server in this agent is already called zapier">Name in use</span>
                    )}
                    {selectable && (
                      <input
                        type="checkbox"
                        aria-label={`Add Zapier to ${name}`}
                        checked={chosen.includes(id)}
                        onChange={(event) => setSelection(event.target.checked ? [...chosen, id] : chosen.filter((a) => a !== id))}
                        className="size-4 shrink-0 accent-action"
                      />
                    )}
                  </label>
                  {place?.on && (
                    <div className="px-4 pb-2.5 @min-[600px]:pl-[42px]">
                      {place.login && desktop && !destination ? (
                        <Command command={place.login} />
                      ) : (
                        <p className="text-[13px] leading-[18px] text-soft">
                          Sign in to Zapier in {name}’s MCP settings{destination && " on the selected machine"}.
                        </p>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {available.length > 0 && (
            <Button main disabled={!chosen.length || data.changes.busy} onClick={() => setAction({ agents: chosen })}>
              {chosen.length > 1 ? `Preview for ${chosen.length} agents` : "Preview setup"}
            </Button>
          )}
          <Button onClick={() => {
            setError(null);
            void api.openZapier().catch((e) => setError(String(e)));
          }}>Manage apps in Zapier</Button>
          {available.length > 0 && !chosen.length && <span className="text-[12px] text-soft">Choose the agents first.</span>}
        </div>
        {error && <p role="alert" className="mt-2.5 text-[12px] leading-4 text-blocked [overflow-wrap:anywhere]">{error}</p>}
      </div>
    </details>
    {action && <ServerPreview data={data} action={action} close={() => setAction(null)} />}
    </>
  );
}

export function ServerPreview({ data, action, close }: { data: Data; action: ServerChange; close(): void }) {
  const { api } = useMachine();
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const request = "agents" in action ? api.previewZapier(action.agents) : api.previewServer(action);
    request.then(
      (answer) => current && setPreview(answer),
      (e) => current && setError(plain(e)),
    );
    return () => { current = false; };
  }, [api, action]);
  return (
    <Dialog
      frame={dialog}
      onClose={close}
      tile={<BrandTile name={"agents" in action ? "Zapier" : action.name} size="lg" />}
      title={preview?.title ?? ("agents" in action ? "Set up Zapier" : `Turn ${action.enabled ? "on" : "off"} ${action.name} in ${AGENT[action.agent]}`)}
      note={error ? "Nothing has changed." : "You can undo this. Agents that are open now notice it in their next session."}
      confirm={"agents" in action ? "Add Zapier" : action.enabled ? "Turn on" : "Turn off"}
      onConfirm={preview && !data.changes.busy ? () => {
        void data.changes.perform(() => "agents" in action
          ? api.addZapier(action.agents, preview.stamp)
          : api.changeServer(action, preview.stamp));
        dialog.current?.close();
      } : null}
    >
      {error && (
        <p role="alert" className="mt-2 rounded-[10px] bg-removed px-3.5 py-2.5 text-[13px] leading-5 text-blocked [overflow-wrap:anywhere]">
          nikothine cannot do this: {error}.
        </p>
      )}
      {!preview && !error && (
        <p className="mt-2 flex items-center gap-2 text-soft" role="status">
          <Icon name="reload" className="spin-slow size-4" />
          Reading settings…
        </p>
      )}
      {preview && preview.notes.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {preview.notes.map((note) => (
            <li key={note} className="flex items-start gap-2">
              <Icon name="info" className="mt-1 size-3.5 shrink-0 text-soft" />
              <span className="min-w-0"><Message>{note.replace(/\.$/, "")}</Message>.</span>
            </li>
          ))}
        </ul>
      )}
      {preview && preview.edits.length > 0 && <Part>What changes</Part>}
      {preview?.edits.map((edit) => <Change key={edit.path} edit={edit} home={data.home} />)}
    </Dialog>
  );
}
