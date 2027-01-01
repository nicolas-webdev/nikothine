import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "./api";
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
        <p key={i}><b className="font-medium text-ink">{agent}</b> · {path} {standard === path ? "(standard)" : `(separate from ${standard})`}</p>
      ))}
      {folders.length ? "Configured folders only. The active account may differ." : "No explicit provider folder verified."}
    </div>
  );
}

export function Preferences({ rows }: { rows: Preference[] }) {
  const values = (key: "model" | "channel") => {
    const sources = rows.filter((row) => row[key]);
    const last = sources.at(-1);
    if (!last) return null;
    return (
      <p key={key}>
        <span className="text-soft">{key === "model" ? "Model" : "Update channel"} · </span>
        <strong className="font-medium">{last[key]}</strong> · {last.source}
        {sources.slice(0, -1).reverse().map((row) => (
          <span key={row.source} className="block text-soft">Overrides {row[key]} from {row.source}</span>
        ))}
      </p>
    );
  };
  return <>{values("model") ?? <p className="text-soft">No model verified</p>}{values("channel")}</>;
}

export function effective(scan: Scan, id: AgentId, instructions: Instructions | null) {
  const hashes = new Map(scan.copies.map((copy) => [copy.id, copy.hash]));
  const skills = loadedIn(scan, id).map((entry) => ({
    label: entry.call_name, path: entry.path, key: JSON.stringify([entry.call_name, hashes.get(entry.copy ?? "") ?? entry.path, entry.automatic]),
  }));
  const servers = scan.servers.flatMap((server) => server.places.filter((p) => p.agent === id && p.on !== false).map((p) => ({
    label: p.name + (p.on === null ? " · unknown" : ""), path: p.path, key: JSON.stringify([p.name, server.identity_hash, p.on]),
  })));
  const agent = instructions?.agents.find((item) => item.agent === id);
  const files = agent?.files.filter((file) => file.load.state === "loaded").map((file) => ({
    label: [file.reach === "this_project" ? "Project" : "Personal", file.imported_by && "imported", file.on_demand && "on demand"].filter(Boolean).join(" · "),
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
  if (!rows) return <p>{title} unavailable</p>;
  const marks = other ? differences(rows, other, ordered) : [];
  const different = marks.filter(Boolean).length;
  if (!rows.length) return <p className="text-soft">{title} · 0 found</p>;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{title} · {rows.length}{other && different > 0 && <span className="text-accent"> · {different} different</span>}</summary>
      {open && <ol className="mt-1 list-decimal space-y-1 pl-5">
        {rows.map(({ label, path }, i) => (
          <li key={i}>
            {label}{marks[i] && <span className="text-accent"> · different</span>}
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
    <section className="mt-5 text-[13px] leading-5 [overflow-wrap:anywhere]" aria-label="Setup inspection">
      {sides.length > 0 && <>
        <Heading>{right ? "Compare loaded setups" : "Loaded setup"}</Heading>
        <div className="panel space-y-3 px-4 py-3">
          {local && <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 font-medium">{data?.folder ? short(data.folder, home) : "Personal settings"}</span>
            {data?.folder && <Button size="sm" disabled={busy} onClick={() => inspect(false)}>Personal only</Button>}
            <Button size="sm" disabled={busy} onClick={() => inspect(true)}>{data?.folder ? "Change project…" : "Choose project…"}</Button>
          </div>}
          <div className="grid gap-4 @min-[520px]:grid-cols-2">
            {sides.map(({ agent, skills, servers, files }, i) => {
              const other = sides[1 - i];
              return (
                <div key={i} className="min-w-0 space-y-2">
                  {right ? <select aria-label={i ? "Second agent" : "First agent"} value={agent.id}
                    className="w-full rounded-control bg-field px-2 py-1.5 font-medium"
                    onChange={(e) => (i ? setSecond : setFirst)(e.target.value as AgentId)}>
                    {scan.agents.map((a) => <option key={a.id} value={a.id} disabled={i === 1 && a.id === left?.id}>{a.name}</option>)}
                  </select> : <b>{agent.name}</b>}
                  {data && <Preferences rows={data.preferences.filter((p) => p.agent === agent.id)} />}
                  <Sources ordered title="Instructions in reading order" rows={files} other={other?.files} home={home} />
                  <Sources title="Loaded skills" rows={skills} other={other?.skills} home={home} />
                  <Sources title="MCP servers" rows={servers} other={other?.servers} home={home} />
                </div>
              );
            })}
          </div>
          <p className="text-[12px] leading-[17px] text-soft">
            {data && "Project settings can override personal defaults. Claude’s local file wins over shared settings. Trust, policy and launch options can change the result. "}
            Skills and servers use the machine scan. Differences compare skill names, content and invocation, instruction content, order and loading mode, and server identities. Disabled items are omitted.
          </p>
          {scan.problems.length > 0 && <p className="text-limited">Some scan results are incomplete.</p>}
        </div>
      </>}
      {busy && <p role="status" className="mt-2 text-soft">Reading settings…</p>}
      {error && <p role="alert" className="mt-2 text-limited">Could not refresh settings. Check the selected folder and try again.</p>}
      {!!data?.skipped.length && <p className="mt-2 text-limited">Skipped unreadable, linked or oversized settings. Results may be incomplete. {data.skipped.join(", ")}</p>}
      {!!data?.extras.length && <>
        <Heading>Other local agents</Heading>
        <ul className="card">
          {data.extras.map(({ name, binary, files }) => (
            <li key={name} className="px-4 py-3">
              <h3 className="flex flex-wrap items-center gap-2 font-semibold">{name} <Badge>Read only</Badge></h3>
              <p className="text-soft">{[binary && "Command found", ...files].filter(Boolean).join(" · ")}</p>
              <Preferences rows={data.preferences.filter((p) => p.agent === name)} />
            </li>
          ))}
        </ul>
      </>}
    </section>
  );
}
