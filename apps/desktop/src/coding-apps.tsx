import { useState } from "react";
import { ProviderFolders, type Provider } from "./agent-inspection";
import { desktop, useMachine } from "./api";
import { backendText, rich, t } from "./i18n";
import { link } from "./route";
import { AgentTile, NameTile } from "./tile";
import type { Client, CodingApp, Scan } from "./types";
import { Badge, Button, Icon } from "./ui";
import { list } from "./words";

const APPS = {
  t3_code: {
    name: "T3 Code",
    guide: rich("Check the config folder in {providers}. Use {tools} for shared MCP servers and skill overrides.", {
      providers: <b>Settings → Providers</b>,
      tools: <b>Settings → Tools</b>,
    }),
  },
  orca: {
    name: "Orca",
    guide: rich("Check the command and environment in {agents}. Use {servers} or {skills} for shared tools.", {
      agents: <b>Settings → Agents</b>,
      servers: <b>Settings → MCP servers</b>,
      skills: <b>Skills &amp; MCP</b>,
    }),
  },
};

function ClientGuide({ id, client, providers }: { id: CodingApp; client?: Client; providers?: Provider[] }) {
  const { destination, api } = useMachine();
  const { name, guide } = APPS[id];
  const [error, setError] = useState("");
  const open = async () => {
    setError("");
    try {
      await api.openCodingApp(id);
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <li className="flex min-w-0 items-start gap-3 px-4 py-3.5">
      <NameTile name={name} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h3 className="text-[15px] leading-5 font-semibold">{name}</h3>
          <Badge>{client?.installed ? t("App found") : client ? t("Data folder found") : t("Not detected")}</Badge>
        </div>
        <p className="mt-1 text-[13px] leading-[19px] text-soft [&_b]:font-medium [&_b]:text-ink">{guide}</p>
        <ProviderFolders id={id} providers={providers} />
        {error && <p role="alert" className="mt-1 text-[13px] text-blocked">{backendText(error)}</p>}
      </div>
      {desktop && !destination && client?.installed && (
        <Button size="sm" icon="open" onClick={open}>{t("Open {name}", { name })}</Button>
      )}
    </li>
  );
}

const IDS = Object.keys(APPS) as CodingApp[];

/** Shows the apps found on this machine. `all` also lists the others, for someone who asked. */
export function CodingApps({ scan, providers, all = false, className }: { scan: Scan; providers?: Provider[]; all?: boolean; className?: string }) {
  // A remote helper may be newer than this app.
  const found = scan.clients?.filter(({ id }) => Object.hasOwn(APPS, id)) ?? [];
  const shown = all ? IDS : IDS.filter((id) => found.some((c) => c.id === id) || providers?.some((p) => p.app === id));
  if (!shown.length) return null;
  // T3 Code can run every supported agent. Orca does not list a built-in fx integration.
  const both = shown.length > 1;
  const agents = shown.includes("t3_code") ? scan.agents : scan.agents.filter((a) => a.id !== "fx");
  return (
    <section aria-labelledby="coding-apps" className={className}>
      <h2 id="coding-apps" className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Apps that run agents")}</h2>
      <p className="mt-1 mb-3 max-w-[78ch] text-[13px] leading-[19px] text-soft">
        {t("Sync an agent’s skills and instructions here. {apps} can use them when they run that agent with the same config folder.", {
          apps: list(shown.map((id) => APPS[id].name)),
        })}{" "}
        {both ? t("Each app keeps its own settings.") : t("The app keeps its own settings.")}
      </p>
      <ul className="card">
        {shown.map((id) => <ClientGuide key={id} providers={providers} id={id} client={found.find((c) => c.id === id)} />)}
      </ul>
      {agents.length > 0 ? (
        <div className="mt-3">
          <p className="text-[13px] text-soft">{t("Choose an agent to manage its standard configuration on this machine. Custom folders may differ.")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {agents.map(({ id, name }) => (
              <a key={id} href={link(["agents", id])}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-control bg-raised px-2 text-[12px] font-medium shadow-(--button-shadow) hover:bg-field">
                <AgentTile id={id} size="xs" />{name}{id === "fx" && both && <span className="text-soft">· T3 Code</span>}<Icon name="next" className="size-3 text-soft" />
              </a>
            ))}
          </div>
        </div>
      ) : <p className="mt-3 text-[13px] text-soft">{both ? t("No supported agent configuration for these apps was found on this machine.") : t("No supported agent configuration for this app was found on this machine.")}</p>}
    </section>
  );
}
