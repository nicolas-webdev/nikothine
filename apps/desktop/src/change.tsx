import { SkillTile } from "./tile";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { Dialog, Part } from "./dialog";
import { rich, t } from "./i18n";
import { heldOf, heldWarning } from "./intent";
import { AgentPicker, type Look, PreviewBox, plain, useLook } from "./preview";
import { hasSource, isLoaded, isSource } from "./summary";
import type { Action, AgentId, Cell, Document, Entry, Install, Inventory, Skill, Way } from "./types";
import { Icon, Message } from "./ui";
import { AGENT, list, sentence, short } from "./words";

/** What you want to do with a skill. The dialog asks for the rest. */
export type Wish = { do: "add"; agent?: AgentId; from?: Entry } | { do: "delete" | "sync"; from: Entry };

/** An agent that has the skill, or that turned it off itself, needs no second copy. */
export function canGet(cell: Cell): boolean {
  return !cell.entries.some(isLoaded) && cell.switch.state !== "off";
}

/** The agents that can get this skill. None when there is nothing to start from. */
export function receivers(skill: Skill): AgentId[] {
  return hasSource(skill) ? skill.cells.filter(canGet).map((c) => c.agent) : [];
}

/** Why a skill cannot go to several agents at once. The reason from the scan can be an instruction or a description. */
export function oneAtATime(reason: string | null | undefined): string {
  const why = reason ? plain(reason) : "";
  return why ? t("It can go to one agent at a time. {reason}.", { reason: sentence(why) }) : t("Only skills that you added yourself can go to several agents at once.");
}

const WAYS: Record<Way, [name: string, about: string]> = {
  link: [t("Link"), t("One folder for both, so a change to the skill reaches both.")],
  copy: [t("Copy"), t("Two folders. Each can change on its own.")],
  move: [t("Move"), t("The skill leaves its old place.")],
};

/** fx follows no links in its own folder, and an update can move the folder of a plugin. */
function ways(from: Entry, agent: AgentId): Way[] {
  const all: Way[] = [];
  if (agent !== "fx" && from.scope.kind === "user") all.push("link");
  all.push("copy");
  if (!from.locked) all.push("move");
  return all;
}

/** A copy of your own skill that several agents can get at once, or why there is none. */
type Captured = { document: Document } | { why: string } | null;

/** Only your own skills on this Mac can be read as one document, and only one version of it. */
function useCapture(skill: Skill, wanted: boolean, versions: number): Captured {
  const { api, destination } = useMachine();
  const [captured, setCaptured] = useState<Captured>(null);
  useEffect(() => {
    if (!wanted) return;
    if (destination) return setCaptured({ why: t("Over SSH, give it to one agent at a time.") });
    if (versions > 1) return setCaptured({ why: t("This skill has different versions here. Use one copy everywhere first, or give it to one agent at a time.") });
    let live = true;
    (async (): Promise<Captured> => {
      const { files } = await api.library<Inventory>({ op: "inventory" });
      const info = files.find((f) => f.file.kind === "skill" && f.file.name === skill.name);
      if (!info?.digest || info.protected) {
        return { why: oneAtATime(info?.protected) };
      }
      return { document: await api.library<Document>({ op: "capture", file: info.file, digest: info.digest }) };
    })().then(
      (found) => live && setCaptured(found),
      (error) => live && setCaptured({ why: oneAtATime(String(error)) }),
    );
    return () => {
      live = false;
    };
  }, [api, destination, skill.name, wanted, versions]);
  return captured;
}

/** Shows what changes on disk before anything does. */
export function ChangeDialog(props: Data & { skill: Skill; wish: Wish; close(): void }) {
  const { api } = useMachine();
  const { skill, wish, home, changes, close, scan, intent } = props;
  const row = intent.comparison.skills.find((r) => r.name === skill.name);
  const held = row ? heldOf(row) : null;
  const dialog = useRef<HTMLDialogElement>(null);
  const agents = receivers(skill);
  const versions = useMemo(() => {
    const ids = new Set(skill.cells.flatMap((c) => c.entries.filter(isSource).flatMap((e) => e.copy ?? [])));
    return new Set(scan.copies.filter((c) => ids.has(c.id)).map((c) => c.hash)).size;
  }, [scan, skill]);
  const captured = useCapture(skill, wish.do === "add" && !wish.from && agents.length > 1, versions);
  const document = captured && "document" in captured ? captured.document : null;
  const sources = [
    ...new Map(
      skill.cells
        .flatMap((c) => c.entries)
        .filter((e) => e.copy && isSource(e))
        .sort((a, b) => rank(a) - rank(b))
        .map((e) => [e.copy, e]),
    ).values(),
  ];
  const [agent, setAgent] = useState(wish.do === "add" ? (wish.agent ?? agents[0]) : undefined);
  const [several, setSeveral] = useState<AgentId[]>(() => (wish.do === "add" && (wish.agent ?? agents[0]) ? [(wish.agent ?? agents[0])!] : []));
  // With two agents or more, each gets its own copy of the document.
  const many = !!document && several.length > 1;
  const install: Install | null = many ? { document, agents: several } : null;
  const installLook = useLook(install && several.join(), () => api.previewInstall(install!));
  const pick = (chosen: AgentId[]) => {
    setSeveral(chosen);
    if (chosen.length === 1) setAgent(chosen[0]);
  };
  const [from, setFrom] = useState(wish.from && (wish.do !== "add" || isSource(wish.from)) ? wish.from : sources[0]);
  const [chosen, setWay] = useState<Way | null>(null);
  const open = from && agent ? ways(from, agent) : [];
  const way = chosen && open.includes(chosen) ? chosen : open[0];

  const action: Action | null = !from || many || (document && several.length === 0)
    ? null
    : wish.do === "delete"
      ? { do: "delete", skill: skill.name, path: from.path }
      : wish.do === "sync"
        ? { do: "sync", skill: skill.name, from: from.path }
        : agent && way
          ? { do: "add", skill: skill.name, agent, from: from.path, way }
          : null;
  const [actionLook, setLook] = useState<Look>(null);
  useEffect(() => {
    if (!action) return setLook(null);
    let current = true;
    setLook(null);
    api.preview(action).then(
      (preview) => current && setLook({ preview }),
      (error) => current && setLook({ error: plain(String(error)) }),
    );
    return () => {
      current = false;
    };
  }, [api, JSON.stringify(action)]);

  const look = many ? installLook : actionLook;
  const preview = look && "preview" in look ? look.preview : null;
  const waiting =
    wish.do !== "add"
      ? null
      : !from
        ? t("There is no copy of this skill to start from.")
        : !agent
          ? t("No other agent can take a copy.")
          : document && several.length === 0
            ? t("Choose at least one agent.")
            : null;
  const note = changes.busy
    ? t("Applying…")
    : waiting
      ? t("Nothing will change.")
      : look === null
        ? t("Checking the files…")
        : "error" in look
          ? t("Nothing has changed.")
          : many
            ? t("One undo takes back every copy.")
            : t("You can undo this.");
  return (
    <Dialog
      frame={dialog}
      onClose={close}
      tile={<SkillTile name={skill.name} size="lg" />}
      title={
        wish.do === "delete"
          ? t("Delete {name}", { name: skill.name })
          : wish.do === "sync"
            ? t("Use one copy of {name} everywhere", { name: skill.name })
            : agents.length > 1
              ? t("Give {name} to more agents", { name: skill.name })
              : t("Give {name} to another agent", { name: skill.name })
      }
      note={note}
      destructive={wish.do === "delete"}
      confirm={wish.do === "delete" ? t("Delete") : wish.do === "sync" ? t("Sync") : many ? t("Copy to {count} agents", { count: several.length }) : way ? WAYS[way][0] : t("Add")}
      onConfirm={
        preview && !changes.busy && (action || install)
          ? () => {
              if (install) void changes.perform(() => api.install(install, preview.stamp));
              else if (action) void changes.make(action, preview.stamp);
              dialog.current?.close();
            }
          : null
      }
    >
      {wish.do === "sync" && (
        <p className="mt-1 max-w-[58ch] text-[13px] leading-5 text-soft">
          {rich("The other copies become links to {path}, so a change to it reaches every agent.", {
            path: <Message>{`\`${short(wish.from.path, home)}\``}</Message>,
          })}
        </p>
      )}
      {wish.do === "sync" && held && (
        <p className="mt-2 flex max-w-[58ch] items-start gap-2 text-[13px] leading-5 text-limited">
          <Icon name="warning" className="mt-0.5 size-3.5 shrink-0" />
          <span>{heldWarning(held)}</span>
        </p>
      )}
      {wish.do === "add" && (
        <div className="mt-1 grid gap-4">
          {document && (
            <div className="@container">
              <AgentPicker
                agents={skill.cells.map((c) => c.agent)}
                having={skill.cells.filter((c) => !canGet(c)).map((c) => c.agent)}
                chosen={several}
                onChange={pick}
              />
              <p className="mt-2 text-[13px] leading-[18px] text-soft">
                {many
                  ? t("{agents} each get a copy of their own.", { agents: list(several.map((id) => AGENT[id])) })
                  : t("Choose more than one to give each its own copy at once.")}
              </p>
            </div>
          )}
          {!document && wish.do === "add" && !wish.from && agents.length > 1 && (
            <p className="flex items-start gap-2 text-[13px] leading-[18px] text-soft">
              <Icon name={captured ? "info" : "reload"} className={`mt-px size-3.5 shrink-0 ${captured ? "" : "spin-slow"}`} />
              {captured && "why" in captured ? captured.why : t("Checking whether it can go to several agents at once…")}
            </p>
          )}
          {!document && from && agents.length > 0 && (
            <div className="grid gap-1.5">
              <label htmlFor="change-agent" className="text-[12px] leading-4 font-medium text-soft">
                {t("Agent")}
              </label>
              <select
                id="change-agent"
                value={agent ?? ""}
                onChange={(e) => setAgent(e.target.value as AgentId)}
                className="field-control w-full"
              >
                {agents.map((id) => (
                  <option key={id} value={id}>
                    {AGENT[id]}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!many && !wish.from && sources.length > 1 && (
            <div className="grid gap-1.5">
              <label htmlFor="change-from" className="text-[12px] leading-4 font-medium text-soft">
                {t("From")}
              </label>
              <select
                id="change-from"
                value={from?.path ?? ""}
                onChange={(e) => setFrom(sources.find((s) => s.path === e.target.value))}
                className="field-control w-full"
              >
                {sources.map((entry) => (
                  <option key={entry.path} value={entry.path}>
                    {short(entry.path, home)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {!many && open.length > 0 && (
            <div className="grid gap-1.5">
              <span id="change-way" className="text-[12px] leading-4 font-medium text-soft">
                {t("How")}
              </span>
              <div role="radiogroup" aria-labelledby="change-way" className="grid gap-1 rounded-[11px] bg-field p-1">
                {open.map((each) => {
                  const on = each === way;
                  return (
                    <label
                      key={each}
                      className={`flex cursor-pointer items-start gap-3 rounded-[8px] px-3 py-2.5 transition-[background-color,box-shadow] duration-100 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent ${
                        on ? "lifted" : "hover:bg-hover"
                      }`}
                    >
                      <input
                        type="radio"
                        name="way"
                        checked={on}
                        onChange={() => setWay(each)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-100 ${
                          on ? "border-action bg-action" : "border-edge bg-ground"
                        }`}
                      >
                        {on && <span className="size-1.5 rounded-full bg-white" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[13px] leading-5 font-medium text-ink">{WAYS[each][0]}</span>
                        <span className="mt-0.5 block text-[12px] leading-[17px] text-soft">{WAYS[each][1]}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      <Part>{t("What changes")}</Part>
      {waiting ? (
        <p className="text-[13px] leading-5 text-soft">{waiting}</p>
      ) : (
        <PreviewBox look={look} home={home} brief={many} />
      )}
    </Dialog>
  );
}

/** Your own loaded copy is the best one to start from. */
function rank(entry: Entry): number {
  return (isLoaded(entry) ? 0 : 2) + (entry.scope.kind === "user" ? 0 : 1);
}

export function Select(props: { id: string; value: string; onChange(value: string): void; children: ReactNode }) {
  return (
    <select
      id={props.id}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      className="field-control max-w-full justify-self-start"
    >
      {props.children}
    </select>
  );
}
