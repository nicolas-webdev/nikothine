import { useEffect, useState } from "react";
import { Change } from "./edits";
import { backendText, t } from "./i18n";
import type { AgentId, Preview, Risk, Warning } from "./types";
import { Logo } from "./parts";
import { Icon, Message, Path } from "./ui";
import { AGENT, short } from "./words";

/** The full stop for a sentence from the engine, which can still be English. */
export const period = (text: string): string => (/[\u3040-\u30ff\u4e00-\u9fff]/.test(text) ? t(".") : ".");

export type Look = { preview: Preview } | { error: string } | null;

/** A message from the helper without its "Error:" prefix or trailing full stop. */
export function plain(error: unknown): string {
  const message = String(error).replace(/^\s*error:\s*/i, "").trim();
  return backendText(message).replace(/[.。]$/, "");
}

/** Asks again when `key` changes. A late answer to an old question is dropped. `null` asks nothing. */
export function useLook(key: string | null, ask: () => Promise<Preview>): Look {
  const [result, setResult] = useState<{ key: string; look: Look } | null>(null);
  useEffect(() => {
    setResult(null);
    if (key === null) return;
    let current = true;
    // Several quick clicks need only one answer.
    const timer = window.setTimeout(() => {
      ask().then(
        (preview) => current && setResult({ key, look: { preview } }),
        (error) => current && setResult({ key, look: { error: plain(error) } }),
      );
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  // Don't briefly enable confirmation for the previous selection before the effect runs.
  return result?.key === key ? result.look : null;
}

/** What a change does to the files, before it is made. */
export function PreviewBox({ look, home, brief }: { look: Look; home: string; /** Only the places, when the text is already on screen. */ brief?: boolean }) {
  if (look === null) {
    return (
      <div role="status" className="panel px-3.5 py-3">
        <p className="flex items-center gap-2 text-[13px] leading-[18px] text-soft">
          <Icon name="reload" className="size-3.5 spin-slow" />
          {t("Looking at what changes…")}
        </p>
        <div className="mt-3 space-y-2" aria-hidden>
          <div className="skeleton-line h-2.5 w-3/5" />
          <div className="skeleton-line h-2.5 w-2/5" />
        </div>
      </div>
    );
  }
  if ("error" in look) return <Failed>{t("nikothine cannot do this: {error}.", { error: backendText(look.error).replace(/。$/, "") })}</Failed>;
  const { notes, edits } = look.preview;
  return (
    <div className="[&>div:last-child]:mb-0">
      {notes.length > 0 && (
        <ul className="mb-3 space-y-1.5 rounded-[12px] bg-field px-3.5 py-3 text-[12px] leading-[18px]">
          {notes.map((text) => {
            const note = backendText(text).replace(/[.。]$/, "");
            return (
              <li key={text} className="flex items-start gap-2.5">
                <Icon name="info" className="mt-[2px] size-3.5 shrink-0 text-limited" />
                <span className="min-w-0">
                  <Message>{note}</Message>{period(note)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {brief ? edits.length > 0 && (
        <ul className="card">
          {edits.map((edit) => (
            <li key={edit.path} className="flex items-center gap-2.5 px-3.5 py-2.5 text-[12px] leading-4">
              <Icon name="folder" className="size-4 text-soft" />
              <span className="min-w-0 flex-1"><Path>{short(edit.path, home)}</Path></span>
              <span className="shrink-0 text-soft">{t("New folder")}</span>
            </li>
          ))}
        </ul>
      ) : edits.map((edit) => (
        <Change key={edit.path} edit={edit} home={home} />
      ))}
      {notes.length === 0 && edits.length === 0 && <p className="text-[13px] leading-5 text-soft">{t("No files change.")}</p>}
    </div>
  );
}

export function Failed({ children }: { children: string }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-[12px] border border-blocked/25 bg-blocked/5 px-3.5 py-3 text-blocked">
      <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]">{children}</p>
    </div>
  );
}

/** Chooses one or more agents. `having` already have it and cannot be chosen. */
export function AgentPicker(props: {
  agents: AgentId[];
  chosen: AgentId[];
  having?: AgentId[];
  onChange(chosen: AgentId[]): void;
}) {
  const having = props.having ?? [];
  const open = props.agents.filter((id) => !having.includes(id));
  const all = open.length > 0 && open.every((id) => props.chosen.includes(id));
  return (
    <fieldset>
      <legend className="sr-only">{t("Agents")}</legend>
      <div className="mb-2 flex items-center justify-between gap-3">
        <span aria-hidden className="text-[13px] leading-5 font-semibold">{t("Agents")}</span>
        {open.length > 1 && (
          <button
            type="button"
            onClick={() => props.onChange(all ? [] : open)}
            className="rounded-[5px] text-[12px] font-medium text-accent hover:underline"
          >
            {all ? t("Clear") : t("Select all")}
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 @min-[480px]:grid-cols-3">
        {props.agents.map((id) => {
          const has = having.includes(id);
          const on = has || props.chosen.includes(id);
          return (
            <label
              key={id}
              title={has ? t("{agent} already has it", { agent: AGENT[id] }) : undefined}
              className={`flex min-h-10 items-center gap-2.5 rounded-[10px] border px-3 text-[13px] transition-colors duration-100 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent ${
                has ? "border-rule opacity-60" : on ? "border-action bg-added/60" : "border-edge hover:bg-hover"
              }`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                disabled={has}
                onChange={() => props.onChange(on ? props.chosen.filter((a) => a !== id) : [...props.chosen, id])}
              />
              <Logo id={id} className="size-4 text-[14px]" />
              <span className="min-w-0 flex-1 truncate">{AGENT[id]}</span>
              {has ? (
                <span className="text-[11px] text-soft">{t("Has it")}</span>
              ) : (
                <span
                  aria-hidden
                  className={`grid size-4 shrink-0 place-items-center rounded-[5px] border ${on ? "border-action bg-action text-white" : "border-edge bg-ground"}`}
                >
                  {on && <Icon name="check" className="size-3" />}
                </span>
              )}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const RISK: Record<Risk, string> = { danger: "text-blocked", caution: "text-limited" };

/** The result of the safety check. It never says that something is safe. */
export function Warnings({ warnings }: { warnings: Warning[] }) {
  if (warnings.length === 0) {
    return (
      <p className="flex items-start gap-2 text-[13px] leading-[18px] text-soft">
        <Icon name="shield" className="mt-px size-4 shrink-0 text-loaded" />
        {t("No known risky patterns found. Read the text yourself if you do not know who made it.")}
      </p>
    );
  }
  return (
    <ul className="card">
      {warnings.map(({ rule, risk, file, line, message }) => (
        <li key={`${rule}:${file}`} className="flex items-start gap-2.5 px-3.5 py-2.5">
          <Icon name={risk === "danger" ? "warning" : "info"} className={`mt-0.5 size-4 shrink-0 ${RISK[risk]}`} />
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] leading-5">
              <span className="sr-only">{risk === "danger" ? t("Risk: ") : t("Note: ")}</span>
              {backendText(message)}
            </span>
            <span className="block font-mono text-[11px] leading-4 text-soft [overflow-wrap:anywhere]">
              {line ? t("{file}, line {line}", { file, line }) : file}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
