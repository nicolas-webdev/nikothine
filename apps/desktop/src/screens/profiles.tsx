import { errorMessage } from "../engine-messages";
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
import { backendText, rich, t } from "../i18n";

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
      if (request === generation.current) setFailure(errorMessage(e));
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
    <Notice className="mb-4" title={t("Your profiles could not be read")} action={<Button onClick={load}>{t("Try again")}</Button>}>
      {t("{error}.", { error: sentence(backendText(failure)) })}
    </Notice>
  );
  if (read === null) return <><Title>{t("Profiles")}</Title>{warning || <Skeleton lines={5} />}</>;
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
            title={t("This profile is gone")}
            actions={<Go to={["profiles"]}>{t("Show all profiles")}</Go>}
          >
            {t("It was deleted, or it is on another machine.")}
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
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <div role="status" className={COLUMN + " mb-4 flex items-center gap-2 panel py-2 pr-2 pl-4"}>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {rich("Deleted {name}.", { name: <b>{profile.name}</b> })} {taken && t("Another profile already uses this name or ID.")}
        {error && <span role="alert" className="text-blocked"> {t("Could not restore it. {error}", { error: backendText(error) })}</span>}
      </span>
      <Button size="sm" disabled={busy || taken} onClick={restore}>{busy ? t("Restoring…") : t("Undo")}</Button>
      <Tool icon="close" label={t("Dismiss deletion")} disabled={busy} onClick={dismiss} />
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
        about={loaded.size ? t("{skills} loaded across {agents}", { skills: plural(loaded.size, "skill"), agents: plural(scan.agents.length, "agent") })
          : scan.agents.length ? t("No skills are loaded on this machine.") : t("You can organize and share profiles before installing an agent.")}
        aside={profiles.length > 0 && actions}
      >
        {t("Profiles")}
      </Title>
      {imported.length > 0 && <ImportedNotice profiles={imported} dismiss={() => setImported([])} />}
      {profiles.length === 0 ? (
        <EmptyState
          art="door"
          title={t("No profiles yet")}
          actions={
            <>
              {actions}
              <Button icon="download" onClick={open}>{t("Import a setup…")}</Button>
            </>
          }
        >
          {loaded.size
            ? t("A profile is a named set of skills that you turn on or off together. Start with the {skills} your agents load now, or choose skills yourself.", { skills: plural(loaded.size, "skill") })
            : t("A profile is a named set of skills that you turn on or off together. Choose skills yourself or import a setup that someone shared.")}
        </EmptyState>
      ) : (
        <ProfileList share={props.share} profiles={profiles} scan={scan} loaded={loaded} route={props.route} />
      )}
      {scan.servers.length > 0 && (
        <p className="mt-3 text-[13px] text-soft">
          {rich("Profiles switch skills. To switch MCP servers together, open {link}.", {
            link: <a className="font-medium text-accent hover:underline" href={link(["mcp", "sets"])}>{t("Server sets")}</a>,
          })}
        </p>
      )}
      {profiles.length > 0 && (
        <section aria-labelledby="share-setup" className="mt-6">
          <h2 id="share-setup" className="mb-2.5 text-[17px] leading-6 font-semibold tracking-[-0.01em]">{t("Share your setup")}</h2>
          <div className="panel grid @min-[620px]:grid-cols-2">
            <div className="flex flex-col items-start gap-2 px-4 py-3.5">
              <h3 className="flex items-center gap-2 text-[13px] leading-5 font-medium"><Icon name="share" className="size-4 text-soft" />{t("Share profiles")}</h3>
              <p className="text-[13px] leading-[18px] text-soft">
                {t("Choose profiles to share as a file or text. You can include local skill files.")}
              </p>
              <Button size="sm" className="mt-auto" onClick={() => props.share()}>{profiles.length > 1 ? t("Export profiles…") : t("Export profile…")}</Button>
            </div>
            <div className="flex flex-col items-start gap-2 border-t border-rule px-4 py-3.5 @min-[620px]:border-t-0 @min-[620px]:border-l">
              <h3 className="flex items-center gap-2 text-[13px] leading-5 font-medium"><Icon name="download" className="size-4 text-soft" />{t("Bring in a setup")}</h3>
              <p className="text-[13px] leading-[18px] text-soft">
                {t("Preview a file or pasted text before importing. Importing leaves your agents unchanged.")}
              </p>
              <Button size="sm" className="mt-auto" onClick={open}>{t("Import a setup…")}</Button>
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
            t("Turn these skills on or off in your agents at once, or share the set.")
          )
        }
        aside={
          <>
            <Button onClick={() => setRemoving(true)}>{t("Delete…")}</Button>
            <Button icon="share" onClick={props.share}>{t("Share…")}</Button>
            <Go to={["profiles", profile.id, "duplicate"]} icon="copy">{t("Duplicate")}</Go>
            <Go to={["profiles", profile.id, "edit"]} icon="edit">
              {t("Edit")}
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
            <p className="mb-5 text-soft">{t("Install a coding agent to turn these skills on or off.")}</p>
          )}
          <Heading aside={<span role="status">{shown.length !== profile.skills.length && t("{count} shown", { count: number(shown.length) })}</span>}>
            {plural(profile.skills.length, "skill")}
          </Heading>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <ProfileFilter label={t("Filter skills")} value={text} onChange={setText} />
            {missing > 0 && (
              <Segmented<"all" | "missing">
                label={t("Skill availability")}
                value={show}
                options={{ all: t("All"), missing: t("Missing ({count})", { count: number(missing) }) }}
                onChange={setShow}
              />
            )}
          </div>
        </>
      )}
      {profile.skills.length === 0 ? (
        <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <p className="min-w-0 flex-1 text-soft">{t("This profile is empty.")}</p>
          <Go to={["profiles", profile.id, "edit"]} icon="plus" size="sm">
            {t("Add skills")}
          </Go>
        </div>
      ) : (
        <ul className="card overflow-hidden" aria-label={t("Profile skills")}>
          {shown.length === 0 && (
            <li className="flex items-center justify-center gap-2 px-4 py-6 text-soft">
              {t("No skills match these filters.")}
              <Button size="sm" onClick={() => { setText(""); setShow("all"); }}>{t("Clear filters")}</Button>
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
                        const about = t("{agent}: {state}", { agent: AGENT[cell.agent], state: STATE[markState(cell)] });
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
                    <Badge>{t("Not on this machine")}</Badge>
                    <a href={link(["discover", "skills"], { q: name })} className="shrink-0 text-[12px] font-medium text-accent hover:underline">
                      {t("Find it")}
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
        throw new Error(t("This profile has changed. Read again before deleting it"));
      }
      await api.removeProfile(profile);
      props.removed(profile);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      frame={frame}
      onClose={props.close}
      title={t("Delete the profile {name}", { name: profile.name })}
      note={t("You can undo the last deletion until you leave Profiles.")}
      destructive
      confirm={t("Delete")}
      onConfirm={busy ? null : remove}
    >
      <div className="mt-0.5 flex items-start gap-2.5 panel px-3.5 py-3">
        <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
        <p className="min-w-0">{t("Its skills stay, and stay on or off as they are now.")}</p>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-blocked">
          {t("It could not be deleted: {error}.", { error: backendText(error) })}
        </p>
      )}
    </Dialog>
  );
}
