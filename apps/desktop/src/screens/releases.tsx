import { FileProtection } from "./file-protection";
import { useState } from "react";
import { desktop, useMachine } from "../api";
import type { Agent, AgentId } from "../types";
import { channel, releases, type UpdateMode } from "../releases";
import { AgentTile } from "../tile";
import { Button } from "../ui";
import { backendText, rich, t } from "../i18n";

export function VersionLabel({ agent }: { agent: Agent }) {
  const tag = channel(agent.version);
  return <span className={tag ? "text-limited" : "text-soft"}>
    <span className="tabular-nums">{agent.version ?? t("version unknown")}</span>
    {tag && <strong className="font-semibold"> · {tag}</strong>}
  </span>;
}

type Status = { text: string; bad?: boolean };

export function Updates({ agents }: { agents: Agent[] }) {
  const { destination, api } = useMachine();
  const [mode, setMode] = useState<UpdateMode>("Update all");
  const [status, setStatus] = useState<Status | null>(null);
  const commands = releases[mode];
  const updating = mode === "Update all";
  // Updating in place is the default. Changing channels requires a fresh selection.
  const [choices, setChoices] = useState<Partial<Record<AgentId, boolean>>>({});
  const included = (id: AgentId) => choices[id] ?? updating;
  const lines = agents.flatMap(a => a.binary && commands[a.id] && included(a.id) ? [commands[a.id]!] : []);
  const runnable = !destination && desktop;
  const copy = () => void navigator.clipboard.writeText(lines.join("\n")).then(
    () => setStatus({ text: lines.length === 1
      ? t("Copied {count} command. Paste them in Terminal.", { count: lines.length })
      : t("Copied {count} commands. Paste them in Terminal.", { count: lines.length }) }),
    () => setStatus({ text: t("Could not copy the commands."), bad: true }),
  );
  return <section>
    {!destination && (
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-soft">
          {t("Action")}
          <select aria-label={t("Update action")} className="field-control" value={mode}
            onChange={e => { setMode(e.target.value as UpdateMode); setChoices({}); setStatus(null); }}>
            <option value="Update all">{t("Update on current channels")}</option>
            <option value="Stable">{t("Switch to stable")}</option>
            <option value="Prerelease">{t("Switch to prerelease")}</option>
          </select>
        </label>
        <span className="min-w-52 flex-1 text-[13px] text-soft">
          {updating ? t("Choose the tools to update. Active sessions may be interrupted.")
            : mode === "Stable" ? t("Select tools to switch to stable. This may install an older version.")
            : t("Select Grok Build for alpha or fx for dev. Future updates may follow this channel.")}
        </span>
      </div>
    )}
    {!agents.length && <p className="card px-4 py-3.5 text-soft">{t("No coding agents found on this machine.")}</p>}
    <ul className="card empty:hidden">
      {agents.map((a) => {
        const command = commands[a.id];
        const isCommand = !!a.binary && !!command;
        const label = !a.binary ? t("Not installed") : command ?? (a.id === "claude_code" ? t("Managed in Claude Code") : t("Unchanged"));
        return (
          <li key={a.id} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
            {!destination && (
              <span className="grid size-4 shrink-0 place-items-center">
                {isCommand && <input type="checkbox" aria-label={t("Include {agent}", { agent: a.name })} className="size-4 accent-action"
                  checked={included(a.id)} onChange={e => {
                    setChoices({ ...choices, [a.id]: e.target.checked });
                    setStatus(null);
                  }} />}
              </span>
            )}
            <AgentTile id={a.id} size="sm" />
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{a.name}</span>
              {a.binary && <span className="text-[12px] leading-4"><VersionLabel agent={a} /></span>}
            </span>
            {!destination && (isCommand ? (
              <code className="min-w-0 rounded-[6px] bg-field px-2 py-0.5 font-mono text-[12px] leading-[18px] text-soft select-text [overflow-wrap:anywhere]">
                {label}
              </code>
            ) : (
              <span className="shrink-0 text-[12px] leading-4 text-soft">{label}</span>
            ))}
          </li>
        );
      })}
    </ul>
    {!destination && (
      <>
        {agents.some(a => a.id === "claude_code" && a.binary) && (
          <p className="mt-3 text-[13px] leading-5 text-soft">
            {rich("Claude Code follows its own update channel. Use {config} → Auto-update channel to choose Latest or Stable, and {model} to choose your model. Stable can delay access to new models.",
              { config: <code>/config</code>, model: <code>/model</code> })}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button icon="terminal" disabled={!lines.length || !runnable} title={runnable ? t("Opens Terminal with these commands. Nothing runs before that.") : t("Opening Terminal needs the Mac app")} onClick={() => {
            api.runInTerminal(lines.join("\n")).then(
              () => setStatus({ text: t("Opened Terminal. When it finishes, press ⌘R to read the new versions.") }),
              (e) => setStatus({ text: backendText(String(e)), bad: true }),
            );
          }}>{t("Run in Terminal ({count})", { count: lines.length })}</Button>
          <Button icon="copy" variant="ghost" disabled={!lines.length} onClick={copy}>{t("Copy commands")}</Button>
        </div>
        <p role="status" className={`mt-2 min-h-5 ${status?.bad ? "text-blocked" : "text-soft"}`}>{status?.text ?? ""}</p>
      </>
    )}
    {!destination && desktop && <FileProtection />}
    {destination && (
      <p className="mt-3 max-w-[70ch] text-soft">{t("Update these tools from the app on that machine, where they run.")}</p>
    )}
  </section>;
}
