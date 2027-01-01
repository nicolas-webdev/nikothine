import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { useMachine } from "../api";
import { address } from "../machines";
import { backendText, rich, t } from "../i18n";
import type { Data } from "../app";
import { type OneFile, alsoReadBy, budgetLimit, budgetReport, byFile, sessionTokens, weight } from "../instruction-files";
import { Logo, Logos } from "../parts";
import { type Route, link } from "../route";
import { useStored } from "../stored";
import type { AgentId, AgentInstructions, Finding, InstructionFile } from "../types";
import { AgentTile, IconTile } from "../tile";
import { Badge, Button, Icon, Mark, Message, Notice, Path, Segmented, Skeleton, Title, reveal } from "../ui";
import { AGENT, list, number, offReason, ownerName, plural, short } from "../words";
import { storage } from "../storage";

const VIEWS = ["agent", "file"] as const;
type View = (typeof VIEWS)[number];

export function InstructionsScreen(props: Data & { route: Route }) {
  const { home, scan } = props;
  const { api, destination, session } = useMachine();
  const [choosing, setChoosing] = useState(false);
  const [path, setPath] = useState("");
  const source = destination ? String(session) : null;
  const folder = props.route.query.get("source") === source ? props.route.query.get("folder") : null;
  const [found, setFound] = useState<Data["instructions"] | { error: string }>(null);
  useEffect(() => {
    if (!folder) return;
    let current = true;
    setFound(null);
    api.instructions(folder).then(
      (answer) => current && setFound(answer),
      (error) => current && setFound({ error: String(error) }),
    );
    return () => {
      current = false;
    };
  }, [api, folder, scan]);
  const shown = folder ? found : props.instructions;
  const data = shown && "agents" in shown ? shown : null;
  const agents = data?.agents ?? [];
  const files = agents.flatMap((a) => a.files);
  const maximum = Math.max(1, ...agents.map((a) => a.tokens), ...files.map((f) => f.tokens));
  const most = agents.reduce<AgentInstructions | null>((top, a) => (!top || a.tokens > top.tokens ? a : top), null);
  const [view, setView] = useStored<View>("instructions-view", VIEWS, "agent");
  const also = alsoReadBy(agents);
  const unique = byFile(agents);
  const shared = unique.filter((one) => one.readers.length > 1).length;
  const choose = async () => {
    if (destination) {
      setPath(folder ?? "");
      setChoosing(true);
      return;
    }
    const chosen = await api.chooseFolder();
    if (chosen) location.hash = link(["instructions"], { folder: chosen });
  };
  const submit = (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    const wanted = path.trim();
    if (!wanted) return;
    location.hash = link(["instructions"], { folder: wanted, source });
    setChoosing(false);
  };
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <Title
        about={
          folder ? (
            rich("What each agent reads in {folder}, in order. A project’s own files come on top of those that every project gets.", { folder: <Path>{short(folder, home)}</Path> })
          ) : (
            t("The notes, such as AGENTS.md, that each agent reads before you type.")
          )
        }
        aside={
          <>
            {folder && <Button onClick={() => (location.hash = link(["instructions"]))}>{t("Show every project")}</Button>}
            <Button main icon="folder" onClick={() => void choose()}>
              {t("Choose a project…")}
            </Button>
          </>
        }
      >
        {t("Instructions")}
      </Title>
      {choosing && destination && (
        <form onSubmit={submit} className="panel mb-5 p-4">
          <div className="flex flex-wrap items-end gap-2.5">
            <label className="min-w-[12rem] flex-1">
              <span className="mb-1.5 block text-[12px] leading-4 font-medium">{t("Project folder on {machine}", { machine: address(destination) })}</span>
              <input
                type="text"
                name="folder"
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={path}
                onChange={(event) => setPath(event.target.value)}
                placeholder="~/Projects/…"
                className="field-control w-full"
              />
            </label>
            <Button onClick={() => setChoosing(false)}>{t("Cancel")}</Button>
            <Button main disabled={!path.trim()} onClick={() => submit()}>
              {t("Read folder")}
            </Button>
          </div>
        </form>
      )}
      {data && data.agents.length > 0 && (
        <>
          <Costs />
          <Budgets agents={agents} home={home} host={destination ? address(destination) : "This Mac"} />
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-64 text-[13px] leading-5">
              {most && most.tokens > 0 ? (
                <>
                  {rich("{agent} reads the most: {tokens} before you type.", {
                    agent: AGENT[most.agent],
                    tokens: <b className="font-semibold tabular-nums">{plural(most.tokens, "token")}</b>,
                  })}{" "}
                </>
              ) : <>{t("No agent reads an instruction file in every session.")} </>}
              <span className="text-soft">
                {shared === 0
                  ? t("{files}, none shared.", { files: plural(unique.length, "file") })
                  : t("{files}, {count} shared by several agents.", { files: plural(unique.length, "file"), count: number(shared) })}
              </span>
            </p>
            <Segmented<View> label={t("Group")} value={view} options={{ agent: t("By agent"), file: t("By file") }} onChange={setView} />
          </div>
          {view === "agent" && data.agents.length > 1 && (
            <nav aria-label={t("Jump to an agent")} className="mb-5 flex flex-wrap gap-1.5">
              {data.agents.map((a) => (
                <button
                  key={a.agent}
                  type="button"
                  onClick={() => reveal(`reads-${a.agent}`)}
                  className="inline-flex h-7 items-center gap-1.5 rounded-full bg-field px-2.5 text-[12px] text-soft transition-colors hover:bg-chosen hover:text-ink"
                >
                  <Logo id={a.agent} className="size-3.5 text-[13px]" />
                  {AGENT[a.agent]}
                  <span className="tabular-nums">{number(a.tokens)}</span>
                </button>
              ))}
            </nav>
          )}
        </>
      )}
      {shown === null && folder && <Skeleton lines={8} />}
      {shown === null && !folder && (
        <Notice
          title={t("The instruction files could not be read")}
          action={<Button onClick={() => void choose()}>{t("Choose a project…")}</Button>}
        >
          {t("nikothine could not read what each agent reads in every project. Choose a project to read its own files.")}
        </Notice>
      )}
      {shown && "error" in shown && (
        <Notice
          title={t("This folder could not be read")}
          action={
            <>
              {folder && <Button onClick={() => (location.hash = link(["instructions"]))}>{t("Show every project")}</Button>}
              <Button main onClick={() => void choose()}>
                {t("Choose another")}
              </Button>
            </>
          }
        >
          {shown.error.endsWith(".") ? backendText(shown.error) : t("{note}.", { note: backendText(shown.error) })}
        </Notice>
      )}
      {data && data.agents.length === 0 && (
        <Notice title={t("No agents to show")}>{t("nikothine found no agents whose instruction files it could read.")}</Notice>
      )}
      {data && data.agents.length > 0 && (
        <>
          <ProjectFindings findings={data.project} />
          {view === "agent" ? (
            data.agents.map((agent) => (
              <AgentFiles key={agent.agent} agent={agent} home={home} files={files} maximum={maximum} folder={folder} also={also} />
            ))
          ) : (
            <FileList all={unique} home={home} maximum={maximum} />
          )}
        </>
      )}
    </div>
  );
}

function Budgets({ agents, host, home }: { agents: AgentInstructions[]; host: string; home: string }) {
  return (
    <section className="panel mb-4 px-4 py-3 text-[13px]" aria-label={t("Instruction budgets")}>
      <h2 className="font-semibold">{t("Instruction budgets")}</h2>
      <p className="mt-0.5 mb-2 text-[12px] text-soft">{t("Set a warning for each agent on {host}. Budgets count instructions read in every session, including the selected project. Agent settings stay unchanged.", {
        // The stored budgets are keyed by the English name.
        host: host === "This Mac" ? t("This Mac") : host,
      })}</p>
      <div className="divide-y divide-rule">
        {agents.map(agent => {
          const storageKey = JSON.stringify(["instruction-budget", host, agent.agent]);
          return <Budget key={storageKey} storageKey={storageKey} agent={agent} home={home} />;
        })}
      </div>
    </section>
  );
}

function Budget({ storageKey, agent, home }: { storageKey: string; agent: AgentInstructions; home: string }) {
  const [limit, setLimit] = useState(() => budgetLimit(storage.getItem(storageKey) ?? ""));
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const { over, largest } = budgetReport(agent, limit);
  const save = () => {
    if (draft === null) return;
    const next = budgetLimit(draft);
    if (draft && !next) return;
    try {
      if (next) storage.setItem(storageKey, String(next));
      else storage.removeItem(storageKey);
      setLimit(next);
      setDraft(null);
      setError(false);
    } catch { setError(true); }
  };
  const name = AGENT[agent.agent];
  return (
    <div className="py-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Logo id={agent.agent} className="size-4" />
        <span className="mr-auto font-medium">{name}</span>
        <span className="text-soft tabular-nums">{t("{count} tokens", { count: limit ? `${number(agent.tokens)} / ${number(limit)}` : number(agent.tokens) })}</span>
        {over > 0 && <Badge tone="limited">{t("{count} over budget", { count: number(over) })}</Badge>}
        {draft === null ? (
          <Button size="sm" variant="ghost" label={t(limit ? "Edit budget for {name}" : "Set budget for {name}", { name })}
            onClick={() => setDraft(limit?.toString() ?? "")}>{limit ? t("Edit budget") : t("Set budget")}</Button>
        ) : (
          <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); save(); }}>
            <input autoFocus className="field-control h-7 w-28" inputMode="numeric" aria-label={t("{name} token budget", { name })}
              placeholder={t("No limit")} value={draft} onChange={event => setDraft(event.target.value)} />
            <Button size="sm" onClick={() => { setDraft(null); setError(false); }}>{t("Cancel")}</Button>
            <Button size="sm" main disabled={!!draft && !budgetLimit(draft)} onClick={save}>{draft ? t("Save") : t("Clear")}</Button>
            {draft && !budgetLimit(draft) && <span role="alert">{t("Enter a positive whole number.")}</span>}
            {error && <span role="alert">{t("Could not save this budget.")}</span>}
          </form>
        )}
      </div>
      {over > 0 && largest && (
        <p role="status" className="mt-1 text-[12px] text-limited [overflow-wrap:anywhere]">
          {rich("Trim {tokens} to meet this budget. Start with {path} ({size}).", {
            tokens: plural(over, "token"),
            path: <Path>{short(largest.path, home)}</Path>,
            size: plural(largest.tokens, "token"),
          })}
          {" "}{largest.owner.kind === "unknown" ? t("Move occasional tasks into an on-demand skill.") : t("Review its source in {owner} before editing.", { owner: ownerName(largest.owner) })}
        </p>
      )}
    </div>
  );
}

function ProjectFindings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null;
  return (
    <section
      aria-label={t("Project findings")}
      className="panel mb-5 flex items-start gap-3 px-4 py-3.5"
    >
      <IconTile icon="warning" tone="amber" />
      <div className="min-w-0 flex-1">
        <h2 className="text-[15px] leading-5 font-semibold text-limited">{plural(findings.length, "project finding")}</h2>
        <ul className="mt-1 space-y-1 text-[13px] leading-5">
          {findings.map((finding, i) => (
            <li key={`${finding.rule}-${i}`}>
              <Message>{backendText(finding.message)}</Message>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** What costs tokens, and what a shared file means. */
function Costs() {
  const items: [mark: ReactNode, title: string, text: string][] = [
    [<Mark state="green" className="size-2.5" />, t("Every session"), t("The agent reads the file before you type, so its tokens are always spent.")],
    [<Icon name="clock" className="size-3.5" />, t("Only when it applies"), t("The agent sees a short description, and reads the rest when it needs it.")],
    [<Mark state="gray" className="size-2.5" />, t("Off"), t("The agent skips the file. It costs nothing.")],
  ];
  return (
    <section aria-label={t("What costs tokens")} className="mb-4 grid gap-x-5 gap-y-2.5 panel px-4 py-3.5 @min-[460px]:grid-cols-2 @min-[820px]:grid-cols-4">
      {items.map(([mark, title, text]) => (
        <p key={title} className="text-[12px] leading-[17px] text-soft">
          <span className="mb-0.5 flex items-center gap-1.5 text-[13px] leading-5 font-semibold text-ink">
            {mark}
            {title}
          </span>
          {text}
        </p>
      ))}
      <p className="text-[13px] leading-[18px] text-soft">
        <span className="mb-0.5 flex items-center gap-1.5 text-[13px] leading-5 font-semibold text-ink">
          <Icon name="users" className="size-3.5" />
          {t("Shared")}
        </span>
        {t("Several agents read the same file. A change there reaches all of them. Tokens are rough: one for every four bytes.")}
      </p>
    </section>
  );
}

function FileList({ all, home, maximum }: { all: OneFile[]; home: string; maximum: number }) {
  return (
    <ul className="card mb-8">
      {all.map(({ target, path, file, readers, off }) => (
        <li key={target} className="px-3.5 py-2.5 [contain-intrinsic-size:auto_64px] [content-visibility:auto]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
            <span className={`min-w-0 flex-1 text-[13px] leading-5 [overflow-wrap:anywhere] ${readers.length ? "font-medium" : "text-soft"}`}>
              <Path>{short(target === path ? path : target, home)}</Path>
            </span>
            <span className="flex shrink-0 items-center gap-2 text-[12px] leading-5 text-soft">
              <span aria-hidden className="hidden h-1 w-14 overflow-hidden rounded-full bg-chosen @min-[600px]:block">
                <span className="block h-full rounded-full bg-soft/70" style={{ width: (100 * sessionTokens(file) / maximum) + "%" }} />
              </span>
              <span className="text-right whitespace-nowrap tabular-nums">{plural(file.tokens, "token")}</span>
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-4 text-soft">
            {readers.length > 0 && <Logos agents={readers} />}
            <span>
              {readers.length === 0 ? t("No agent reads it") : t("Read by {agents}", { agents: list(readers.map((a) => AGENT[a])) })}
              {off.length > 0 && t(". Off in {agents}", { agents: list(off.map((a) => AGENT[a])) })}
            </span>
            {readers.length > 1 && <Badge tone="accent">{t("Shared")}</Badge>}
            <Badge>{file.reach === "every_project" ? t("Every project") : t("This project")}</Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}

function AgentFiles({ agent, home, files, maximum, folder, also }: {
  agent: AgentInstructions;
  home: string;
  files: InstructionFile[];
  maximum: number;
  folder: string | null;
  also: Map<string, AgentId[]>;
}) {
  return (
    <section id={`reads-${agent.agent}`} className="mb-8 scroll-mt-4">
      <div className="mb-3 flex items-center gap-3">
        <AgentTile id={agent.agent} />
        <h2 className="min-w-0 flex-1 truncate text-[17px] leading-6 font-semibold tracking-[-0.01em]">
          <a href={link(["agents", agent.agent])} className="hover:underline">{AGENT[agent.agent]}</a>
        </h2>
        <span className="shrink-0 text-[12px] leading-4 text-soft">
          {rich("{count} tokens in every session", {
            count: (
              <span className={`text-[17px] font-semibold tabular-nums ${agent.tokens > 0 ? "text-ink" : "text-soft"}`}>
                {number(agent.tokens)}
              </span>
            ),
          })}
        </span>
      </div>
      {agent.files.length === 0 ? (
        <p className="card flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-3 text-[13px] leading-[18px] text-soft">
          <Icon name="file" className="size-4" />
          <span className="min-w-0 flex-1">{t("It reads no instruction file here, so it starts every session without your rules.")}</span>
          {!folder && <a href={link(["library"])} className="font-medium text-accent hover:underline">{t("Write shared rules in Library")}</a>}
        </p>
      ) : (
        <>
          <div aria-hidden className="mb-2.5 h-1 overflow-hidden rounded-full bg-rule">
            <div className="h-full rounded-full bg-accent" style={{ width: (100 * agent.tokens / maximum) + "%" }} />
          </div>
          <ol className="card">
            {agent.files.map((file) => (
              <li key={file.path} className={`relative py-2.5 pr-3.5 ${file.imported_by ? "pl-8" : "pl-3.5"}`}>
                {file.imported_by && (
                  <span
                    aria-hidden
                    className="absolute top-0 left-3.5 h-5 w-3.5 rounded-bl-[6px] border-b border-l border-edge"
                  />
                )}
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
                  <span
                    className={`min-w-0 flex-1 text-[13px] leading-5 [overflow-wrap:anywhere] ${
                      file.load.state === "off" ? "text-soft" : "font-medium text-ink"
                    }`}
                  >
                    <Path>{short(file.path, home)}</Path>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-[12px] leading-5 text-soft">
                    <span aria-hidden className="hidden h-1 w-14 overflow-hidden rounded-full bg-chosen @min-[600px]:block">
                      <span
                        className="block h-full rounded-full bg-soft/70"
                        style={{ width: (100 * sessionTokens(file) / maximum) + "%" }}
                      />
                    </span>
                    <span className="flex items-center gap-1.5 text-right whitespace-nowrap tabular-nums">
                      {file.on_demand && file.load.state !== "off" ? (
                        <Icon name="clock" className="size-3" />
                      ) : (
                        <Mark state={file.load.state === "off" ? "gray" : "green"} className="size-2" />
                      )}
                      {weight(file)}
                    </span>
                  </span>
                </div>
                {file.imported_by && (
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                    {rich("Brought in by an import line in {path}", { path: <Path>{short(file.imported_by, home)}</Path> })}
                  </p>
                )}
                {file.target !== file.path && (
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
                    {rich("A link to {path}", { path: <Path>{short(file.target, home)}</Path> })}
                  </p>
                )}
                {(also.get(`${agent.agent}:${file.path}`)?.length ?? 0) > 0 && (
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[13px] leading-[18px] text-soft">
                    <Badge tone="accent">{t("Shared")}</Badge>
                    {t("Also read by {agents}", { agents: list(also.get(`${agent.agent}:${file.path}`)!.map((a) => AGENT[a])) })}
                  </p>
                )}
                {file.owner.kind !== "unknown" && (
                  <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{t("Managed by {owner}. An edit here can be lost at its next update.", { owner: ownerName(file.owner) })}</p>
                )}
                {file.copy_of && (
                  <p className="mt-0.5 text-[12px] leading-4 text-limited">
                    {rich("Looks like a copy of {path}, and the two differ.", { path: <Path>{short(file.copy_of, home)}</Path> })}
                  </p>
                )}
                {file.load.state === "off" && (
                  <p className="mt-1 flex items-start gap-1.5 text-[13px] leading-[18px] text-soft">
                    <Mark state="gray" className="mt-0.5 size-2.5" />
                    <span>
                      {rich("Off: {reason}", { reason: <Message>{offReason(file.load.reason, home)}</Message> })}
                    </span>
                  </p>
                )}
                <Document key={file.digest} file={file} files={files} folder={folder} />
                <Findings findings={file.findings} />
              </li>
            ))}
          </ol>
        </>
      )}
      <Findings findings={agent.findings} />
    </section>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null;
  return (
    <ul className="mt-2 space-y-1">
      {findings.map((finding, i) => (
        <li key={`${finding.rule}-${i}`} className="flex items-start gap-1.5 text-[13px] leading-5 text-limited">
          <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
          <Message>{backendText(finding.message)}</Message>
        </li>
      ))}
    </ul>
  );
}

function Document({ file, files, folder }: {
  file: InstructionFile;
  files: InstructionFile[];
  folder: string | null;
}) {
  const { api } = useMachine();
  const [body, setBody] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const panel = useId();
  const name = file.path.split("/").pop() ?? file.path;
  if (!file.digest) return null;
  const hasIdenticalCopy = files.some(
    (other) => other.target !== file.target && other.digest === file.digest &&
      other.path.split("/").pop() === name && other.reach === file.reach,
  );
  const read = () => {
    setFailed(false);
    api.instructionText(folder, file.path, file.digest).then(setBody, () => setFailed(true));
  };
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next) setCopied(null);
    else if (body === null) read();
  };
  const loading = open && body === null && !failed;
  const copy = () => {
    if (body === null) return;
    navigator.clipboard.writeText(body).then(
      () => setCopied("copied"),
      () => setCopied("failed"),
    );
  };
  const label = loading ? t("Reading…") : open ? t("Hide") : t("Read file");
  return (
    <>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {hasIdenticalCopy && <Badge tone="neutral">{t("Identical copies")}</Badge>}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panel}
          aria-label={t("{label} {name}", { label, name })}
          onClick={toggle}
          className="-my-1 ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-control px-2 text-[12px] leading-4 font-medium text-accent transition-colors duration-100 hover:bg-added"
        >
          {label}
          <Icon
            name={loading ? "reload" : "down"}
            className={
              loading
                ? "spin-slow size-3.5"
                : `size-3.5 motion-safe:transition-transform motion-safe:duration-150 ${open ? "rotate-180" : ""}`
            }
          />
        </button>
      </div>
      <div id={panel} hidden={!open} className="mt-2 overflow-hidden rounded-[10px] border border-rule bg-side">
        {failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-x-2.5 gap-y-2 px-3 py-2.5 text-[12px] leading-4 text-blocked">
            <Icon name="warning" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">{t("Could not open this document. Refresh or update the desktop helper.")}</span>
            <Button size="sm" variant="ghost" onClick={read}>
              {t("Try again")}
            </Button>
          </div>
        ) : body === null ? (
          <p role="status" className="flex items-center gap-2 px-3 py-2.5 text-[12px] leading-4 text-soft">
            <Icon name="reload" className="spin-slow size-3.5" />
            {t("Reading the file…")}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 border-b border-rule py-1 pr-1.5 pl-3">
              <span className="text-[12px] leading-4 text-soft">{t("Contents")}</span>
              <button
                type="button"
                aria-label={t("Copy the text of {name}", { name })}
                onClick={copy}
                className={`inline-flex h-7 items-center gap-1.5 rounded-control px-2 text-[12px] leading-4 font-medium transition-colors duration-100 ${
                  copied === "failed"
                    ? "text-blocked"
                    : copied === "copied"
                      ? "text-loaded"
                      : "text-soft hover:bg-hover hover:text-ink"
                }`}
              >
                <Icon name={copied === "copied" ? "check" : "copy"} className="size-3.5" />
                {copied === "copied" ? t("Copied") : copied === "failed" ? t("Could not copy") : t("Copy")}
              </button>
            </div>
            <pre className="max-h-80 overflow-auto overscroll-contain p-3 text-[12px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
              {body}
            </pre>
          </>
        )}
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {copied === "copied" ? t("Copied to the clipboard") : copied === "failed" ? t("Could not copy to the clipboard") : ""}
      </span>
    </>
  );
}
