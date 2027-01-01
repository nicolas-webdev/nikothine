import { useEffect, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { backendText, t } from "./i18n";
import { period } from "./preview";
import type { AgentId } from "./types";
import { Button, Icon, type IconName } from "./ui";
import { AGENT } from "./words";

const CHOSEN = "open-agent";

/** Text, or how to write it when it is long and only needed on a click. */
type Text = string | (() => string);
const written = (text: Text) => (typeof text === "string" ? text : text());

/** Says "Copied" for a moment, and says so too when the clipboard refuses. */
export function Copy({ text, children, main = false, size, icon, title }: {
  text: Text; children: string; main?: boolean; size?: "sm" | "md"; icon?: IconName; title?: string;
}) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setState(null), 2400);
    return () => window.clearTimeout(timer);
  }, [state]);
  return (
    <Button
      main={main}
      size={size}
      title={title}
      icon={state ? undefined : icon}
      onClick={() => void navigator.clipboard.writeText(written(text)).then(() => setState("copied"), () => setState("failed"))}
    >
      {state === "copied" && <Icon name="check" className="size-4 drawn" />}
      {state === "copied" ? t("Copied") : state === "failed" ? t("Could not copy") : children}
      <span role="status" className="sr-only">{state === "copied" ? t("Copied to the clipboard") : state === "failed" ? t("The clipboard refused the text") : ""}</span>
    </Button>
  );
}

/** Starts a session with an agent in a terminal. The arrow beside it chooses another agent. */
export function OpenAgent(props: Pick<Data, "scan"> & { /** The whole button label, so each language orders it. */ label(agent: string): string; text: Text; main?: boolean; say(text: string): void }) {
  const { api, destination } = useMachine();
  const { scan, label, text, main = false, say } = props;
  const [wanted, setWanted] = useState(() => localStorage.getItem(CHOSEN));
  const able = scan.agents.filter((a) => a.binary).map((a) => a.id);
  const agent = able.find((id) => id === wanted) ?? able[0];
  if (destination || !agent) return null;
  const open = () =>
    api.openAgent(agent, written(text)).then(
      () => say(t("{agent} is open in a terminal. Read again when it is done.", { agent: AGENT[agent] })),
      (error) => {
        const why = backendText(String(error)).replace(/。$/, "");
        say(`${why}${period(why)}`);
      },
    );
  return (
    <span className="flex">
      <Button main={main} joined={able.length > 1} onClick={() => void open()}>
        {label(AGENT[agent])}
      </Button>
      {able.length > 1 && (
        <span
          className={`relative -ml-px flex w-7 items-center justify-center rounded-r-control border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${
            main ? "border-action border-l-white/30 bg-action text-white hover:bg-action-hover" : "border-edge bg-raised hover:bg-field"
          }`}
        >
          <Icon name="next" className="size-3.5 rotate-90" />
          <select
            aria-label={t("Agent to open")}
            title={t("Choose another agent")}
            value={agent}
            onChange={(e) => {
              localStorage.setItem(CHOSEN, e.target.value);
              setWanted(e.target.value as AgentId);
            }}
            className="absolute inset-0 w-full appearance-none text-ink opacity-0"
          >
            {able.map((id) => (
              <option key={id} value={id}>
                {AGENT[id]}
              </option>
            ))}
          </select>
        </span>
      )}
    </span>
  );
}
