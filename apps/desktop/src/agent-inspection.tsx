import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "./api";
import { t } from "./i18n";
import { loadedIn } from "./summary";
import type { AgentId, CodingApp, Instructions, Scan } from "./types";
import { Badge, Button, Heading } from "./ui";
import { short } from "./words";

type Preference = { agent: string; source: string; model: string | null; channel: string | null };
export type Provider = { app: CodingApp; agent: string; path: string; standard: string };
type Inspection = {
  folder: string | null;
  preferences: Preference[];
  providers: Provider[];
  extras: { name: string; binary: boolean; files: string[] }[];
  skipped: string[];
};

export function useInspection(scan: Scan) {
  const { api, destination, session } = useMachine();
  const local = desktop && !destination;
  const [result, setResult] = useState<{ data: Inspection; project: Instructions | null }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const generation = useRef(0);
  async function inspect(project: boolean) {
    const current = ++generation.current;
    setBusy(true);
    setError(false);
    try {
      const data = await invoke<Inspection | null>("inspect_agents", { session, project });
      if (!data || current !== generation.current) return;
      const instructions = data.folder ? await api.instructions(data.folder) : null;
      if (current === generation.current) setResult({ data, project: instructions });
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    setResult(undefined);
    if (local) void inspect(false);
    return () => { generation.current++; };
  }, [session, local, scan]);
  return { local, inspect, busy, error, result: local ? result : undefined };
}

export function ProviderFolders({ providers, id }: { providers?: Provider[]; id: CodingApp }) {
  const folders = providers?.filter((p) => p.app === id);
  if (!folders) return null;
  return (
    <div className="mt-1 text-[12px] leading-[18px] text-soft [overflow-wrap:anywhere]">
      {folders.map(({ agent, path, standard }, i) => (
        <p key={i}><b className="font-medium text-ink">{agent}</b> · {path} {standard === path ? t("(standard)") : t("(separate from {path})", { path: standard })}</p>
      ))}
      {folders.length ? t("Configured folders only. The active account may differ.") : t("No explicit provider folder verified.")}
    </div>
  );
}

// The settings reader names a few values and marks a Codex profile. Everything else is data.
const value = (text: string | null) => (text === "Custom or hidden" ? t("Custom or hidden") : text);
const PROFILE = " (selected profile)";
const sourceName = (source: string) =>
  source.endsWith(PROFILE) ? t("{source} (selected profile)", { source: source.slice(0, -PROFILE.length) }) : source;

export function Preferences({ rows }: { rows: Preference[] }) {
  const values = (key: "model" | "channel") => {
    const sources = rows.filter((row) => row[key]);
    const last = sources.at(-1);
    if (!last) return null;
    return (
      <p key={key}>
        <span className="text-soft">{key === "model" ? t("Model") : t("Update channel")} · </span>
        <strong className="font-medium">{value(last[key])}</strong> · {sourceName(last.source)}
        {sources.slice(0, -1).reverse().map((row) => (
          <span key={row.source} className="block text-soft">{t("Overrides {value} from {source}", { value: value(row[key])!, source: sourceName(row.source) })}</span>
        ))}
      </p>
    );
  };
  return <>{values("model") ?? <p className="text-soft">{t("No model verified")}</p>}{values("channel")}</>;
}

export function effective(scan: Scan, id: AgentId, instructions: Instructions | null) {
  const hashes = new Map(scan.copies.map((copy) => [copy.id, copy.hash]));
  const skills = loadedIn(scan, id).map((entry) => ({
    label: entry.call_name, path: entry.path, key: JSON.stringify([entry.call_name, hashes.get(entry.copy ?? "") ?? entry.path, entry.automatic]),
  }));
  const servers = scan.servers.flatMap((server) => server.places.filter((p) => p.agent === id && p.on !== false).map((p) => ({
    label: p.on === null ? t("{name} · unknown", { name: p.name }) : p.name, path: p.path, key: JSON.stringify([p.name, server.identity_hash, p.on]),
  })));
  const agent = instructions?.agents.find((item) => item.agent === id);
  const files = agent?.files.filter((file) => file.load.state === "loaded").map((file) => ({
    label: [file.reach === "this_project" ? t("Project") : t("Personal"), file.imported_by && t("imported"), file.on_demand && t("on demand")].filter(Boolean).join(" · "),
    path: file.path, key: JSON.stringify([file.digest, file.on_demand]),
  }));
  return { skills, servers, files };
}

type Item = { label: string; path: string; key: string };

/** Count repeated copies separately, and retain instruction precedence. */
export function differences(rows: Item[], other: Item[], ordered: boolean) {
  if (ordered) return rows.map(({ key }, i) => other[i]?.key !== key);
  const counts = new Map<string, number>();
  for (const { key } of other) counts.set(key, (counts.get(key) ?? 0) + 1);
  return rows.map(({ key }) => {
    const count = counts.get(key) ?? 0;
    if (!count) return true;
    counts.set(key, count - 1);
    return false;
  });
}

function Sources({ title, rows, other, home, ordered = false }: { title: string; rows?: Item[]; other?: Item[]; home: string; ordered?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!rows) return <p>{t("{title} unavailable", { title })}</p>;
  const marks = other ? differences(rows, other, ordered) : [];
  const different = marks.filter(Boolean).length;
  if (!rows.length) return <p className="text-soft">{t("{title} · 0 found", { title })}</p>;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{title} · {rows.length}{other && different > 0 && <span className="text-accent"> · {t("{count} different", { count: String(different) })}</span>}</summary>
      {open && <ol className="mt-1 list-decimal space-y-1 pl-5">
        {rows.map(({ label, path }, i) => (
          <li key={i}>
            {label}{marks[i] && <span className="text-accent"> · {t("different")}</span>}
            <span className="block text-soft">{short(path, home)}</span>
          </li>
        ))}
      </ol>}
    </details>
  );
}

export function AgentInspection({ scan, home, instructions, state }: {
  scan: Scan; home: string; instructions: Instructions | null; state: ReturnType<typeof useInspection>;
}) {
  const { result, local, busy, error, inspect } = state;
  const [first, setFirst] = useState<AgentId>();
  const [second, setSecond] = useState<AgentId>();
  const left = scan.agents.find((a) => a.id === first) ?? scan.agents[0];
  const right = scan.agents.find((a) => a.id === second && a !== left) ?? scan.agents.find((a) => a !== left);
  const data = result?.data;
  const sides = [left, right].flatMap((agent) => agent ? [{ agent, ...effective(scan, agent.id, result?.project ?? instructions) }] : []);
  if (!local && !sides.length) return null;
  return (
    <section className="mt-5 text-[13px] leading-5 [overflow-wrap:anywhere]" aria-label={t("Setup inspection")}>
      {sides.length > 0 && <>
        <Heading>{right ? t("Compare loaded setups") : t("Loaded setup")}</Heading>
        <div className="panel space-y-3 px-4 py-3">
          {local && <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 font-medium">{data?.folder ? short(data.folder, home) : t("Personal settings")}</span>
            {data?.folder && <Button size="sm" disabled={busy} onClick={() => inspect(false)}>{t("Personal only")}</Button>}
            <Button size="sm" disabled={busy} onClick={() => inspect(true)}>{data?.folder ? t("Change project…") : t("Choose project…")}</Button>
          </div>}
          <div className="grid gap-4 @min-[520px]:grid-cols-2">
            {sides.map(({ agent, skills, servers, files }, i) => {
              const other = sides[1 - i];
              return (
                <div key={i} className="min-w-0 space-y-2">
                  {right ? <select aria-label={i ? t("Second agent") : t("First agent")} value={agent.id}
                    className="w-full rounded-control bg-field px-2 py-1.5 font-medium"
                    onChange={(e) => (i ? setSecond : setFirst)(e.target.value as AgentId)}>
                    {scan.agents.map((a) => <option key={a.id} value={a.id} disabled={i === 1 && a.id === left?.id}>{a.name}</option>)}
                  </select> : <b>{agent.name}</b>}
                  {data && <Preferences rows={data.preferences.filter((p) => p.agent === agent.id)} />}
                  <Sources ordered title={t("Instructions in reading order")} rows={files} other={other?.files} home={home} />
                  <Sources title={t("Loaded skills")} rows={skills} other={other?.skills} home={home} />
                  <Sources title={t("MCP servers")} rows={servers} other={other?.servers} home={home} />
                </div>
              );
            })}
          </div>
          <p className="text-[12px] leading-[17px] text-soft">
            {data && <>{t("Project settings can override personal defaults. Claude’s local file wins over shared settings. Trust, policy and launch options can change the result.")} </>}
            {t("Skills and servers use the machine scan. Differences compare skill names, content and invocation, instruction content, order and loading mode, and server identities. Disabled items are omitted.")}
          </p>
          {scan.problems.length > 0 && <p className="text-limited">{t("Some scan results are incomplete.")}</p>}
        </div>
      </>}
      {busy && <p role="status" className="mt-2 text-soft">{t("Reading settings…")}</p>}
      {error && <p role="alert" className="mt-2 text-limited">{t("Could not refresh settings. Check the selected folder and try again.")}</p>}
      {!!data?.skipped.length && <p className="mt-2 text-limited">{t("Skipped unreadable, linked or oversized settings. Results may be incomplete.")} {data.skipped.join(", ")}</p>}
      {!!data?.extras.length && <>
        <Heading>{t("Other local agents")}</Heading>
        <ul className="card">
          {data.extras.map(({ name, binary, files }) => (
            <li key={name} className="px-4 py-3">
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">{name} <Badge>{t("Read only")}</Badge></h3>
              <p className="text-soft">{[binary && t("Command found"), ...files].filter(Boolean).join(" · ")}</p>
              <Preferences rows={data.preferences.filter((p) => p.agent === name)} />
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}
