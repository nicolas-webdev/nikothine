import { useState } from "react";
import { VersionLabel } from "./releases";
import type { Data } from "../app";
import { AddServerDialog } from "../add-server";
import { serversOf, serversToAdd, skillStates, skillsToAdd } from "../agent-summary";
import { useMachine } from "../api";
import { backendText, t } from "../i18n";
import type { Candidate } from "../discover";
import { candidateOf } from "../mcp-list";
import { actionable } from "../nav";
import { IssueRows } from "../parts";
import { link, useRoute } from "../route";
import { AgentInspection, useInspection } from "../agent-inspection";
import { CodingApps } from "../coding-apps";
import { countNote, loadedIn } from "../summary";
import type { Agent, Entry, Instructions, Scan } from "../types";
import { AgentTile } from "../tile";
import { Badge, Button, Heading, Icon, type IconName, Mark, Notice, Path, Title } from "../ui";
import { AGENT, list, number, plural, scopeName, short } from "../words";

type Tone = "amber" | "red";

/** The most exact folder wins, because one folder can lie inside another. */
function fromEach(agent: Agent, entries: Entry[]): number[] {
  const counts = agent.roots.map(() => 0);
  for (const { path } of entries) {
    let best = -1;
    agent.roots.forEach((root, i) => {
      const longer = best < 0 || root.path.length > agent.roots[best]!.path.length;
      if (path.startsWith(`${root.path}/`) && longer) best = i;
    });
    if (best >= 0) counts[best]! += 1;
  }
  return counts;
}

function problemsOf(agent: Agent, issues: Data["issues"]) {
  return actionable(issues).filter((i) => i.agents.includes(agent.id));
}

/** Red when one of the problems blocks, amber when they only limit. */
function toneOf(issues: Data["issues"]): Tone | null {
  if (issues.length === 0) return null;
  return issues.some((i) => i.effect === "blocks") ? "red" : "amber";
}

/** What the list holds, from the scan itself. Tokens are summed only when every agent reported one. */
function overview(scan: Scan, instructions: Instructions | null) {
  if (!scan.agents.length) return t("No supported coding agent found. nikothine manages Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx.");
  const known = scan.agents.flatMap((agent) => {
    const count = instructions?.agents.find((a) => a.agent === agent.id)?.tokens;
    return count === undefined ? [] : [count];
  });
  const low = known.length > 0 ? Math.min(...known) : 0;
  const high = known.length > 0 ? Math.max(...known) : 0;
  const span = low === high ? number(low) : `${number(low)}–${number(high)}`;
  const tokens =
    known.length === 0
      ? null
      : known.length === scan.agents.length
        ? t("{span} instruction tokens per session", { span })
        : t("{span} instruction tokens per session ({known} of {total} agents)", { span, known: String(known.length), total: String(scan.agents.length) });
  const total = [plural(scan.agents.length, "agent"), plural(scan.skills.length, "skill")].join(" · ");
  return tokens ? <>{total} · <span className="inline-block">{tokens}</span></> : total;
}

const goDiscover = () => (location.hash = link(["discover"]));

export function Agents({ scan, issues, instructions, home }: Data) {
  const inspection = useInspection(scan);
  const extras = inspection.result?.data.extras ?? [];
  const incomplete = scan.problems.length > 0;
  const asked = useRoute().query.get("view") === "apps";
  const appsFirst = asked || !scan.agents.length;
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <Title
        about={overview(scan, instructions)}
        aside={<Button icon="compass" onClick={goDiscover}>{t("Find skills and servers")}</Button>}
      >
        {t("Agents")}
      </Title>
      {appsFirst && <CodingApps className="mb-5" all={asked} scan={scan} providers={inspection.result?.data.providers} />}
      <ul className="card empty:hidden">
        {scan.agents.map((agent) => {
          const loaded = loadedIn(scan, agent.id).length;
          const tokens = instructions?.agents.find((a) => a.agent === agent.id)?.tokens;
          const own = problemsOf(agent, issues);
          const unknown = own.length === 0 && incomplete;
          const servers = serversOf(scan, agent.id);
          return (
            <li key={agent.id} className="first:rounded-t-[11px] last:rounded-b-[11px]">
              <a
                href={link(["agents", agent.id])}
                className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-[inherit] px-4 py-3.5 transition-colors duration-100 hover:bg-hover active:bg-chosen @min-[640px]:grid-cols-[auto_minmax(0,1fr)_5.25rem_5.25rem_7.5rem_6rem_auto] @min-[640px]:gap-x-4"
              >
                <span className="col-start-1 row-start-1 @min-[640px]:col-auto @min-[640px]:row-auto"><AgentTile id={agent.id} size="lg" /></span>
                <span className="col-start-2 row-start-1 min-w-0 @min-[640px]:col-auto @min-[640px]:row-auto">
                  <span className="block truncate text-[15px] leading-5 font-semibold tracking-[-0.01em]">{agent.name}</span>
                  <span className="mt-0.5 block text-[12px] leading-4">
                    <VersionLabel agent={agent} />
                  </span>
                </span>
                <div className="col-span-2 col-start-2 row-start-2 grid grid-cols-[auto_auto_auto_auto] justify-start gap-x-6 @min-[640px]:contents">
                  <Stat value={number(loaded)} label={loaded === 1 ? t("skill loaded") : t("skills loaded")} />
                  <Stat value={incomplete ? (servers.length ? `${number(servers.length)}+` : t("Unknown")) : number(servers.length)} label={servers.length === 1 ? t("{protocol} server", { protocol: "MCP" }) : t("MCP servers")} quiet={incomplete} />
                  <Stat
                    value={tokens === undefined ? t("Unknown") : number(tokens)}
                    label={t("instruction tokens")}
                    quiet={tokens === undefined}
                  />
                  <Stat
                    value={unknown ? t("Unknown") : number(own.length)}
                    label={own.length === 1 ? t("Open problem").toLowerCase() : t("open problems")}
                    tone={unknown ? null : toneOf(own)}
                    quiet={unknown}
                  />
                </div>
                <Icon
                  name="next"
                  className="col-start-3 row-start-1 size-3.5 text-soft transition-[color,transform] duration-150 group-hover:text-ink motion-safe:group-hover:translate-x-0.5 @min-[640px]:col-auto @min-[640px]:row-auto"
                />
              </a>
            </li>
          );
        })}
      </ul>
      <AgentInspection scan={scan} home={home} instructions={instructions} state={inspection} />
      {!appsFirst && <CodingApps className="mt-5" scan={scan} providers={inspection.result?.data.providers} />}
      <Unsupported others={scan.unsupported.filter((u) => !extras.some((a) => a.name === u.name || a.name === `${u.name} CLI`))} />
    </div>
  );
}

function Stat(props: { value: string; label: string; tone?: Tone | null; quiet?: boolean }) {
  const colour =
    props.tone === "red" ? "text-blocked" : props.tone === "amber" ? "text-limited" : props.quiet ? "text-soft" : "text-ink";
  return (
    <div className="min-w-0 text-left @min-[640px]:text-right">
      <div className={`flex items-center gap-1.5 @min-[640px]:justify-end ${colour}`}>
        {props.tone && <Mark state={props.tone} className="size-2.5" />}
        <span className={props.quiet ? "text-[13px] leading-5 font-medium" : "text-[14px] leading-5 font-semibold tabular-nums"}>
          {props.value}
        </span>
      </div>
      <div className="mt-0.5 text-[12px] leading-4 text-soft">{props.label}</div>
    </div>
  );
}

function Unsupported({ others }: { others: Scan["unsupported"] }) {
  if (others.length === 0) return null;
  const names = others.map((other) => other.name);
  const one = names.length === 1;
  return (
    <section
      aria-label={t("Other agents on this machine")}
      className="mt-4 flex items-start gap-3 panel px-4 py-3.5"
    >
      <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
      <div className="min-w-0">
        <h2 className="text-[15px] leading-5 font-semibold">{t("Other agents")}</h2>
        <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
          {one
            ? t("{name} is on this machine too. nikothine cannot read it yet.", { name: names[0]! })
            : t("{names} are on this machine too. nikothine cannot read them yet.", { names: list(names) })}
        </p>
      </div>
    </section>
  );
}

export function AgentPage(data: Data & { id: string }) {
  const { scan, usage, home, issues, instructions, id } = data;
  const { destination } = useMachine();
  const [adding, setAdding] = useState<Candidate | null>(null);
  const agent = scan.agents.find((a) => a.id === id);
  if (!agent) {
    return (
      <div className="mx-auto w-full max-w-[920px]">
        <Notice
          title={t("This agent is not on this machine")}
          action={
            <a className="font-medium text-accent hover:underline" href={link(["agents"])}>
              {t("Show all agents")}
            </a>
          }
        >
          {t("nikothine did not find it in the last scan.")}
        </Notice>
      </div>
    );
  }
  const loaded = loadedIn(scan, agent.id);
  const counts = fromEach(agent, loaded);
  const states = skillStates(scan, agent.id);
  const servers = serversOf(scan, agent.id);
  const own = problemsOf(agent, issues);
  const warnings = issues.filter((i) => i.sourceOnly && i.agents.includes(agent.id)).length;
  const blocking = own.filter((i) => i.effect === "blocks").length;
  const tokens = instructions?.agents.find((a) => a.agent === agent.id)?.tokens;
  const files = instructions?.agents.find((a) => a.agent === agent.id)?.files.length;
  const incomplete = scan.problems.length > 0;
  const unknown = own.length === 0 && incomplete;
  const addable = destination ? [] : serversToAdd(scan, agent.id).flatMap((server) => {
    const candidate = candidateOf(server);
    return candidate ? [{ server, candidate }] : [];
  });
  const skills = skillsToAdd(scan, agent.id);
  const on = servers.filter((s) => s.on).length;
  const limited = states.amber + states.red;
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <a href={link(["agents"])} className="mb-3 inline-flex items-center gap-1 rounded-[6px] text-[12px] leading-4 font-medium text-soft transition-colors hover:text-ink">
        <Icon name="back" className="size-3.5" />
        {t("All agents")}
      </a>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <AgentTile id={agent.id} size="xl" />
        <div className="min-w-0 flex-1">
          <h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.024em]">{agent.name}</h1>
          <p className="mt-0.5 text-[12px] leading-4">
            <VersionLabel agent={agent} />
          </p>
        </div>
      </header>
      {agent.note && <p className="mt-4 max-w-[70ch] text-[13px] leading-5 text-limited">{t("{note}.", { note: backendText(agent.note) })}</p>}

      <section aria-labelledby="health" className="mt-5">
        <h2 id="health" className="sr-only">{t("Does it work")}</h2>
        {own.length > 0 ? (
          <div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
              <p className="min-w-0 flex-1 text-[17px] leading-6 font-semibold tracking-[-0.01em]">
                {t("{problems} in {agent}", { problems: plural(own.length, "problem"), agent: agent.name })}
                <span className="block text-[13px] leading-[18px] font-normal tracking-normal text-soft">
                  {blocking
                    ? t(blocking === 1 ? "{count} stops a skill from working. The others limit what it can do." : "{count} stop skills from working. The others limit what it can do.", { count: number(blocking) })
                    : t("Its skills still load, but some do less than they should.")}
                </span>
              </p>
              <Button main size="sm" icon="repair" onClick={() => (location.hash = link(["repair", own[0]!.key]))}>
                {own.length === 1 ? t("Repair it") : t("Start with the first")}
              </Button>
            </div>
            <IssueRows issues={own} />
          </div>
        ) : (
          <p className="flex items-start gap-2.5 panel px-4 py-3.5 text-[13px] leading-5">
            <Icon name={unknown ? "warning" : "checkCircle"} className={`mt-0.5 size-[18px] shrink-0 ${unknown ? "text-limited" : "text-loaded"}`} />
            <span>
              <b className="block font-semibold">{unknown ? t("No problems found so far") : t("No open problems")}</b>
              <span className="text-soft">
                {unknown
                  ? t("Some settings files could not be read, so problems may be missing.")
                  : warnings
                    ? t("There is nothing for you to fix.")
                    : t("nikothine found nothing that stops or limits {agent}. It knows only the problems it has rules for.", { agent: agent.name })}
              </span>
            </span>
          </p>
        )}
        {warnings > 0 && (
          <a href={link(["repair"])} className="mt-1.5 inline-flex min-h-8 items-center gap-1 rounded-[7px] px-1 text-[13px] font-medium text-soft hover:text-ink">
            {t("{warnings} for skill authors", { warnings: plural(warnings, "warning") })}
            <Icon name="next" className="size-3" />
          </a>
        )}
      </section>

      <Heading>{t("What it has")}</Heading>
      <section aria-label={t("What {agent} has", { agent: agent.name })} className="grid grid-cols-1 gap-2.5 @min-[560px]:grid-cols-3">
        <Tile
          href={link(["skills"], { agent: agent.id })}
          icon="skills"
          value={number(loaded.length)}
          label={loaded.length === 1 ? t("Skill loaded") : t("Skills loaded")}
          detail={limited || states.gray ? [limited && t("{count} limited or blocked", { count: number(limited) }), states.gray && t("{count} off", { count: number(states.gray) })].filter(Boolean).join(" · ") : t("All of them work")}
          tone={states.red ? "red" : states.amber ? "amber" : null}
        />
        <Tile
          href={link(["mcp", agent.id])}
          icon="mcp"
          value={incomplete && !servers.length ? t("Unknown") : number(servers.length)}
          quiet={incomplete && !servers.length}
          label={t("MCP servers")}
          detail={servers.length ? `${t("{count} on", { count: number(on) })}${servers.length - on ? ` · ${t("{count} off or unknown", { count: number(servers.length - on) })}` : ""}` : t("None set up yet")}
        />
        <Tile
          href={link(["instructions"])}
          icon="instructions"
          value={tokens === undefined ? t("Unknown") : number(tokens)}
          quiet={tokens === undefined}
          label={t("Instruction tokens")}
          detail={files === undefined ? t("The files could not be read") : files === 0 ? t("It reads no instruction file") : t("Read before you type, from {files}", { files: plural(files, "file") })}
        />
      </section>
      {servers.length > 0 && (
        <p className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] leading-[18px] text-soft">
          {servers.map(({ server, on }) => (
            <span key={server.name} className="inline-flex items-center gap-1.5">
              <Mark state={on === null ? "amber" : on ? "green" : "gray"} className="size-2" />
              {server.name}
              <span className="sr-only">{on === null ? t("unknown") : on ? t("on") : t("off")}</span>
            </span>
          ))}
        </p>
      )}

      <Heading aside={<a href={link(["discover"])} className="font-medium text-accent hover:underline">{t("Open Discover")}</a>}>{t("What you can add")}</Heading>
      <div className="grid grid-cols-1 gap-2.5 @min-[560px]:grid-cols-2">
        <Task href={link(["discover", "skills"])} icon="skills" title={t("Find a skill")} about={t("Search skills.sh, read the skill, and install it in {agent}", { agent: agent.name })} />
        <Task href={link(["discover", "servers"])} icon="mcp" title={t("Connect an MCP server")} about={t("Search the official registry, or paste the setup from its documentation")} />
      </div>
      {addable.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-[13px] leading-5 font-semibold">{t("Servers your other agents have")}</h3>
          <ul className="card">
            {addable.map(({ server, candidate }) => (
              <li key={server.name} className="flex min-h-11 items-center gap-3 px-3.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-5 font-medium">{server.name}</span>
                  <span className="block text-[12px] leading-4 text-soft">{t("In {agents}", { agents: list([...new Set(server.places.map((p) => AGENT[p.agent]))]) })}</span>
                </span>
                <Button size="sm" variant="tinted" icon="plus" title={t("Add {server} to {agent}, after a preview", { server: server.name, agent: agent.name })} onClick={() => setAdding(candidate)}>{t("Add…")}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {skills.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1 text-[13px] leading-5 font-semibold">{t("Skills your other agents load")}</h3>
          <p className="mb-2 text-[13px] leading-[18px] text-soft">
            {skills.length === 1
              ? t("{agent} does not have this one. Open a skill to add it.", { agent: agent.name })
              : t("{agent} does not have these {count}. Open a skill to add it.", { agent: agent.name, count: number(skills.length) })}
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {skills.slice(0, 12).map((name) => (
              <li key={name}>
                <a href={link(["skills", name])} className="inline-flex h-7 items-center rounded-full border border-rule bg-ground px-2.5 font-mono text-[12px] text-soft transition-colors hover:bg-hover hover:text-ink">
                  {name}
                </a>
              </li>
            ))}
            {skills.length > 12 && <li className="self-center px-1 text-[12px] text-soft">{t("and {count} more", { count: number(skills.length - 12) })}</li>}
          </ul>
        </div>
      )}

      <Heading aside={<span className="pr-3.5">{t("Skills loaded")}</span>}>{t("Folders, in reading order")}</Heading>
      <div className="card overflow-hidden">
        <table className="w-full text-left">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("Order")}</th>
              <th scope="col">{t("Folder")}</th>
              <th scope="col">{t("Source")}</th>
              <th scope="col">{t("Skills loaded")}</th>
            </tr>
          </thead>
          <tbody>
            {agent.roots.map((root, i) => (
              <tr key={root.path} className="border-t border-rule first:border-t-0">
                <td className="w-9 py-2 pr-1.5 pl-3.5 align-top">
                  <span className="grid size-6 place-items-center rounded-[7px] bg-field text-[11px] leading-none font-medium text-soft tabular-nums">
                    {i + 1}
                  </span>
                </td>
                <td className="min-w-0 py-2.5 pr-4 pl-0.5 align-top text-[13px] leading-5">
                  <Path>{short(root.path, home)}</Path>
                </td>
                <td className="w-[1%] py-2.5 pr-3 align-top whitespace-nowrap">
                  <Badge>{scopeName(root.scope)}</Badge>
                </td>
                <td className="w-[1%] py-2.5 pr-3.5 pl-3 align-top text-right text-[13px] leading-5 font-medium tabular-nums whitespace-nowrap">
                  {number(counts[i]!)}
                </td>
              </tr>
            ))}
            {agent.roots.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3.5 py-3 text-[13px] text-soft">
                  {t("It reads no folder.")}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <footer className="mt-5 space-y-1 text-[12px] leading-4 text-soft">
        {usage && <p>{t("Use counts: {note}.", { note: countNote(usage, agent.id).toLowerCase() })}</p>}
        <p>{t("Instruction tokens are rough: one for every four bytes.")}</p>
      </footer>
      {adding && <AddServerDialog data={data} start={[agent.id]} choice={{ candidate: adding, about: null }} remote={destination !== null} close={() => setAdding(null)} />}
    </div>
  );
}


function Task(props: { href: string; icon: IconName; title: string; about: string }) {
  return (
    <a href={props.href} className="group flex items-start gap-3 panel-link px-3.5 py-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-added text-accent">
        <Icon name={props.icon} className="size-[17px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] leading-5 font-semibold">{props.title}</span>
        <span className="mt-0.5 block text-[12px] leading-[17px] text-soft">{props.about}</span>
      </span>
    </a>
  );
}

function Tile(props: { href: string; icon: IconName; value: string; label: string; detail: string; tone?: Tone | null; quiet?: boolean }) {
  const colour = props.quiet ? "text-soft" : "text-ink";
  return (
    <a href={props.href} className="group min-w-0 panel-link px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-[12px] leading-4 text-soft">
        <Icon name={props.icon} className="size-3.5" />
        <span className="min-w-0 flex-1">{props.label}</span>
        <Icon name="next" className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className={`mt-1.5 text-[22px] leading-7 font-semibold tracking-[-0.015em] tabular-nums ${colour}`}>{props.value}</div>
      <div className={`mt-0.5 flex items-center gap-1.5 text-[12px] leading-4 ${props.tone === "red" ? "text-blocked" : props.tone === "amber" ? "text-limited" : "text-soft"}`}>
        {props.tone && <Mark state={props.tone} className="size-2.5" />}
        {props.detail}
      </div>
    </a>
  );
}
