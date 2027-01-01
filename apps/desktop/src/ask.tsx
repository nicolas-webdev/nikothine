import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useMachine } from "./api";
import { address } from "./machines";
import type { Data } from "./app";
import { Change } from "./edits";
import { evidence } from "./evidence";
import type { Issue } from "./issues";
import { Copy } from "./open-agent";
import { Logo } from "./parts";
import { describe } from "./prompt";
import type { AgentId, Proposal, Question, Scan, Step } from "./types";
import { Button, Icon, Mark, Message } from "./ui";
import { AGENT, list, plural } from "./words";

type Ask =
  | { state: "asking"; agent: AgentId; since: number }
  | { state: "answered"; proposal: Proposal }
  | { state: "failed"; error: string };

export type Asks = {
  /** By problem, so that you can look at another one while an agent works. */
  of(issue: Issue): Ask | undefined;
  /** One run at a time, because each one uses up some of your plan. */
  busy: boolean;
  stop(): Promise<void>;
  start(issue: Issue, question: Question): Promise<void>;
  drop(issue: Issue): void;
};

export function useAsks(scan: Scan | null): Asks {
  const { api } = useMachine();
  // Group keys survive a refresh even when the evidence and files change.
  // Keep a running job stoppable, but never offer a proposal from an old scan.
  const generation = useMemo(() => Symbol(), [scan]);
  const [all, setAll] = useState<Record<string, Ask & { generation: symbol }>>({});
  const put = (key: string, ask: Ask) => setAll((old) => ({ ...old, [key]: { ...ask, generation } }));
  return {
    of: (issue) => {
      const ask = all[issue.key];
      return ask?.state === "asking" || ask?.generation === generation ? ask : undefined;
    },
    busy: Object.values(all).some((ask) => ask.state === "asking"),
    stop: api.stopAsking,
    start: async ({ key }, question) => {
      put(key, { state: "asking", agent: question.agent, since: Date.now() });
      await api.ask(question).then(
        (proposal) => put(key, { state: "answered", proposal }),
        (error) => put(key, { state: "failed", error: String(error) }),
      );
    },
    drop: ({ key }) => setAll(({ [key]: _, ...rest }) => rest),
  };
}

const CHOSEN = "ask-agent";

/** The agents on this Mac that can answer, and the one you used last. */
export function useAdvisor({ scan }: Data) {
  const { destination } = useMachine();
  const store = destination ? `${CHOSEN}:${address(destination)}` : CHOSEN;
  const able = scan.agents.filter((a) => a.answers).map((a) => a.id);
  const [wanted, setWanted] = useState(() => localStorage.getItem(store));
  return {
    able,
    agent: able.find((id) => id === wanted) ?? able[0],
    choose(id: AgentId) {
      localStorage.setItem(store, id);
      setWanted(id);
    },
  };
}

type Advisor = ReturnType<typeof useAdvisor>;

function question({ scan, instructions, home }: Data, issue: Issue, agent: AgentId): Question {
  const places = evidence(issue, scan, instructions, home);
  return {
    agent,
    problem: describe(issue, places, home),
    spots: places.map(({ path, line }) => ({ path, line })),
    skills: issue.skills,
    agents: issue.agents,
  };
}

/** A full stop, unless the text already ends with one. */
function stop(text: string): string {
  const trimmed = text.trimEnd();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The bar under an agent that is still working. */
const PROGRESS = "@keyframes ask-progress { from { transform: translateX(-110%); } to { transform: translateX(310%); } }";

/** The part of a problem's page where an agent helps. What it answers is applied at the bottom. */
export function AskPart(props: Data & { issue: Issue; advisor: Advisor; heading(text: string): ReactNode }) {
  const { destination } = useMachine();
  const { issue, asks, advisor, heading, home } = props;
  const ask = asks.of(issue);
  if (ask?.state === "answered") return <Answer proposal={ask.proposal} home={home} heading={heading} />;
  if (advisor.able.length === 0) return null;
  const asking = ask?.state === "asking";
  return (
    <>
      {heading(destination ? `Ask an agent on ${address(destination)} for a proposal` : "Or let an agent propose a repair here")}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <div role="radiogroup" aria-label="Agent" className="flex flex-wrap gap-1 rounded-[10px] bg-field p-1">
          {advisor.able.map((id) => (
            <label
              key={id}
              className="relative inline-flex h-8 cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-[13px] leading-5 text-soft transition-colors duration-100 hover:text-ink has-[:checked]:lifted has-[:checked]:font-medium has-[:checked]:text-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent has-[:disabled]:cursor-default has-[:disabled]:opacity-60"
            >
              <input
                type="radio"
                name="advisor"
                checked={id === advisor.agent}
                disabled={asks.busy}
                onChange={() => advisor.choose(id)}
                className="sr-only"
              />
              <Logo id={id} />
              {AGENT[id]}
            </label>
          ))}
        </div>
        <Button
          main
          disabled={asks.busy}
          onClick={() => advisor.agent && void asks.start(issue, question(props, issue, advisor.agent))}
        >
          {asking ? "Asking…" : `Ask ${advisor.agent ? AGENT[advisor.agent] : "an agent"}`}
        </Button>
      </div>
      <p className="mt-2.5 max-w-[62ch] text-[13px] leading-[18px] text-soft">
        It gets this problem and the parts of the files that matter, and uses the plan you have with it. It cannot
        change anything. You see its proposal here first. The file changes it proposes can be undone.
      </p>
      {asks.busy && !asking && (
        <p role="status" className="mt-2 text-[12px] leading-4 text-soft">
          An agent is still working on another problem.
        </p>
      )}
      {ask?.state === "failed" && (
        <p
          role="alert"
          className="mt-3 flex max-w-[62ch] items-start gap-2 rounded-[10px] border border-blocked/25 bg-blocked/5 px-3.5 py-2.5 text-[13px] leading-5 text-blocked"
        >
          <Icon name="warning" className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{stop(ask.error)}</span>
        </p>
      )}
    </>
  );
}

function Answer(props: { proposal: Proposal; home: string; heading(text: string): ReactNode }) {
  const { proposal, home, heading } = props;
  const { plan, commands, advice } = proposal;
  return (
    <>
      {heading(`${AGENT[proposal.agent]} proposes`)}
      {proposal.summary && (
        <blockquote className="mb-3 max-w-[68ch] cursor-text rounded-[12px] bg-field px-4 py-3 text-[14px] leading-[22px] select-text">
          <Message>{proposal.summary}</Message>
        </blockquote>
      )}
      {turnedOff(plan.steps).map(([skill, agents]) => (
        <p key={skill} className="mb-3 flex max-w-[68ch] items-start gap-2 text-[13px] leading-5">
          <Mark state="gray" className="mt-[5px] size-2.5" />
          <span>
            <b className="font-semibold">Turns off {skill}</b> in {list(agents.map((a) => AGENT[a]))}.
          </span>
        </p>
      ))}
      {plan.edits.map((edit) => (
        <Change key={edit.path} edit={edit} home={home} />
      ))}
      {commands.length > 0 && (
        <>
          {heading(commands.length === 1 ? "A command to run" : "Commands to run")}
          {commands.map(({ command, why }) => (
            <div key={command} className="mb-3">
              {why && (
                <p className="mb-1.5 max-w-[68ch] text-[13px] leading-5">
                  <Message>{why}</Message>
                </p>
              )}
              <Command command={command} />
            </div>
          ))}
          <p className="flex max-w-[68ch] items-start gap-2 text-[13px] leading-[18px] text-soft">
            <Icon name="info" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              An AI wrote {commands.length === 1 ? "this command" : "these commands"}. Read before you run. nikothine
              cannot undo a command.
            </span>
          </p>
        </>
      )}
      {advice.length > 0 && (
        <>
          {heading("Only you can do this")}
          <Lines all={advice} />
        </>
      )}
      {plan.refused.length > 0 && (
        <>
          {heading("Left out by nikothine")}
          <Lines all={plan.refused} />
        </>
      )}
    </>
  );
}

/** The settings below it say the same in each agent's own words. */
function turnedOff(steps: Step[]): [skill: string, agents: AgentId[]][] {
  const all = new Map<string, AgentId[]>();
  for (const step of steps) {
    if (step.do === "switch" && !step.on)
      all.set(step.skill, [...(all.get(step.skill) ?? []), step.agent]);
  }
  return [...all];
}

function Lines({ all }: { all: string[] }) {
  return (
    <ul className="card max-w-[68ch]">
      {all.map((line) => (
        <li key={line} className="cursor-text px-3.5 py-2.5 text-[13px] leading-5 [overflow-wrap:anywhere] select-text">
          <Message>{line}</Message>
        </li>
      ))}
    </ul>
  );
}

/** Runs only after a click, and in a terminal window that you can see. */
export function Command({ command }: { command: string }) {
  const { api, destination } = useMachine();
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  return (
    <div className="@container overflow-hidden rounded-[12px] bg-field">
      <div className="flex flex-col gap-2.5 p-3 @min-[430px]:flex-row @min-[430px]:items-start @min-[430px]:gap-3">
        <pre className="min-w-0 flex-1 cursor-text font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-ink [overflow-wrap:anywhere] select-text">
          {command}
        </pre>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 @min-[430px]:flex-col @min-[430px]:items-end">
          {destination ? (
            <Button
              size="sm"
              icon="copy"
              onClick={() =>
                void navigator.clipboard.writeText(command).then(
                  () => setSaid({ text: `Copied for ${address(destination)}.`, bad: false }),
                  () => setSaid({ text: "Select the command to copy it.", bad: true }),
                )
              }
            >
              Copy command
            </Button>
          ) : (
            <span className="flex flex-wrap gap-1.5 @min-[430px]:justify-end">
              <Copy size="sm" icon="copy" text={command} title="Copy the command, to run it yourself">Copy</Copy>
              <Button
                size="sm"
                icon="terminal"
                title="Opens a Terminal window with the command in it, where you can see what it does"
                onClick={() =>
                  void api.runInTerminal(command).then(
                    () => setSaid({ text: "Opened in Terminal. Read again when it is done.", bad: false }),
                    (error) => setSaid({ text: stop(String(error)), bad: true }),
                  )
                }
              >
                Run in Terminal
              </Button>
            </span>
          )}
          <span
            role="status"
            className={`min-w-0 max-w-[230px] text-[12px] leading-4 @min-[430px]:text-right ${
              said?.bad ? "text-blocked" : "text-soft"
            }`}
          >
            {said?.text}
          </span>
        </div>
      </div>
    </div>
  );
}

/** What the box at the bottom says and offers while an agent works and after it answers. */
export function askFooter(data: Data, issue: Issue): { note: ReactNode; buttons: ReactNode } | null {
  const { asks, changes } = data;
  const ask = asks.of(issue);
  if (ask?.state === "asking") {
    return {
      note: <Waiting agent={ask.agent} since={ask.since} />,
      buttons: <Button onClick={() => void asks.stop().catch(() => {})}>Stop</Button>,
    };
  }
  if (ask?.state === "answered") {
    const { edits } = ask.proposal.plan;
    const nothing = ask.proposal.commands.length > 0 ? "Read again after you run a command." : "There is nothing for nikothine to change.";
    return {
      note: edits.length > 0 ? "The original is kept, so you can undo this." : nothing,
      buttons: (
        <>
          <Button onClick={() => asks.drop(issue)}>Discard</Button>
          {edits.length > 0 && (
            <Button
              main
              disabled={changes.busy}
              onClick={() => void changes.accept(issue, ask.proposal).then(() => asks.drop(issue))}
            >
              <Icon name="check" className="size-3.5" />
              {changes.busy ? "Applying…" : `Apply ${plural(edits.length, "change")}`}
            </Button>
          )}
        </>
      ),
    };
  }
  return null;
}

function Waiting({ agent, since }: { agent: AgentId; since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.round((now - since) / 1000));
  return (
    <>
      <style>{PROGRESS}</style>
      <span role="status" className="block min-w-0">
        <span className="flex items-baseline justify-between gap-3">
          <span className="min-w-0">{AGENT[agent]} is working on it.</span>
          <span className="shrink-0 text-[12px] leading-4 text-soft tabular-nums">{seconds} s</span>
        </span>
        <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full bg-chosen">
          <span className="block h-full w-1/3 rounded-full bg-action motion-safe:animate-[ask-progress_1.4s_ease-in-out_infinite]" />
        </span>
      </span>
    </>
  );
}
