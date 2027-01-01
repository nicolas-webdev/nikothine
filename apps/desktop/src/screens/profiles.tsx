import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "../api";
import { Editor } from "./profile-editor";
import type { Data } from "../app";
import { ImportedNotice, ImportSetup, ShareDialog } from "./profile-sharing";
import { Dialog } from "../dialog";
import { Logo } from "../parts";
import { filterProfileSkills } from "../profile-actions";
import { type Asked, ProfileAgents, TurnDialog } from "./profile-turn";
import { draftFor, loadedSkills, nameTaken } from "../profile-draft";
import { type Route, link, replace } from "../route";
import type { Profile } from "../types";
import { ProfileButtons, ProfileList } from "./profile-list";
import { profileConflict } from "../profile-edit";
import {
  Badge,
  Button,
  EmptyState,
  Heading,
  Icon,
  type IconName,
  Mark,
  Notice,
  Segmented,
  Skeleton,
  Title,
  Tool,
  markState,
} from "../ui";
import { AGENT, STATE, number, plural, sentence } from "../words";

import { ProfileFilter } from "./profile-preview";

const COLUMN = "mx-auto w-full max-w-[920px]";

export function Profiles(props: Data & { route: Route }) {
  const { api } = useMachine();
  const { scan, route } = props;
  const [, id] = route.path;
  const [read, setRead] = useState<Profile[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [sharing, setSharing] = useState<Profile[] | null>(null);
  const [deleted, setDeleted] = useState<Profile | null>(null);
  const generation = useRef(0);
  const load = async () => {
    const request = ++generation.current;
    try {
      const profiles = await api.profiles();
      if (request !== generation.current) return;
      setRead(profiles);
      setFailure(null);
    } catch (e) {
      if (request === generation.current) setFailure(String(e));
    }
  };
  // A sync can bring profiles without a new scan. Keep an open editor if its source disappears.
  useEffect(() => void load(), [scan, props.cloud.at, id]);
  const profile = read?.find((p) => p.id === id);
  const editing = route.path[2] === "edit" || route.path[2] === "duplicate";
  const original = useRef<Profile | undefined>(undefined);
  useEffect(() => {
    if (!editing || original.current?.id !== id) original.current = undefined;
    if (editing && profile) original.current = profile;
  }, [id, editing, profile]);
  useEffect(() => setSharing(null), [id]);
  const changed = async () => {
    await load();
    window.dispatchEvent(new Event("profiles-changed"));
    void props.cloud.check();
  };
  const removed = (old: Profile) => {
    generation.current++;
    window.dispatchEvent(new Event("profiles-changed"));
    setDeleted(old);
    setRead((all) => all && all.filter((p) => p.id !== old.id));
    replace(link(["profiles"]));
    void props.cloud.check();
  };

  const warning = failure && (
    <Notice className="mb-4" title="Your profiles could not be read" action={<Button onClick={load}>Try again</Button>}>
      {sentence(failure)}.
    </Notice>
  );
  if (read === null) return <><Title>Profiles</Title>{warning || <Skeleton lines={5} />}</>;
  const source = profile ?? (editing && original.current?.id === id ? original.current : undefined);
  const draft = draftFor(route, source);
  if (draft) {
    return (
      <>
        {warning}
        <Editor key={link(route.path) + "?" + route.query.toString()} {...props} draft={draft} profiles={read} saved={changed} />
      </>
    );
  }
  return (
    <>
      {warning}
      {!id && deleted && (
        <Deleted profile={deleted} profiles={read} dismiss={() => setDeleted(null)} restored={changed} />
      )}
      {profile ? (
        <One key={profile.id} {...props} profile={profile} share={() => setSharing([profile])} removed={removed} />
      ) : id ? (
        <div className={COLUMN}>
          <EmptyState
            art="search"
            title="This profile is gone"
            actions={<Go to={["profiles"]}>Show all profiles</Go>}
          >
            It was deleted, or it is on another machine.
          </EmptyState>
        </div>
      ) : (
        <All {...props} profiles={read} share={(one) => setSharing(one ? [one] : read)} imported={changed} />
      )}
      {sharing && <ShareDialog home={props.home} profiles={sharing} close={() => setSharing(null)} />}
    </>
  );
}

/** Kept in this machine's Profiles screen only. A restore never writes over a new profile. */
function Deleted({ profile, profiles, dismiss, restored }: {
  profile: Profile;
  profiles: Profile[];
  dismiss(): void;
  restored(): Promise<void>;
}) {
  const { api } = useMachine();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const taken = nameTaken(profiles, profile.name, "") || profiles.some((p) => p.id === profile.id);
  const restore = async () => {
    setBusy(true);
    try {
      await api.saveProfile({ ...profile, id: "" }, { restoreId: profile.id });
      await restored();
      dismiss();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <div role="status" className={COLUMN + " mb-4 flex items-center gap-2 panel py-2 pr-2 pl-4"}>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        Deleted <b>{profile.name}</b>. {taken && "Another profile already uses this name or ID."}
        {error && <span role="alert" className="text-blocked"> Could not restore it. {error}</span>}
      </span>
      <Button size="sm" disabled={busy || taken} onClick={restore}>{busy ? "Restoring…" : "Undo"}</Button>
      <Tool icon="close" label="Dismiss deletion" disabled={busy} onClick={dismiss} />
    </div>
  );
}

function Go(props: { to: string[]; children: ReactNode; icon?: IconName; main?: boolean; size?: "sm" | "md" | "lg" }) {
  return (
    <Button
      icon={props.icon}
      main={props.main}
      size={props.size}
      onClick={() => (location.hash = link(props.to))}
    >
      {props.children}
    </Button>
  );
}

function All(props: Data & { route: Route; profiles: Profile[]; share(profile?: Profile): void; imported(): void }) {
  const { scan, profiles } = props;
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (props.route.query.get("import") !== "yes") return;
    replace(link(["profiles"]));
    setAsking(true);
  }, [props.route]);
  const [imported, setImported] = useState<Profile[]>([]);
  const open = () => {
    setImported([]);
    setAsking(true);
  };
  const loaded = useMemo(() => loadedSkills(scan), [scan]);
  const actions = <ProfileButtons scan={scan} loaded={loaded} />;
  return (
    <div className={COLUMN}>
      <Title
        count={profiles.length ? number(profiles.length) : undefined}
        about={loaded.size ? `${plural(loaded.size, "skill")} loaded across ${plural(scan.agents.length, "agent")}`
          : scan.agents.length ? "No skills are loaded on this machine." : "You can organize and share profiles before installing an agent."}
        aside={profiles.length > 0 && actions}
      >
        Profiles
      </Title>
      {imported.length > 0 && <ImportedNotice profiles={imported} dismiss={() => setImported([])} />}
      {profiles.length === 0 ? (
        <EmptyState
          art="door"
          title="No profiles yet"
          actions={
            <>
              {actions}
              <Button icon="download" onClick={open}>Import a setup…</Button>
            </>
          }
        >
          A profile is a named set of skills that you turn on or off together.{" "}
          {loaded.size ? `Start with the ${plural(loaded.size, "skill")} your agents load now, or choose skills yourself.`
            : "Choose skills yourself or import a setup that someone shared."}
        </EmptyState>
      ) : (
        <ProfileList share={props.share} profiles={profiles} scan={scan} loaded={loaded} route={props.route} />
      )}
      {scan.servers.length > 0 && (
        <p className="mt-3 text-[13px] text-soft">
          Profiles switch skills. To switch MCP servers together, open <a className="font-medium text-accent hover:underline" href={link(["mcp", "sets"])}>Server sets</a>.
        </p>
      )}
      {profiles.length > 0 && (
        <section aria-labelledby="share-setup" className="mt-6">
          <h2 id="share-setup" className="mb-2.5 text-[17px] leading-6 font-semibold tracking-[-0.01em]">Share your setup</h2>
          <div className="panel grid @min-[620px]:grid-cols-2">
            <div className="flex flex-col items-start gap-2 px-4 py-3.5">
              <h3 className="flex items-center gap-2 text-[13px] leading-5 font-medium"><Icon name="share" className="size-4 text-soft" />Share profiles</h3>
              <p className="text-[13px] leading-[18px] text-soft">
                Choose profiles to share as a file or text. You can include local skill files.
              </p>
              <Button size="sm" className="mt-auto" onClick={() => props.share()}>Export {profiles.length > 1 ? "profiles" : "profile"}…</Button>
            </div>
            <div className="flex flex-col items-start gap-2 border-t border-rule px-4 py-3.5 @min-[620px]:border-t-0 @min-[620px]:border-l">
              <h3 className="flex items-center gap-2 text-[13px] leading-5 font-medium"><Icon name="download" className="size-4 text-soft" />Bring in a setup</h3>
              <p className="text-[13px] leading-[18px] text-soft">
                Preview a file or pasted text before importing. Importing leaves your agents unchanged.
              </p>
              <Button size="sm" className="mt-auto" onClick={open}>Import a setup…</Button>
            </div>
          </div>
        </section>
      )}
      {asking && (
        <ImportSetup {...props} close={() => setAsking(false)}
          imported={(saved) => { setImported(saved); props.imported(); }} />
      )}
    </div>
  );
}

function One(props: Data & { profile: Profile; share(): void; removed(profile: Profile): void }) {
  const { scan, profile, changes } = props;
  const [asked, setAsked] = useState<Asked | null>(null);
  const [removing, setRemoving] = useState(false);
  const [text, setText] = useState("");
  const [show, setShow] = useState<"all" | "missing">("all");
  const { known, missing, shown } = filterProfileSkills(scan.skills, profile.skills, text, show === "missing");
  return (
    <div className={`${COLUMN} [overflow-wrap:anywhere]`}>
      <Title
        about={
          profile.about ? (
            <span className="block max-w-[70ch] whitespace-pre-line">{profile.about}</span>
          ) : (
            "Turn these skills on or off in your agents at once, or share the set."
          )
        }
        aside={
          <>
            <Button onClick={() => setRemoving(true)}>Delete…</Button>
            <Button icon="share" onClick={props.share}>Share…</Button>
            <Go to={["profiles", profile.id, "duplicate"]} icon="copy">Duplicate</Go>
            <Go to={["profiles", profile.id, "edit"]} icon="edit">
              Edit
            </Go>
          </>
        }
      >
        {profile.name}
      </Title>

      {profile.skills.length > 0 && (
        <>
          {scan.agents.length > 0 ? (
            <ProfileAgents scan={scan} profile={profile} busy={changes.busy} ask={setAsked} />
          ) : (
            <p className="mb-5 text-soft">Install a coding agent to turn these skills on or off.</p>
          )}
          <Heading aside={<span role="status">{shown.length !== profile.skills.length && `${number(shown.length)} shown`}</span>}>
            {plural(profile.skills.length, "skill")}
          </Heading>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <ProfileFilter label="Filter skills" value={text} onChange={setText} />
            {missing > 0 && (
              <Segmented<"all" | "missing">
                label="Skill availability"
                value={show}
                options={{ all: "All", missing: `Missing (${number(missing)})` }}
                onChange={setShow}
              />
            )}
          </div>
        </>
      )}
      {profile.skills.length === 0 ? (
        <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <p className="min-w-0 flex-1 text-soft">This profile is empty.</p>
          <Go to={["profiles", profile.id, "edit"]} icon="plus" size="sm">
            Add skills
          </Go>
        </div>
      ) : (
        <ul className="card overflow-hidden" aria-label="Profile skills">
          {shown.length === 0 && (
            <li className="flex items-center justify-center gap-2 px-4 py-6 text-soft">
              No skills match these filters.
              <Button size="sm" onClick={() => { setText(""); setShow("all"); }}>Clear filters</Button>
            </li>
          )}
          {shown.map((name) => {
            const skill = known.get(name);
            return (
              <li key={name} className="flex min-h-11 items-center gap-4 px-4 py-2">
                {skill ? (
                  <>
                    <a title={name} href={link(["skills", name])} className="min-w-0 flex-1 truncate text-[13px] hover:underline">
                      {name}
                    </a>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-1">
                      {skill.cells.map((cell) => {
                        const about = `${AGENT[cell.agent]}: ${STATE[markState(cell)]}`;
                        return (
                          <span
                            key={cell.agent}
                            title={about}
                            className="flex items-center gap-1 rounded-[6px] px-1 py-1"
                          >
                            <Logo id={cell.agent} className="size-4 text-[15px]" />
                            <Mark state={markState(cell)} className="size-2.5" />
                            <span className="sr-only">{about}</span>
                          </span>
                        );
                      })}
                    </span>
                  </>
                ) : (
                  <>
                    <span title={name} className="min-w-0 flex-1 truncate text-[13px]">{name}</span>
                    <Badge>Not on this machine</Badge>
                    <a href={link(["discover", "skills"], { q: name })} className="shrink-0 text-[12px] font-medium text-accent hover:underline">
                      Find it
                    </a>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {asked && <TurnDialog {...props} {...asked} close={() => setAsked(null)} />}
      {removing && <RemoveDialog {...props} close={() => setRemoving(false)} />}
    </div>
  );
}

function RemoveDialog(props: { profile: Profile; removed(profile: Profile): void; close(): void }) {
  const { api } = useMachine();
  const [profile] = useState(props.profile);
  const frame = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      if (profileConflict(profile, await api.profiles())) {
        throw new Error("This profile has changed. Read again before deleting it");
      }
      await api.removeProfile(profile);
      props.removed(profile);
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      frame={frame}
      onClose={props.close}
      title={`Delete the profile ${profile.name}`}
      note="You can undo the last deletion until you leave Profiles."
      destructive
      confirm="Delete"
      onConfirm={busy ? null : remove}
    >
      <div className="mt-0.5 flex items-start gap-2.5 panel px-3.5 py-3">
        <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
        <p className="min-w-0">Its skills stay, and stay on or off as they are now.</p>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-blocked">
          It could not be deleted: {error}.
        </p>
      )}
    </Dialog>
  );
}
