import { installLink } from "./install-link";
import { SkillTile } from "./tile";
import { useEffect, useRef, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { Dialog, Part } from "./dialog";
import { agentsWithSkill, engineError, skillCommand } from "./discover";
import { holding, itemKey, savePreference } from "./library";
import { address } from "./machines";
import { Copy } from "./open-agent";
import { AgentPicker, Failed, PreviewBox, Warnings, period, useLook } from "./preview";
import type { AgentId, Document, Edition, Warning } from "./types";
import { Badge, Button, Icon } from "./ui";
import { plural } from "./words";
import { t } from "./i18n";

/** Without a path, the repository has to be asked for it. */
export type SkillSource = { repo: string; path: string | null; name: string; commit?: string };

type Read = { document: Document; warnings: Warning[] } | { error: string } | null;

/** The agents of your last choice are the likely ones for the next. */
const LAST = "last-agents";
export function lastAgents(all: AgentId[]): AgentId[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(LAST) ?? "null");
    if (Array.isArray(kept)) return all.filter((id) => kept.includes(id));
  } catch { /* An old value. */ }
  return all.slice(0, 1);
}
export const keepAgents = (chosen: AgentId[]) => localStorage.setItem(LAST, JSON.stringify(chosen));

function description(text: string): string {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const found = /^description:[ \t]*(?:[>|][+-]?[ \t]*\r?\n((?:[ \t]+.*(?:\r?\n|$))+)|(.*))$/m.exec(header);
  return (found?.[1] ?? found?.[2] ?? "").replace(/\s+/g, " ").trim().replace(/^(["'])(.*)\1$/, "$2");
}

export function InstallDialog(props: { data: Data; source: SkillSource; find(source: SkillSource): Promise<string>; close(): void }) {
  const { api, destination } = useMachine();
  const { data, source, close } = props;
  const frame = useRef<HTMLDialogElement>(null);
  const [read, setRead] = useState<Read>(null);
  const [tries, again] = useState(0);
  const [file, setFile] = useState("SKILL.md");
  const agents = data.scan.agents.map((a) => a.id);
  const [chosen, choose] = useState<AgentId[]>(() => {
    const having = agentsWithSkill(data.scan, source.name);
    return lastAgents(agents).filter((id) => !having.includes(id));
  });
  const [keep, setKeep] = useState(true);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    let live = true;
    setRead(null);
    (async () => {
      const path = await props.find(source);
      const document = await api.library<Document>(source.commit
        ? { op: "fetch_pinned", repo: source.repo, path, commit: source.commit }
        : { op: "fetch", repo: source.repo, path });
      if (source.commit && (document.upstream?.commit !== source.commit || document.upstream.repo !== source.repo || document.upstream.path !== path)) {
        throw new Error(t("The returned revision differs from the shared link"));
      }
      const warnings = await api.library<Warning[]>({ op: "audit", document });
      return { document, warnings };
    })().then((found) => live && setRead(found), (error) => live && setRead({ error: engineError(error) }));
    return () => { live = false; };
  }, [api, source.repo, source.path, source.name, source.commit, tries]);

  const document = read && "document" in read ? read.document : null;
  const actualName = document?.item.kind === "skill" ? document.item.name : source.name;
  const share = document?.upstream && installLink(document.upstream);
  const warnings = read && "warnings" in read ? read.warnings : [];
  const danger = warnings.some((w) => w.risk === "danger");
  const install = document && chosen.length ? { document, agents: chosen } : null;
  const look = useLook(install && `${document?.upstream?.commit}:${chosen.join()}`, () => api.previewInstall(install!));
  const preview = look && "preview" in look ? look.preview : null;
  const files = document ? Object.keys(document.files).sort((a, b) => Number(b === "SKILL.md") - Number(a === "SKILL.md") || a.localeCompare(b)) : [];
  const about = document ? description(document.files["SKILL.md"] ?? "") : "";

  const confirm = () => {
    if (!install || !preview || !document) return;
    keepAgents(chosen);
    void data.changes.perform(async () => {
      const receipt = await api.install(install, preview.stamp);
      if (keep) {
        // The skill is installed either way, so a problem here must not look like a failed install.
        await (async () => {
          const named = (e: Edition) => itemKey(e.item).toLowerCase() === itemKey(document.item).toLowerCase();
          const had = (await api.library<Edition[]>({ op: "list" })).find(named);
          const entry = had ?? (await api.library<Edition[]>({ op: "save", document, previous: null })).find(named);
          if (!entry) return;
          const follow = had ? holding(had, chosen, await api.checkLibrary(chosen.map((agent) => ({ item: had.item, agent })))) : chosen;
          const host = destination ? address(destination) : "This Mac";
          for (const agent of follow) savePreference(host, { item: entry.item, agent }, { mode: "assigned", baseline: entry.digest });
        })().catch(() => {});
      }
      return receipt;
    });
    frame.current?.close();
  };

  return (
    <Dialog
      frame={frame}
      wide
      tile={<SkillTile name={source.name} size="lg" />}
      title={actualName}
      onClose={close}
      confirm={chosen.length > 1 ? t("Install in {count} agents", { count: chosen.length }) : t("Install")}
      note={data.changes.busy ? t("Another change is being made…") : !document ? t("Nothing has changed.") : !chosen.length ? t("Choose at least one agent.") : danger && !sure ? t("Confirm that you read the risks.") : t("You can undo this.")}
      onConfirm={preview && !data.changes.busy && (!danger || sure) ? confirm : null}
    >
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] leading-[18px] text-soft">
        <span className="font-mono">{source.repo}</span>
        {document?.upstream && <Badge>{t("Version {version}", { version: document.upstream.commit.slice(0, 7) })}</Badge>}
        {share && <Copy text={share} size="sm" icon="share" title={t("Share the repository, folder and exact revision")}>{t("Copy install link")}</Copy>}
        {document && <Badge>{plural(files.length, "file")}</Badge>}
        {!destination && (
          <button type="button" onClick={() => void api.openGitHub(source.repo)} className="font-medium text-accent hover:underline">{t("Open on GitHub")}</button>
        )}
      </p>
      {read === null && (
        <div role="status" className="mt-4 space-y-2.5">
          <p className="flex items-center gap-2 text-[12px] text-soft"><Icon name="reload" className="size-3.5 spin-slow" />{t("Reading the skill from GitHub…")}</p>
          <div aria-hidden className="skeleton-line h-3 w-4/5" />
          <div aria-hidden className="skeleton-line h-3 w-3/5" />
        </div>
      )}
      {read && "error" in read && (
        <div className="mt-4 space-y-3">
          <Failed>{`${read.error}${period(read.error)}`}</Failed>
          <p className="text-[13px] leading-[18px] text-soft">
            {source.commit ? t("Check access to the shared revision or ask for a new link.")
              : t("nikothine installs only skills that it can show you completely as text. For others, the author’s own command works in a terminal.")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button icon="reload" onClick={() => again((n) => n + 1)}>{t("Try again")}</Button>
            {!source.commit && <Copy text={skillCommand(source.repo, source.name)}>{t("Copy install command")}</Copy>}
          </div>
        </div>
      )}
      {document && (
        <>
          {about && <p className="mt-2.5 max-w-[72ch] cursor-text text-[13px] leading-5 select-text">{about}</p>}
          <Part>{t("Safety check")}</Part>
          <Warnings warnings={warnings} />
          <details className="group/files mt-4 overflow-hidden rounded-[12px] border border-rule">
            <summary className="flex min-h-10 list-none items-center gap-2.5 px-3.5 text-[13px] font-medium hover:bg-hover [&::-webkit-details-marker]:hidden">
              <Icon name="file" className="size-4 text-soft" />
              <span className="flex-1">{t("Read the skill")}</span>
              <Icon name="next" className="size-3.5 text-soft transition-transform group-open/files:rotate-90" />
            </summary>
            {files.length > 1 && (
              <div className="border-t border-rule p-2">
                <select aria-label={t("File")} value={file} onChange={(e) => setFile(e.target.value)} className="field-control w-full font-mono text-[12px]">
                  {files.map((name) => <option key={name}>{name}</option>)}
                </select>
              </div>
            )}
            <pre tabIndex={0} className="max-h-72 cursor-text overflow-auto border-t border-rule bg-side px-3.5 py-3 font-mono text-[12px] leading-[18px] whitespace-pre-wrap select-text [overflow-wrap:anywhere]">{document.files[file]}</pre>
          </details>
          <div className="@container mt-5">
            <AgentPicker agents={agents} chosen={chosen} having={agentsWithSkill(data.scan, actualName)} onChange={choose} />
          </div>
          {chosen.length > 0 && (
            <>
              <Part>{t("What changes")}</Part>
              <PreviewBox look={look} home={data.home} brief />
            </>
          )}
          <label className="mt-4 flex items-start gap-2.5 text-[13px] leading-5">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-1 accent-(--action)" />
            <span>
              {t("Keep in the Library")}
              <span className="block text-[12px] leading-4 text-soft">{t("Then you can check for updates and give it to other agents and machines.")}</span>
            </span>
          </label>
          {danger && (
            <label className="mt-3 flex items-start gap-2.5 text-[13px] leading-5 font-medium text-blocked">
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-1 accent-(--blocked)" />
              {t("I read the flagged lines and trust this skill")}
            </label>
          )}
        </>
      )}
    </Dialog>
  );
}
