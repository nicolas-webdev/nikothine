import { composing } from "../keyboard";
import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "../api";
import type { Data } from "../app";
import { AddServerDialog } from "../add-server";
import { Command } from "../ask";
import { type Candidate, engineError } from "../discover";
import { type PlaceState, type Show, type Sort, SHOWS, SORTS, candidateOf, fits, placeState, readOnly, sorted, stateText, statesOf } from "../mcp-list";
import { Copy } from "../open-agent";
import { Logo } from "../parts";
import { period } from "../preview";
import { link, useRoute } from "../route";
import { useStored } from "../stored";
import { ServerSets } from "./server-sets";
import { address } from "../machines";
import type { AgentId, ConnectorAccess, Server, ServerAction, ServerPlace } from "../types";
import { AgentTile, BrandTile, IconTile } from "../tile";
import { Badge, Button, EmptyState, Icon, Mark, Path, Segmented, Title, Toggle, Tool } from "../ui";
import { AGENT, list, number, plural, short } from "../words";
import { type ServerChange, ServerPreview, ZapierSetup } from "../zapier";
import { t } from "../i18n";

const PLACE_LABEL: Record<PlaceState, string> = {
  on: t("On"),
  off: t("Off"),
  unknown: t("Unknown"),
  unlisted: t("Not listed"),
};

const PLACE_MARK = { on: "green", off: "gray", unknown: "amber" } as const;

const CHEVRON = "size-4 motion-safe:transition-transform motion-safe:duration-150 [[open]>summary>&]:rotate-180";

const discover = () => (location.hash = link(["discover", "servers"]));

export function McpScreen({ data, filter }: { data: Data; filter: string | undefined }) {
  return filter === "sets" ? <ServerSets data={data} /> : <ServerList data={data} filter={filter} />;
}

function ServerList({ data, filter }: { data: Data; filter: string | undefined }) {
  const { destination } = useMachine();
  const { scan, home, changes } = data;
  const [action, setAction] = useState<ServerChange | null>(null);
  const [adding, setAdding] = useState<Candidate | null>(null);
  const route = useRoute();
  const wanted = route.query.get("q") ?? "";
  const [query, setQuery] = useState(wanted);
  const [savedShow, setSavedShow] = useStored<Show>("mcp-show", SHOWS, "all");
  // A link from Sync should reveal its registration even if the last visit
  // was filtered to e.g. servers that need a key. Preserve that preference.
  const [linkedShow, setLinkedShow] = useState<Show>("all");
  useEffect(() => { setQuery(wanted); setLinkedShow("all"); }, [wanted]);
  const show = wanted ? linkedShow : savedShow;
  const setShow = wanted ? setLinkedShow : setSavedShow;
  const [sort, setSort] = useStored<Sort>("mcp-sort", SORTS, "name");
  const field = useRef<HTMLInputElement>(null);
  const active = scan.agents.find((a) => a.id === filter)?.id;
  const servers = scan.servers.filter((s) => !active || s.places.some((p) => p.agent === active));
  const agents = scan.agents.map((a) => a.id);
  const incomplete = scan.problems.length > 0;
  const shown = sorted(servers.filter((s) => fits(s, query, show)), sort);
  const narrowed = query.trim() !== "" || show !== "all";
  const count = narrowed ? t("{shown} of {total}", { shown: number(shown.length), total: number(servers.length) }) : number(servers.length);
  const withKey = servers.filter((s) => s.needs.length > 0).length;
  const off = servers.filter((s) => s.places.some((p) => p.on === false)).length;
  const reset = () => {
    setQuery("");
    setShow("all");
  };
  // "/" puts the cursor in the filter, as in the lists of other Mac apps.
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (composing(event)) return;
      const typing = event.target instanceof Element && !!event.target.closest("input, textarea, select, [contenteditable='true']");
      if (event.key === "/" && !typing && !event.metaKey && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        field.current?.focus();
      }
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, []);
  return (
    <div className="mx-auto max-w-[920px]">
      <Title
        about={t("See which tools are configured on {machine}. Expand a server to check access.", { machine: destination ? address(destination) : t("this Mac") })}
        count={incomplete ? undefined : count}
        aside={<>
          <Button icon="profiles" onClick={() => { location.hash = link(["mcp", "sets"]); }}>{t("Server sets")}</Button>
          <Button main icon="plus" onClick={discover}>{t("Add a server")}</Button>
        </>}
      >
        {t("MCP servers")}
      </Title>
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
        <label className="flex shrink-0 items-center gap-2">
          <span className="sr-only">{t("Agent")}</span>
          <span className="relative">
            <select
              className="field-control cursor-pointer appearance-none pr-7"
              value={active ?? ""}
              onChange={(event) => {
                const id = event.target.value;
                location.hash = link(id ? ["mcp", id] : ["mcp"]);
              }}
            >
              <option value="">{t("All agents ({count})", { count: number(scan.servers.length) })}</option>
              {scan.agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} ({number(scan.servers.filter((s) => s.places.some((p) => p.agent === agent.id)).length)})
                </option>
              ))}
            </select>
            <Icon name="down" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-soft" />
          </span>
        </label>
        <div className="relative min-w-[150px] flex-1">
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-soft" />
          <input
            ref={field}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (composing(event.nativeEvent)) return;
              if (event.key === "Escape" && query) {
                event.preventDefault();
                setQuery("");
              }
            }}
            aria-label={t("Filter servers by name, address or agent")}
            placeholder={t("Filter servers  /")}
            className="quiet-input w-full pr-9 pl-8 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <Tool
              icon="close"
              label={t("Clear server filter")}
              iconClassName="size-3.5"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-0.5 -translate-y-1/2"
            />
          )}
        </div>
        <label className="flex shrink-0 items-center gap-2">
          <span className="sr-only">{t("Sort")}</span>
          <span className="relative">
            <select
              aria-label={t("Sort servers")}
              className="field-control cursor-pointer appearance-none pr-7"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
            >
              <option value="name">{t("By name")}</option>
              <option value="agents">{t("Most agents first")}</option>
            </select>
            <Icon name="down" className="pointer-events-none absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 text-soft" />
          </span>
        </label>
        {scan.servers.length > 0 && (
          <div className="@max-[765px]:basis-full">
            <Segmented<Show>
              label={t("Show")}
              value={show}
              options={{ all: t("All"), off: t("Off somewhere ({count})", { count: number(off) }), key: t("Needs a key ({count})", { count: number(withKey) }) }}
              onChange={setShow}
            />
          </div>
        )}
        <span role="status" className="sr-only">{t("{servers} shown", { servers: plural(shown.length, "server") })}</span>
      </div>
      {incomplete && (
        <p className="mb-3 flex items-start gap-2 text-[12px] leading-4 text-limited">
          <Icon name="warning" className="mt-px size-3.5 shrink-0" />
          {t("Some settings could not be read. This list may be incomplete.")}
        </p>
      )}
      {!servers.length ? (
        <EmptyState
          art="door"
          title={incomplete ? t("No servers found yet") : active ? t("{agent} has no MCP servers", { agent: AGENT[active] }) : t("No MCP servers yet")}
          actions={
            <>
              <Button main icon="plus" onClick={discover}>{t("Find a server")}</Button>
              {active && <Button onClick={() => (location.hash = link(["mcp"]))}>{t("Show all agents")}</Button>}
            </>
          }
        >
          {t("An MCP server lets an agent use an app or a tool. Find one in the official MCP registry, or paste the setup from its documentation.")}
        </EmptyState>
      ) : !shown.length ? (
        <EmptyState
          art="search"
          title={t("No matching servers")}
          actions={<Button onClick={reset}>{t("Show all servers")}</Button>}
        >
          <span className="[overflow-wrap:anywhere]">
            {noMatch(query.trim(), show)}
          </span>
        </EmptyState>
      ) : (
        <ul className="card overflow-hidden">
          {shown.map((server, i) => (
            <li key={server.identity_hash || `${server.name} ${server.target} ${i}`} className="[contain-intrinsic-size:auto_64px] [content-visibility:auto]">
              <Row server={server} agents={agents} home={home} filter={active} select={setAction} add={setAdding} busy={changes.busy} />
            </li>
          ))}
        </ul>
      )}
      {servers.length > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] leading-[18px] text-soft">
          <span className="flex items-center gap-1.5"><Mark state="green" className="size-2.5" />{t("On in its settings")}</span>
          <span className="flex items-center gap-1.5"><Mark state="gray" className="size-2.5" />{t("Off")}</span>
          <span className="flex items-center gap-1.5"><Mark state="amber" className="size-2.5" />{t("Unknown: the settings do not say")}</span>
          <span>{t("On does not prove that the server answers.")}</span>
        </p>
      )}
      <p className="mt-2 max-w-[70ch] text-[13px] leading-[18px] text-soft">
        {destination
          ? t("A successful check confirms access to the server. Individual tools may need more permissions. Connectors from an account such as claude.ai may only appear inside the agent. Server URLs and commands stay on that machine. Use the app there to copy other servers.")
          : t("A successful check confirms access to the server. Individual tools may need more permissions. Connectors from an account such as claude.ai may only appear inside the agent.")}
      </p>
      <a href={link(["gateway"])} className="group card mt-5 flex items-center gap-3 px-4 py-3 hover:bg-hover">
        <IconTile icon="globe" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] leading-5 font-semibold">{t("Shared connectors")}</span>
          <span className="mt-0.5 block text-[12px] leading-4 text-soft">{t("Sign in to your apps once in your own gateway, and choose what each agent may use.")}</span>
        </span>
        <span className="grid size-7 shrink-0 place-items-center text-soft group-hover:text-ink"><Icon name="next" /></span>
      </a>
      <ZapierSetup key={active ?? ""} data={data} filter={active} />
      {action && <ServerPreview data={data} action={action} close={() => setAction(null)} />}
      {adding && <AddServerDialog data={data} start={scan.agents.map((a) => a.id)} choice={{ candidate: adding, about: null }} remote={destination !== null} close={() => setAdding(null)} />}
    </div>
  );
}

/** Why the list is empty. Each case is a whole sentence of its own. */
function noMatch(query: string, show: Show): string {
  if (!query) {
    if (show === "off") return t("No server fits this filter among those that are off somewhere.");
    if (show === "key") return t("No server fits this filter among those that are waiting for a key.");
    return t("No server fits this filter.");
  }
  if (show === "off") return t("No server, address or agent contains “{query}” among those that are off somewhere.", { query });
  if (show === "key") return t("No server, address or agent contains “{query}” among those that are waiting for a key.", { query });
  return t("No server, address or agent contains “{query}”.", { query });
}

function from({ from: source }: ServerPlace): string {
  if (source.kind === "plugin") return t("Plugin {name}", { name: source.name });
  return source.kind === "settings" ? t("Its settings") : t("The settings of another app");
}

function Row({ server, agents, home, filter, select, add, busy }: {
  server: Server; agents: AgentId[]; home: string; filter: string | undefined;
  select(action: ServerAction): void; add(candidate: Candidate): void; busy: boolean;
}) {
  const { destination } = useMachine();
  const places = server.places.filter((place) => !filter || place.agent === filter);
  const states = statesOf(server, agents);
  const without = states.unlisted;
  const candidate = destination ? null : candidateOf(server);
  // Two registrations can have the same name but different commands. On
  // SSH the target is private, so identify the row by its agents and state.
  const target = destination ? null : server.remote ? server.target : t("Runs {target} on this Mac", { target: server.target });
  const name = filter ? places[0]?.name ?? server.name : server.name;
  return (
    <details open={!!filter}>
      <summary className="group flex min-h-16 items-center gap-3.5 px-4 py-3 hover:bg-hover focus-visible:-outline-offset-2">
        <BrandTile name={server.zapier ? "Zapier" : name} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15px] leading-5 font-semibold tracking-[-0.01em] [overflow-wrap:anywhere]">{name}</span>
            {server.needs.length > 0 && <Badge tone="limited">{t("Needs your key")}</Badge>}
            {server.zapier && <Badge>Zapier</Badge>}
          </span>
          {target && <span className="block truncate text-[13px] leading-[18px] text-soft">{target}</span>}
          <span className={target ? "sr-only" : "block text-[13px] leading-[18px] text-soft"}>{stateText(states)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
          {agents.map((id) => {
            const state = placeState(server.places, id);
            if (state === "unlisted") return (
              <span key={id} title={`${AGENT[id]} · ${PLACE_LABEL[state]}`} className="hidden size-7 place-items-center @min-[600px]:grid"><span className="h-[3px] w-2 rounded-full bg-edge" /></span>
            );
            return (
              <span key={id} title={`${AGENT[id]} · ${PLACE_LABEL[state]}`} className="relative">
                <AgentTile id={id} size="sm" className={state === "off" ? "opacity-40 grayscale" : ""} />
                {state !== "on" && <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-raised"><Mark state={PLACE_MARK[state]} className="size-3" /></span>}
              </span>
            );
          })}
        </span>
        <span className="grid size-7 shrink-0 place-items-center rounded-control text-soft transition-colors duration-100 group-hover:text-ink">
          <Icon name="down" className={CHEVRON} />
        </span>
      </summary>
      <div className="border-t border-rule bg-side/40 py-3 pr-4 pl-[66px]">
        <h3 className="sr-only">{t("Where it is set up")}</h3>
        <ul className="divide-y divide-rule">
          {places.map((place) => (
            <PlaceRow key={`${place.agent} ${place.name} ${place.path} ${place.editable}`} place={place} server={server} home={home} busy={busy} select={select} />
          ))}
        </ul>
        {server.needs.length > 0 && (
          <div className="mt-1 rounded-[10px] border border-limited/25 bg-limited/5 px-3.5 py-3">
            <p className="flex items-start gap-2 text-[13px] leading-5 font-medium">
              <Icon name="info" className="mt-0.5 size-4 shrink-0 text-limited" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{server.needs.length === 1 ? t("It needs your own key: {keys}", { keys: list(server.needs) }) : t("It needs your own keys: {keys}", { keys: list(server.needs) })}</span>
            </p>
            <p className="mt-1 pl-6 text-[13px] leading-[18px] text-soft">
              {t("The scan shows names only. Set up access separately in each agent on each machine.")}
            </p>
          </div>
        )}
        {!destination && !server.zapier && (server.share || server.add.length > 0) && (
          <Share server={server} without={without} candidate={candidate} add={add} />
        )}
        {!destination && !server.zapier && !server.share && server.needs.length === 0 && without.length > 0 && (
          <p className="mt-3 border-t border-rule pt-2.5 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">
            {t("This entry may hold a key, so nikothine does not copy or add it. Set it up in the other agent yourself.")}
          </p>
        )}
      </div>
    </details>
  );
}

function PlaceRow({ place, server, home, busy, select }: {
  place: ServerPlace; server: Server; home: string; busy: boolean; select(action: ServerAction): void;
}) {
  const { api, destination } = useMachine();
  const [error, setError] = useState<string | null>(null);
  const switchable = place.editable && place.on !== null;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 py-2.5">
      <AgentTile id={place.agent} size="sm" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <a className="font-medium hover:underline" href={link(["agents", place.agent])}>{AGENT[place.agent]}</a>
          {place.name !== server.name && <span className="text-soft [overflow-wrap:anywhere]">{t("as {name}", { name: place.name })}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] leading-4 text-soft">
          <span>{from(place)} ·</span>
          {destination ? (
            <Path>{short(place.path, home)}</Path>
          ) : (
            <button
              type="button"
              title={t("Show the settings file in Finder")}
              onClick={() => void api.show(place.path).then(() => setError(null), (e) => setError(engineError(e)))}
              className="rounded-[5px] text-left hover:text-ink hover:underline"
            >
              <Path>{short(place.path, home)}</Path>
            </button>
          )}
        </div>
        <ConnectionTest key={place.connection_test ?? ""} place={place} remote={server.remote} />
        {!switchable && <p className="mt-1 text-[13px] leading-[18px] text-soft">{readOnly(place)}</p>}
        {error && <p role="alert" className="mt-1 text-[12px] leading-4 text-blocked">{error}{period(error)}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3 pt-0.5">
        <span className="flex items-center gap-1.5 text-[12px] text-soft">
          <Mark state={place.on === null ? "amber" : place.on ? "green" : "gray"} className="size-2.5" />
          {place.on === null ? t("Unknown") : place.on ? t("On") : t("Off")}
        </span>
        {switchable ? (
          <span title={!desktop ? t("Switches work in the app") : place.on ? t("Turn off after a preview") : t("Turn on after a preview")}>
            <Toggle
              label={t("{name} in {agent}", { name: place.name, agent: AGENT[place.agent] })}
              on={place.on!}
              disabled={busy || !desktop}
              onChange={(enabled) => select({ agent: place.agent, name: place.name, path: place.path, enabled, expected: server.identity_hash })}
            />
          </span>
        ) : (
          <span className="text-[12px] text-soft">{t("Read only")}</span>
        )}
      </div>
    </li>
  );
}

/** Adds the server to more agents here, or gives its setup to someone else. */
function Share({ server, without, candidate, add }: {
  server: Server; without: AgentId[]; candidate: Candidate | null; add(candidate: Candidate): void;
}) {
  const [wanted, setWanted] = useState<AgentId | null>(null);
  const chosen = server.add.find((a) => a.agent === wanted) ?? server.add[0];
  return (
    <div className="mt-3 border-t border-rule pt-3">
      <h3 className="text-[13px] leading-5 font-semibold">{t("Use it in more agents")}</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {candidate && without.length > 0 && (
          <Button variant="tinted" size="sm" icon="plus" onClick={() => add(candidate)}>
            {without.length === 1 ? t("Add to {agent}…", { agent: AGENT[without[0]!] }) : t("Add to other agents…")}
          </Button>
        )}
        {server.share && (
          <Copy size="sm" icon="copy" text={server.share} title={t("Copies its MCP JSON, without any key")}>{t("Copy setup")}</Copy>
        )}
      </div>
      <p className="mt-1.5 text-[13px] leading-[18px] text-soft">
        {candidate && without.length > 0
          ? server.share
            ? t("You choose the agents and see every change first. You can undo it. Copy setup gives you its MCP JSON, to send to someone or paste in another app.")
            : t("You choose the agents and see every change first. You can undo it.")
          : server.share ? t("Copy setup gives you its MCP JSON, to send to someone or paste in another app.") : ""}
      </p>
      {chosen && (
        <details className="group/cmd mt-2.5">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-[6px] text-[12px] leading-5 font-medium text-accent hover:underline [&::-webkit-details-marker]:hidden">
            <Icon name="next" className="size-3 motion-safe:transition-transform group-open/cmd:rotate-90" />
            {t("Or use the agent’s own command")}
          </summary>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {server.add.map(({ agent }) => (
              <button
                key={agent}
                type="button"
                aria-pressed={agent === chosen.agent}
                onClick={() => setWanted(agent)}
                className="flex h-8 items-center gap-1.5 rounded-control border border-transparent bg-field px-2.5 text-[13px] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink aria-pressed:border-edge aria-pressed:bg-chosen aria-pressed:font-medium aria-pressed:text-ink"
              >
                <Logo id={agent} />
                {AGENT[agent]}
              </button>
            ))}
          </div>
          <div className="mt-2.5">
            <Command key={chosen.command} command={chosen.command} />
          </div>
          <p className="mt-2 text-[13px] leading-[18px] text-soft">
            {server.remote
              ? t("It runs in a Terminal window that you can see. nikothine cannot undo a command. {agent} may ask you to sign in to the server.", { agent: AGENT[chosen.agent] })
              : t("It runs in a Terminal window that you can see. nikothine cannot undo a command.")}
          </p>
        </details>
      )}
    </div>
  );
}

type TestState = ConnectorAccess | "ready" | "testing" | "failed";

const ACCESS: Record<TestState, [label: string, next: string]> = {
  ready: [t("Registered · Not tested"), t("Test connection can send the configured token once to this server. nikothine does not save it.")],
  testing: [t("Testing…"), ""],
  failed: [t("Unknown · Check failed"), t("nikothine could not get a result from this machine. Reconnect or refresh and try again.")],
  working: [t("Working"), t("The server accepted the token and initialized MCP.")],
  expired: [t("Expired"), t("Renew the token and update the configured environment variable on this machine.")],
  revoked: [t("Revoked"), t("Request access from the provider and update the token on this machine.")],
  rejected: [t("Access rejected"), t("Check that the configured token belongs to this service and account.")],
  missing_credential: [t("Token missing"), t("The configured environment variable is missing or empty. Make it available to nikothine on this machine and restart the session.")],
  invalid_credential: [t("Invalid token format"), t("Check the configured variable for extra spaces, line breaks or a Bearer prefix. No token was sent.")],
  authentication_required: [t("Authentication required"), t("The server still requests authentication. Check the token and sign-in method with the provider.")],
  forbidden: [t("Access forbidden"), t("Check account permissions and required scopes with the service administrator.")],
  unreachable: [t("Server unreachable"), t("Check the network, VPN and TLS connection from this machine, then retry.")],
  unavailable: [t("Service unavailable"), t("The server timed out, limited requests or reported an error. Try again later.")],
  unsupported: [t("Check unavailable"), t("Refresh the registration. The check needs a supported endpoint that requests a bearer token.")],
  unexpected_response: [t("Unexpected reply"), t("The server did not return a valid MCP handshake. Check its endpoint in the agent.")],
  unknown: [t("Unknown"), t("The check could not finish. Refresh this machine and retry, or check access in the agent.")],
};

function unavailable(place: ServerPlace, remote: boolean): string {
  // Reasons that turning the server on would not remove come first.
  if (!remote) return t("Local commands are never started by a check. Test in the agent.");
  if (place.from.kind !== "settings") return t("Check access in the plugin or app that manages this server.");
  if (place.agent !== "codex" && place.agent !== "claude_code") return t("Only Codex and Claude Code support this check. Verify access in the agent’s MCP settings.");
  if (place.on === false) return t("Server is off. Enable it in the agent before testing.");
  if (place.on === null) return t("Check whether this server is enabled in the agent.");
  return t("Checks need a unique Figma, Linear, Notion or Zapier entry with a bearer token variable. Check OAuth sign-in inside the agent.");
}

function ConnectionTest({ place, remote }: { place: ServerPlace; remote: boolean }) {
  const { api } = useMachine();
  const [result, setResult] = useState<TestState>("ready");
  const service = place.connection_test;
  const [label, next] = service ? ACCESS[result] : [t("Check unavailable"), unavailable(place, remote)];
  const mark = result === "working" ? "green" : ["ready", "testing", "unknown"].includes(result) ? "gray" : "amber";
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] leading-4 text-soft">
      <div role="status" className="min-w-0 flex-1 basis-48">
        <span className="flex items-center gap-1.5">
          <Mark state={mark} className="size-2.5" />
          {label}
        </span>
        {next && <p className="mt-1">{next}</p>}
      </div>
      {service && (
        <Button
          size="sm"
          disabled={result === "testing"}
          label={t("Test {name} connection in {agent}", { name: place.name, agent: AGENT[place.agent] })}
          onClick={async () => {
            setResult("testing");
            try {
              const answer = await api.connectorAccess(place.agent, place.name, service);
              setResult(Object.hasOwn(ACCESS, answer) ? answer : "unknown");
            } catch {
              setResult("failed");
            }
          }}
        >
          {t("Test connection")}
        </Button>
      )}
    </div>
  );
}
