import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { Dialog, Part } from "../dialog";
import { ENDED, GATEWAY_DEPLOY, GATEWAY_DOCS, GATEWAY_EXAMPLE, HEALTH, SETUP, accessEnded, addable, claimAccess, gatewayAddress, gatewayPairing, gatewayPoll, hostOf, ownedGateways, requestAccess, restorable, settledStatus, unlisted } from "../gateway";
import { address } from "../machines";
import { Copy } from "../open-agent";
import { AgentPicker, Failed, PreviewBox, period, useLook } from "../preview";
import { engineError } from "../discover";
import { AgentTile, BrandTile, IconTile } from "../tile";
import type { AgentId, GatewayAccess, GatewayConnection, GatewayPairing, GatewayStatus, Preview, Receipt } from "../types";
import { Badge, Button, Heading, Icon, Mark, type MarkState, Message, Notice, Skeleton, Title, Tool } from "../ui";
import { AGENT, list, plural, sentence } from "../words";
import { ZapierSetup } from "../zapier";
import { rich, t } from "../i18n";

const said = (error: unknown) => {
  const why = sentence(engineError(error));
  return `${why}${period(why)}`;
};
const tools = (count: number | null) => (count === null ? t("Tools not counted yet") : plural(count, "tool"));
const REMOTE = `nikothine gateway connect ${GATEWAY_EXAMPLE}`;

export function GatewayScreen({ data }: { data: Data }) {
  const { destination } = useMachine();
  return (
    <div className="mx-auto max-w-[820px]">
      {destination ? (
        <>
          <Title>{t("Shared connectors")}</Title>
          <Notice title={t("Connect {machine} on that machine", { machine: address(destination) })}>
            <p>{t("Each machine connects to your gateway itself, and its access stays there. Run this in a terminal on {machine}:", { machine: address(destination) })}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[10px] bg-field px-3 py-2">
              <code className="min-w-0 flex-1 cursor-text font-mono text-[12px] text-ink select-text">{REMOTE}</code>
              <Copy text={REMOTE} size="sm" icon="copy">{t("Copy")}</Copy>
            </div>
            <p className="mt-3">{rich("Put the address of your own gateway in place of {host}. Then {command} adds it to the agents there.", { host: hostOf(GATEWAY_EXAMPLE), command: <Message>{"`nikothine gateway install`"}</Message> })}</p>
          </Notice>
        </>
      ) : (
        <LocalGateway data={data} />
      )}
    </div>
  );
}

function LocalGateway({ data }: { data: Data }) {
  const { api } = useMachine();
  const [status, setStatus] = useState<GatewayStatus | null>(null);
  const [pairing, setPairing] = useState<GatewayPairing | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [typed, setTyped] = useState("");
  const [owned, setOwned] = useState<string[]>([]);
  const [picked, setPicked] = useState<"zapier" | "own" | null>(null);
  const [dialog, setDialog] = useState<"add" | "leave" | "remove" | null>(null);
  const [leftover, setLeftover] = useState<AgentId[]>([]);
  const turn = useRef(0);
  const opening = useRef(false);

  const read = useCallback(async () => {
    const mine = ++turn.current;
    setReading(true);
    try {
      const [now, waiting] = await Promise.all([settledStatus(api.gateway), gatewayPairing(api.gateway)]);
      // Entries that an earlier connection left in agents.
      const [left, keys] = now.state === "disconnected"
        ? await Promise.all([api.gateway<AgentId[]>({ op: "installed" }).catch(() => []), ownedGateways(api.gateway)])
        : [[], []];
      if (mine !== turn.current) return;
      setLeftover(left);
      setOwned(keys);
      setStatus(now);
      setPairing(waiting);
      setUnread(null);
      return now;
    } catch (e) {
      if (mine === turn.current) setUnread(said(e));
    } finally {
      if (mine === turn.current) setReading(false);
    }
  }, [api]);

  // A new scan follows every change and undo, and ⌘R.
  useEffect(() => {
    void read();
    return () => { turn.current++; };
  }, [read, data.scan]);

  // Coming back from the dashboard shows what changed there, and coming back from the terminal
  // shows a gateway set up there.
  const settled = (status?.state === "connected" || status?.state === "disconnected") && !pairing;
  useEffect(() => {
    if (!settled) return;
    const again = () => void read();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [settled, read]);

  useEffect(() => {
    if (!pairing) return;
    let live = true;
    let timer = 0;
    const ask = async () => {
      try {
        const answer = await gatewayPoll(api.gateway);
        if (!live) return;
        if (answer === "pending") {
          timer = window.setTimeout(ask, Math.max(1, pairing.interval) * 1000);
          return;
        }
        if (answer !== "approved") setError(ENDED[answer]);
      } catch (e) {
        if (!live) return;
        setError(said(e));
      }
      setPairing(null);
      void read();
    };
    timer = window.setTimeout(ask, Math.min(1, pairing.interval) * 1000);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, pairing, read]);

  // While the owner decides about an agent, ask now and then.
  const pending = status?.state === "connected" ? status.pending_agents.join() : "";
  useEffect(() => {
    if (!pending) return;
    const agents = pending.split(",") as AgentId[];
    let live = true;
    let timer = 0;
    const ask = async () => {
      const answers = await Promise.all(agents.map((agent) => claimAccess(api.gateway, agent).catch(() => null)));
      if (!live) return;
      const ended = answers.flatMap((a, i) => (a && a.status !== "pending" ? [{ agent: agents[i]!, how: a.status }] : []));
      if (!ended.length) {
        timer = window.setTimeout(ask, 3000);
        return;
      }
      const now = await read();
      for (const { agent, how } of ended) {
        if (how === "approved") continue;
        // Another read may have fetched it first.
        const has = now?.state === "connected" && now.agents.some((a) => a.agent === agent && a.enabled && a.setup !== "no_access");
        if (how === "denied" || !has) setError(accessEnded(agent, how));
      }
      if (live) timer = window.setTimeout(ask, 3000);
    };
    timer = window.setTimeout(ask, 3000);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, pending, read]);

  // With a saved owner key this waits for Touch ID and signs in. The link stays out of the window.
  const open = (url: string) => {
    if (opening.current) return;
    opening.current = true;
    setError(null);
    api.openGateway(url).catch((e) => setError(said(e))).finally(() => { opening.current = false; });
  };
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(said(e));
    } finally {
      setBusy(false);
    }
  };
  const connect = (url: string) => act(async () => {
    const started = await api.gateway<GatewayPairing>({ op: "connect", url: gatewayAddress(url) });
    turn.current++;
    setReading(false);
    setPicked("own");
    setPairing(started);
    open(started.verify_url);
  });
  const cancel = () => act(async () => {
    setPairing(null);
    setPicked("own");
    await api.gateway({ op: "cancel" });
    await read();
  });
  const leave = (local: boolean, stamp: string | null) => act(async () => {
    setDialog(null);
    await api.gateway({ op: "disconnect", local });
    setPicked("own");
    // Only once disconnected, so that a failure leaves the agents as they were.
    if (stamp !== null) await data.changes.perform(() => api.gateway<Receipt>({ op: "uninstall", stamp }));
    await read();
  });
  const request = (agent: AgentId) => act(async () => {
    const answer: GatewayAccess = await requestAccess(api.gateway, agent);
    if (answer.status === "pending") open(answer.approvals_url);
    if (answer.status === "denied" || answer.status === "none") setError(accessEnded(agent, answer.status));
    await read();
  });

  const problem = error && <div className="mb-4"><Failed>{error}</Failed></div>;

  if (unread && !status) {
    return (
      <>
        <Title>{t("Shared connectors")}</Title>
        <Notice title={t("Shared connectors could not be read")} action={<Button icon="reload" disabled={reading} onClick={() => void read()}>{t("Try again")}</Button>}>
          <Message>{unread}</Message>
        </Notice>
      </>
    );
  }
  if (!status) {
    return (
      <>
        <Title>{t("Shared connectors")}</Title>
        <Skeleton lines={4} />
      </>
    );
  }
  if (pairing) {
    return (
      <>
        <Title>{t("Shared connectors")}</Title>
        {problem}
        <section className="max-w-xl panel p-6" aria-labelledby="pairing-title">
          <h2 id="pairing-title" className="text-[17px] leading-6 font-semibold">{t("Approve this Mac in your browser")}</h2>
          <p className="mt-1 text-soft">{t("Check that {host} shows the same code, then choose which agents get access.", { host: hostOf(pairing.verify_url) })}</p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <output aria-label={t("Pairing code")} className="cursor-text rounded-[12px] bg-field px-4 py-2.5 font-mono text-[26px] leading-8 font-semibold tracking-[0.08em] select-text">
              {pairing.code}
            </output>
            <Copy text={pairing.code} icon="copy" size="sm">{t("Copy code")}</Copy>
          </div>
          <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-soft">
            <Icon name="clock" className="size-3.5" />
            {t("Waiting for approval. The code works for {minutes}.", { minutes: plural(Math.max(1, Math.ceil(pairing.expires_in / 60)), "minute") })}
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button main icon="open" onClick={() => open(pairing.verify_url)}>{t("Open browser")}</Button>
            <Button disabled={busy} onClick={() => void cancel()}>{t("Cancel")}</Button>
          </div>
        </section>
      </>
    );
  }

  if (status.state === "disconnected") {
    const fresh = !owned.length;
    // Neither way is chosen for someone new. One that is already set up opens by itself.
    const way = picked ?? (!fresh ? "own" : data.scan.servers.some((s) => s.zapier) ? "zapier" : null);
    return (
      <>
        <Title about={t("Sign in to your apps once, for every agent. Choose where to keep them.")}>{t("Shared connectors")}</Title>
        <div role="group" aria-label={t("Ways to share connectors")} className="grid gap-3 @min-[520px]:grid-cols-2">
          <Choice id="zapier" on={way === "zapier"} pick={() => setPicked("zapier")} tile={<BrandTile name="Zapier" size="lg" />} name="Zapier MCP" kind={t("Ready-made, nothing to host")}>
            {t("Zapier keeps your sign-ins. Every agent on a Zapier server gets the same actions.")}
          </Choice>
          <Choice id="own" on={way === "own"} pick={() => setPicked("own")} tile={<IconTile icon="globe" size="lg" />} name={t("Your own gateway")} kind={t("Self-hosted")}>
            {t("You run the gateway and choose in its dashboard what each agent may use.")}
          </Choice>
        </div>
        {way === "zapier" && <ZapierSetup data={data} open className="mt-4" />}
        {way === "own" && (
          <section className="mt-4 panel p-6" aria-labelledby="connect-title">
            <h2 id="connect-title" className="text-[17px] leading-6 font-semibold">{fresh ? t("Set up your own gateway") : t("Connect your gateway")}</h2>
            {!fresh && (
              <ul className="mt-4 card overflow-hidden" aria-label={t("Your gateways")}>
                {owned.map((url) => (
                  <Row key={url} tile={null} name={hostOf(url)} about={t("Owner key saved on this Mac")}>
                    <Button size="sm" icon="open" label={owned.length > 1 ? t("Open dashboard of {host}", { host: hostOf(url) }) : undefined} onClick={() => open(`${url}/`)}>{t("Open dashboard")}</Button>
                    <Button size="sm" main disabled={busy} label={t("Connect to {host}", { host: hostOf(url) })} onClick={() => void connect(url)}>{t("Connect")}</Button>
                  </Row>
                ))}
              </ul>
            )}
            {fresh && (
              <>
                <p className="mt-1 text-pretty text-soft">{t("Either way you choose a password during setup, which you then use to sign in to the gateway.")}</p>
                <div className="mt-4 grid gap-3 @min-[520px]:grid-cols-2">
                  <Hosting name={t("Docker or your own server")} action={<Button icon="open" onClick={() => open(GATEWAY_DOCS)}>{t("Read the setup guide")}</Button>}>
                    {t("Run it with Docker or Node.js on a machine you control.")}
                  </Hosting>
                  <Hosting name={t("One-click cloud deploy")} action={<Button icon="open" onClick={() => open(GATEWAY_DEPLOY)}>{t("Deploy to Vercel")}</Button>}>
                    {t("Create a copy in your own Vercel account.")}
                  </Hosting>
                </div>
              </>
            )}
            <div className={fresh ? "mt-5 border-t border-rule pt-4" : "mt-5"}>
              <form onSubmit={(e) => { e.preventDefault(); if (typed.trim() && !busy) void connect(typed); }}>
                <label htmlFor="gateway-url" className="mb-1.5 block text-[12px] leading-4 font-medium text-soft">{t("Gateway address")}</label>
                <div className="flex gap-2">
                  <input id="gateway-url" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={GATEWAY_EXAMPLE}
                    inputMode="url" spellCheck={false} autoComplete="off" autoCapitalize="off" aria-describedby="gateway-hint" className="field-control min-w-0 flex-1" />
                  <Button main={fresh} disabled={!typed.trim() || busy} onClick={() => void connect(typed)}>{busy ? t("Connecting…") : t("Connect")}</Button>
                </div>
              </form>
              {error && <div className="mt-3"><Failed>{error}</Failed></div>}
              <p id="gateway-hint" className="mt-3 text-pretty text-[12px] leading-4 text-soft">{fresh ? t("Paste the address of your new or existing gateway. Your browser opens so that you can approve this Mac.") : t("Your browser opens so that you can approve this Mac.")}</p>
            </div>
          </section>
        )}
        {leftover.length > 0 && (
          <Notice className="mt-4" title={t("Old entries in your agents")} action={<Button disabled={data.changes.busy} onClick={() => setDialog("remove")}>{t("Remove entries…")}</Button>}>
            {leftover.length === 1
              ? t("{agents} still has the nikothine server. It works again once you connect.", { agents: list(leftover.map((id) => AGENT[id])) })
              : t("{agents} still have the nikothine server. It works again once you connect.", { agents: list(leftover.map((id) => AGENT[id])) })}
          </Notice>
        )}
        {dialog === "remove" && <RemoveDialog data={data} close={() => setDialog(null)} />}
      </>
    );
  }

  const leaving = dialog === "leave" && (
    <LeaveDialog data={data} status={status} close={() => setDialog(null)} leave={(local, stamp) => void leave(local, stamp)} />
  );

  if (status.state === "revoked") {
    return (
      <>
        <Title>{t("Shared connectors")}</Title>
        {problem}
        <Notice title={t("This Mac no longer has access")} action={<>
          <Button main disabled={busy} onClick={() => void connect(status.url)}>{busy ? t("Connecting…") : t("Connect again")}</Button>
          <Button disabled={busy} onClick={() => setDialog("leave")}>{t("Forget this gateway…")}</Button>
        </>}>
          {t("{host} revoked or no longer knows {machine}. Agents here cannot use its connectors until you connect again.", { host: hostOf(status.url), machine: status.machine })}
        </Notice>
        {leaving}
      </>
    );
  }
  if (status.state === "unreachable") {
    return (
      <>
        <Title>{t("Shared connectors")}</Title>
        {problem}
        <Notice title={t("The gateway is not answering")} action={<>
          <Button main icon="reload" disabled={reading || busy} onClick={() => void read()}>{reading ? t("Checking…") : t("Try again")}</Button>
          <Button disabled={busy} onClick={() => setDialog("leave")}>{t("Forget on this Mac…")}</Button>
        </>}>
          <p>{said(status.reason)}</p>
          <p className="mt-1">{t("{machine} stays connected to {host}. Check your network or whether the gateway is running.", { machine: status.machine, host: hostOf(status.url) })}</p>
        </Notice>
        {leaving}
      </>
    );
  }

  const ready = addable(status);
  const dashboard = () => open(status.dashboard_url);
  const others = unlisted(status, data.scan.agents.map((a) => a.id));
  const access = (agent: AgentId, restore: boolean) => {
    if (status.pending_agents.includes(agent)) {
      return <>
        <State mark="amber">{t("Waiting for approval")}</State>
        <Button size="sm" icon="open" label={t("Approve {agent} in the dashboard", { agent: AGENT[agent] })} onClick={() => open(status.approvals_url)}>{t("Approve")}</Button>
      </>;
    }
    if (status.claimable_agents.includes(agent)) {
      return <Button size="sm" disabled={busy} onClick={() => void act(async () => { await claimAccess(api.gateway, agent); await read(); })}>{t("Finish setup")}</Button>;
    }
    const name = { agent: AGENT[agent] };
    return <Button size="sm" disabled={busy} label={restore ? t("Restore access for {agent}", name) : t("Request access for {agent}", name)} onClick={() => void request(agent)}>{restore ? t("Restore access") : t("Request access")}</Button>;
  };
  return (
    <>
      <Title about={t("Apps you signed in to once, shared with the agents you allow.")} aside={<>
        <Tool icon="reload" label={t("Check the gateway again")} disabled={reading} iconClassName={reading ? "spin-slow" : ""} onClick={() => { setError(null); void read(); }} />
        <Button icon="open" onClick={dashboard}>{t("Open dashboard")}</Button>
      </>}>
        {t("Shared connectors")}
      </Title>
      {problem}
      {unread && <div className="mb-4"><Failed>{unread}</Failed></div>}
      <ul className="card overflow-hidden">
        <Row tile={<IconTile icon="laptop" tone="quiet" />} name={status.machine} about={t("This Mac · {host}", { host: hostOf(status.url) })}>
          <State mark="green">{t("Connected")}</State>
        </Row>
        {status.pending_approvals > 0 && (
          <Row tile={<IconTile icon="shield" tone="amber" />} name={t("{approvals} waiting", { approvals: plural(status.pending_approvals, "approval") })} about={t("Review requests from your agents in the dashboard.")}>
            <Button size="sm" icon="open" onClick={() => open(status.approvals_url)}>{t("Review")}</Button>
          </Row>
        )}
      </ul>

      <Heading aside={status.connectors.length ? plural(status.connectors.length, "connector") : undefined}>{t("Connectors")}</Heading>
      {status.connectors.length ? (
        <ul className="card overflow-hidden" aria-label={t("Connectors")}>
          {status.connectors.map((c) => (
            <Row key={c.id} tile={<BrandTile name={c.name} />} name={c.name} about={tools(c.tools)}>
              <State mark={HEALTH[c.status].mark}>{HEALTH[c.status].text}</State>
            </Row>
          ))}
        </ul>
      ) : (
        <p className="rounded-[12px] bg-field px-4 py-3 text-soft">{t("No connectors yet. Add them in the dashboard.")}</p>
      )}

      <Heading aside={<Button main={ready.length > 0} icon="plus" disabled={!ready.length || data.changes.busy} onClick={() => setDialog("add")}>{t("Add to agents…")}</Button>}>
        {t("Agents")}
      </Heading>
      {status.agents.length || others.length ? (
        <ul className="card overflow-hidden" aria-label={t("Agents with access")}>
          {status.agents.map((a) => (
            <Row key={a.agent} tile={<AgentTile id={a.agent} />} name={AGENT[a.agent]} about={`${a.profile ?? t("No profile")} · ${tools(a.tools)}`}>
              {!a.enabled && !status.pending_agents.includes(a.agent) && <Badge>{t("Access revoked")}</Badge>}
              {restorable(status, a) || status.pending_agents.includes(a.agent) || status.claimable_agents.includes(a.agent)
                ? access(a.agent, !a.enabled)
                : <State mark={a.setup === "added" ? "green" : a.setup === "off" ? "amber" : "gray"}>{SETUP[a.setup]}</State>}
            </Row>
          ))}
          {others.map((id) => (
            <Row key={id} tile={<AgentTile id={id} />} name={AGENT[id]} about={t("No access on this Mac")}>
              {access(id, false)}
            </Row>
          ))}
        </ul>
      ) : (
        <p className="rounded-[12px] bg-field px-4 py-3 text-soft">{status.can_add ? t("No agent has access on this Mac.") : t("No agent has access on this Mac. Disconnect and connect again to choose agents.")}</p>
      )}
      <p className="mt-3 text-[13px] leading-[18px] text-soft">{status.can_add ? t("You approve access and change profiles in the dashboard.") : t("Change profiles and access in the dashboard.")}</p>

      <div className="mt-10 border-t border-rule pt-5">
        <Button variant="danger" disabled={busy} onClick={() => setDialog("leave")}>{t("Disconnect this Mac…")}</Button>
      </div>
      {dialog === "add" && <AddDialog data={data} connection={status} close={() => setDialog(null)} />}
      {leaving}
    </>
  );
}

function Row({ tile, name, about, children }: { tile: ReactNode; name: string; about: string; children: ReactNode }) {
  return (
    <li className="flex min-h-[60px] flex-wrap items-center gap-x-3.5 gap-y-1.5 px-4 py-2.5">
      {tile}
      <span className="min-w-0 flex-1 basis-40">
        <span className="block text-[14px] leading-5 font-medium [overflow-wrap:anywhere]">{name}</span>
        <span className="block text-[12px] leading-4 text-soft [overflow-wrap:anywhere]">{about}</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </li>
  );
}

function State({ mark, children }: { mark: MarkState; children: ReactNode }) {
  return (
    <span className={`flex items-center gap-1.5 text-[13px] ${mark === "gray" ? "text-soft" : ""}`}>
      <Mark state={mark} className="size-2.5" />
      {children}
    </span>
  );
}

function AddDialog({ data, connection, close }: { data: Data; connection: GatewayConnection; close(): void }) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const open = addable(connection).map((a) => a.agent);
  const having = connection.agents.filter((a) => a.setup === "added" || a.setup === "off").map((a) => a.agent);
  const listed = connection.agents.map((a) => a.agent).filter((id) => open.includes(id) || having.includes(id));
  const [wanted, choose] = useState<AgentId[]>(open);
  const chosen = open.filter((id) => wanted.includes(id));
  const look = useLook(chosen.length ? chosen.join() : null, () => api.gateway<Preview>({ op: "preview", agents: chosen }));
  const preview = look && "preview" in look ? look.preview : null;
  return (
    <Dialog frame={frame} title={t("Add shared connectors")} tile={<IconTile icon="globe" size="lg" />} onClose={close}
      confirm={chosen.length > 1 ? t("Add to {count} agents", { count: chosen.length }) : t("Add")}
      note={!chosen.length ? t("Choose at least one agent.") : t("You can undo this.")}
      onConfirm={preview && !data.changes.busy ? () => {
        void data.changes.perform(() => api.gateway<Receipt>({ op: "install", agents: chosen, stamp: preview.stamp }));
        frame.current?.close();
      } : null}>
      <div className="@container">
        <AgentPicker agents={listed} chosen={chosen} having={having} onChange={choose} />
      </div>
      {chosen.length > 0 && (
        <>
          <Part>{t("What changes")}</Part>
          <PreviewBox look={look} home={data.home} />
        </>
      )}
    </Dialog>
  );
}

function RemoveDialog({ data, close }: { data: Data; close(): void }) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const look = useLook("remove", () => api.gateway<Preview>({ op: "preview_uninstall" }));
  const preview = look && "preview" in look ? look.preview : null;
  return (
    <Dialog frame={frame} title={t("Remove shared connectors from agents")} tile={<IconTile icon="globe" size="lg" />} onClose={close}
      confirm={t("Remove")} destructive note={t("You can undo this.")}
      onConfirm={preview && !data.changes.busy ? () => {
        void data.changes.perform(() => api.gateway<Receipt>({ op: "uninstall", stamp: preview.stamp }));
        frame.current?.close();
      } : null}>
      <PreviewBox look={look} home={data.home} />
    </Dialog>
  );
}

function LeaveDialog({ data, status, close, leave }: {
  data: Data; status: Exclude<GatewayStatus, { state: "disconnected" }>; close(): void; leave(local: boolean, stamp: string | null): void;
}) {
  const { api } = useMachine();
  const frame = useRef<HTMLDialogElement>(null);
  const [having, setHaving] = useState<AgentId[]>([]);
  const [remove, setRemove] = useState(false);
  useEffect(() => {
    let live = true;
    api.gateway<AgentId[]>({ op: "installed" }).then((ids) => { if (live) setHaving(ids); }, () => {});
    return () => { live = false; };
  }, [api]);
  const look = useLook(remove ? "remove" : null, () => api.gateway<Preview>({ op: "preview_uninstall" }));
  const preview = look && "preview" in look ? look.preview : null;
  const host = hostOf(status.url);
  const words: Record<typeof status.state, [title: string, text: string, confirm: string, confirmAndRemove: string]> = {
    connected: [t("Disconnect this Mac?"), t("{host} revokes the access of {machine}, and this Mac forgets it. Agents here stop reaching your shared connectors.", { host, machine: status.machine }), t("Disconnect"), t("Disconnect and remove")],
    revoked: [t("Forget this gateway?"), t("This Mac forgets {host}. You can connect again at any time.", { host }), t("Forget"), t("Forget and remove")],
    unreachable: [t("Forget the gateway on this Mac?"), t("This Mac forgets its access, but {host} is not told. Revoke {machine} in the dashboard as well.", { host, machine: status.machine }), t("Forget"), t("Forget and remove")],
  };
  const [title, text, confirm, confirmAndRemove] = words[status.state];
  const local = status.state === "unreachable";
  return (
    <Dialog frame={frame} title={title} confirm={remove ? confirmAndRemove : confirm} destructive onClose={close}
      note={remove ? t("You can undo the removal.") : undefined}
      onConfirm={!remove ? () => leave(local, null) : preview && !data.changes.busy ? () => leave(local, preview.stamp) : null}>
      <p className="text-soft [overflow-wrap:anywhere]">{text}</p>
      {having.length > 0 && (
        <label className="mt-4 flex items-start gap-2.5 text-[13px] leading-5">
          <input type="checkbox" checked={remove} onChange={(e) => setRemove(e.target.checked)} className="mt-1 accent-(--action)" />
          <span>
            {t("Also remove the nikothine server from {agents}", { agents: list(having.map((id) => AGENT[id])) })}
            <span className="block text-[12px] leading-4 text-soft">{t("If you keep it, it works again after you reconnect.")}</span>
          </span>
        </label>
      )}
      {remove && (
        <>
          <Part>{t("What changes")}</Part>
          <PreviewBox look={look} home={data.home} />
        </>
      )}
    </Dialog>
  );
}

function Choice(props: { id: string; on: boolean; pick(): void; tile: ReactNode; name: string; kind: string; children: ReactNode }) {
  const about = `way-${props.id}`;
  return (
    <button type="button" aria-pressed={props.on} aria-label={props.name} aria-describedby={`${about}-kind ${about}-text`} onClick={props.pick}
      className={`flex flex-col items-stretch p-4 text-left ${props.on ? "panel outline-2 -outline-offset-2 outline-accent" : "panel-link"}`}>
      <span className="flex items-center gap-3">
        {props.tile}
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] leading-5 font-semibold">{props.name}</span>
          <span id={`${about}-kind`} className="block text-[12px] leading-4 font-medium text-soft">{props.kind}</span>
        </span>
        {props.on && <Icon name="check" className="size-4 shrink-0 text-accent" />}
      </span>
      <span id={`${about}-text`} className="mt-3 block text-pretty text-[13px] leading-[18px] text-soft">{props.children}</span>
    </button>
  );
}

function Hosting(props: { name: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start rounded-[12px] bg-field p-4">
      <h3 className="font-medium">{props.name}</h3>
      <p className="mt-1 mb-3 flex-1 text-pretty text-[13px] leading-[18px] text-soft">{props.children}</p>
      {props.action}
    </div>
  );
}
