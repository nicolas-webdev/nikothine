import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { desktop, useMachine } from "../api";
import type { Data } from "../app";
import { Failed, PreviewBox } from "../preview";
import type { Preview, Receipt } from "../types";
import { Button, Notice, Path, Title } from "../ui";

type Preferences = { plan: boolean; tests: boolean };
type Project = { path: string; current: Preferences };

const options = [
  ["plan", "Plan before editing", "Ask Claude to wait for your approval before editing files."],
  ["tests", "Check the changes", "Ask Claude to run relevant tests and report failures or skipped checks."],
] as const;

export function ProjectSetup({ data }: { data: Data }) {
  const { destination, session } = useMachine();
  const [project, setProject] = useState<Project | null>(null);
  const [wanted, setWanted] = useState<Preferences>({ plan: false, tests: false });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { changes } = data;
  const busy = pending || changes.busy;
  const available = desktop && !destination;
  const failure = error || changes.error;
  const changed = project && options.some(([key]) => project.current[key] !== wanted[key]);

  async function choose() {
    setPending(true);
    setProject(null);
    setPreview(null);
    setError(null);
    changes.forget();
    try {
      const selected = await invoke<Project | null>("choose_project", { session });
      if (selected) {
        setProject(selected);
        setWanted(selected.current);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }

  async function review() {
    setPending(true);
    setError(null);
    try {
      const plan = await invoke<Preview>("preview_project", { session, wanted });
      if (plan.edits.length !== 1 || plan.edits[0]?.path !== project?.path) {
        throw new Error("The project changed. Choose it again.");
      }
      setPreview(plan);
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }

  async function apply() {
    if (!preview || !project || busy) return;
    setPreview(null);
    setProject(null);
    await changes.repair(() => invoke<Receipt>("apply_project", { session, wanted, stamp: preview.stamp }));
  }

  return (
    <div className="mx-auto w-full max-w-[820px] space-y-4">
      <Title
        about="Give Claude Code instructions for one Git checkout on this Mac. Your global instructions stay the same."
        aside={available && (
          <Button main={!project} icon="folder" disabled={busy} onClick={choose}>
            {project ? "Change project…" : "Choose a project…"}
          </Button>
        )}
      >
        Project setup
      </Title>
      {!available && (
        <Notice title="Local projects only">
          {destination ? "Switch to This Mac to choose a repository." : "Open the desktop app to select a repository."}
        </Notice>
      )}
      <section className="panel overflow-hidden text-[13px] leading-5">
        <header className="bg-side px-4 py-3">
          <h2 className="font-semibold">Claude Code · Project instructions</h2>
          <div className="mt-1 text-soft">
            {project ? <Path>{project.path}</Path> : "Choose the root of a Git repository to review CLAUDE.local.md."}
          </div>
        </header>
        {options.map(([key, label, detail]) => (
          <label key={key} className="flex items-start gap-3 border-t border-rule p-4">
            <input type="checkbox" className="mt-1 accent-action" disabled={!available || !project || busy}
              checked={!!project && wanted[key]}
              onChange={event => {
                setPreview(null);
                setError(null);
                setWanted({ ...wanted, [key]: event.target.checked });
              }}
            />
            <span>
              <b className="block font-medium">{label}</b>
              <span className="text-soft">{detail}</span>
            </span>
          </label>
        ))}
      </section>
      <p className="text-[13px] leading-5 text-soft">
        Only the marked instructions in CLAUDE.local.md change. The preview hides your existing notes.
        Check your Git ignore rules before committing. You can undo the change from Activity → History.
      </p>
      {preview && <PreviewBox look={{ preview }} home={data.home} />}
      {project && (
        <div className="flex justify-end gap-2">
          {preview ? (
            <>
              <Button disabled={busy} onClick={() => setPreview(null)}>Cancel</Button>
              <Button main disabled={busy} onClick={apply}>Apply to this project</Button>
            </>
          ) : (
            <Button main disabled={busy || !changed} onClick={review}>Preview changes</Button>
          )}
        </div>
      )}
      {failure && <Failed>{failure}</Failed>}
    </div>
  );
}
