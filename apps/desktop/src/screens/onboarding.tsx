import { t } from "../i18n";
import { LanguagePicker } from "../language";
import { MovedNotice } from "../moved";
import { useEffect, useState } from "react";
import type { Api } from "../api";
import { Logo } from "../parts";
import { link } from "../route";
import type { Scan } from "../types";
import icon from "../../src-tauri/icons/icon.png";
import { Button, Title } from "../ui";

const STARTS: { href: string; text: string; about: string; needsAgents?: boolean }[] = [
  { href: link([]), text: t("See an overview of this Mac"), about: t("Home shows your agents and any problems nikothine found.") },
  { href: link(["discover", "skills"]), text: t("Add a skill"), about: t("Search for a skill and choose which agents get it."), needsAgents: true },
  { href: link(["profiles", "new"], { from: "current" }), text: t("Save current skills as a profile"), about: t("A profile is a named set of skills that you can turn on or off together."), needsAgents: true },
  { href: link(["machines"]), text: t("Connect another machine"), about: t("Manage the agents on another computer over SSH.") },
];

/** `onDone` gets the chosen address, or nothing when you skip. */
export function Onboarding({ scan, onDone }: { scan: Api["scan"]; onDone(href?: string): void }) {
  const [start, setStart] = useState(link([]));
  const [result, setResult] = useState<Scan | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    void scan().then(
      ({ scan }) => { if (active) setResult(scan); },
      () => { if (active) setResult("failed"); },
    );
    return () => { active = false; };
  }, [scan]);

  const found = result && result !== "failed" ? result : null;
  const starts = STARTS.filter((s) => !s.needsAgents || !found || found.agents.length > 0);
  const chosen = starts.find((s) => s.href === start) ?? STARTS[0]!;

  return (
    <div className="flex h-full flex-col">
      <div data-tauri-drag-region className="h-11 shrink-0" />
      <main className="flex min-h-0 flex-1 overflow-y-auto px-6 pt-3 pb-11">
        <div className="sheet m-auto w-full max-w-[500px] p-6">
          <img src={icon} alt="" width={48} height={48} className="mb-3 -ml-1 size-12" />
          <Title about={t("nikothine shows the skills, MCP servers and instructions your coding agents use. This first scan is read-only and needs no account. Nothing changes until you ask.")}>
            {t("Welcome to nikothine")}
          </Title>
          <section aria-labelledby="detected-agents" className="card bg-ground px-4 py-3">
            <h2 id="detected-agents" className="text-[14px] leading-5 font-semibold">{t("Agents on this Mac")}</h2>
            <div aria-live="polite" className="mt-2 text-[13px] leading-5">
              {result === null ? (
                <p className="text-soft">{t("Scanning this Mac…")}</p>
              ) : result === "failed" ? (
                <p className="text-limited">{t("Could not scan this Mac. You can try again from Home.")}</p>
              ) : (
                <>
                  {result.agents.length > 0 ? (
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
                      {result.agents.map((agent) => (
                        <li key={agent.id} className="flex items-center gap-2">
                          <Logo id={agent.id} />
                          <span>{agent.name}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-soft">{t("No agents detected. nikothine manages Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx. Install one and start it once, then look again from Home.")}</p>}
                  <MovedNotice moved={result.moved} className="mt-2" />
                  {result.problems.length > 0 && (
                    <p className="mt-2 text-limited">{t("Some settings could not be read. This scan may be incomplete.")}</p>
                  )}
                </>
              )}
            </div>
          </section>
          <label className="mt-5 block text-[14px] font-semibold">
            {t("Where would you like to start?")}
            <select className="field-control mt-2 w-full font-normal" aria-describedby="start-about" value={chosen.href} onChange={e => setStart(e.target.value)}>
              {starts.map(({ href, text }) => <option key={href} value={href}>{text}</option>)}
            </select>
          </label>
          <p id="start-about" className="mt-1.5 text-[13px] leading-[18px] text-soft">{chosen.about}</p>
          <div className="mt-4 border-t border-rule pt-3">
            <LanguagePicker />
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onDone()}>{t("Skip")}</Button>
            <Button main disabled={result === null} onClick={() => onDone(chosen.href)}>{t("Continue")}</Button>
          </div>
        </div>
      </main>
    </div>
  );
}
