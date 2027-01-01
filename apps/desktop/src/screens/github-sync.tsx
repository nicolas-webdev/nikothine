import { type ReactNode, useEffect, useState } from "react";
import { type Keep, type Options, useMachine } from "../api";
import type { Data } from "../app";
import { hasSteps } from "../cloud";
import { Change } from "../edits";
import { address } from "../machines";
import { link } from "../route";
import { ServerReview, type SwitchReview } from "../server-review";
import { matchingSwitches, serverSlots } from "../server-sets";
import { type ServerComparison, grouped, keepWords, partWords, readMoved, saveMoved, serversOf, stepWords, syncWords, versionTitle } from "../sync";
import type { Conflict, Place, SyncPlan, SyncStep, Version } from "../types";
import { BrandTile, IconTile, NameTile, SkillTile } from "../tile";
import { Badge, Button, Heading, Icon, type IconName, Message, Path, Toggle } from "../ui";
import { AGENT, day, list, plural, time } from "../words";
import { backendText, rich, t } from "../i18n";

/** Your settings on GitHub: what goes up, what comes down, and what each side gets. */
export function GitHubSync(props: Data) {
  const { destination } = useMachine();
  const { cloud } = props;
  const { connection } = cloud;
  const [again, compareAgain] = useState(0);
  if (destination) {
    return (
      <p className="card flex items-start gap-3 px-4 py-3.5 text-soft">
        <Icon name="info" className="mt-0.5 size-4 shrink-0" />
        {t("Profiles and ignored problems are saved on {machine}. GitHub sync can only run from the app on that machine.", { machine: address(destination) })}
      </p>
    );
  }
  if (connection === null) {
    return cloud.error ? <Failure>{t("The settings could not be read: {error}", { error: backendText(cloud.error) })}</Failure> : (
      <p role="status" className="flex items-center gap-2 text-soft">
        <Icon name="reload" className="spin-slow size-3.5" />
        {t("Looking for the GitHub CLI…")}
      </p>
    );
  }
  if (!connection.repo) return <Off {...props} gh={connection.gh} />;
  return (
    <>
      <On {...props} repo={connection.repo} compared={() => compareAgain((n) => n + 1)} />
      <p className="my-4 text-[13px] text-soft">
        {rich("Server sets sync separately. {link} and choose Share sets to review an upload or download.", {
          link: <a className="text-accent hover:underline" href={link(["mcp", "sets"])}>{t("Open Server sets")}</a>,
        })}
      </p>
      <History key={connection.last ?? 0} cloud={cloud} again={again} />
    </>
  );
}

function Off({ cloud, gh }: Data & { gh: boolean }) {
  const { api } = useMachine();
  const [options, setOptions] = useState<Options>({ skills: true, instructions: false, mcp: false });
  return (
    <>
      <section aria-label={t("This Mac and GitHub")} className="panel mb-4 flex items-center gap-3 px-5 pt-6 pb-5 @min-[640px]:gap-5 @min-[640px]:px-8">
        <End name="This Mac" />
        <div className="min-w-0 flex-1 space-y-3">
          <Track to="github" count={null} />
          <Track to="mac" count={null} />
        </div>
        <End name="GitHub" />
      </section>
      <p className="max-w-[70ch] leading-5 text-soft">
        {rich("Sync is off, so nothing goes up or comes down. When you turn it on, profiles and ignored problems go to a private repository in your own GitHub account, named {repo}. nikothine makes it when you turn sync on, and uses the GitHub CLI ({gh}) that you signed in with, so it never sees or stores a password.", {
          repo: <Message>`nikothine-settings`</Message>,
          gh: <Message>`gh`</Message>,
        })}
      </p>
      <Includes options={options} change={setOptions} disabled={cloud.busy}
        note={t("Choose what else goes along. Nothing leaves this Mac until you turn sync on, and the first transfer asks you first.")} />
      {!gh && (
        <div className="mt-3 flex items-start gap-2 text-limited">
          <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 max-w-[70ch]">
            <p className="font-medium">{t("Sync needs the GitHub CLI, which is not on this Mac.")}</p>
            <p className="mt-0.5 text-soft">
              <Message>
                {t("Download it from `cli.github.com`, or run `brew install gh` if you use Homebrew. Then run `gh auth login` in Terminal and check again.")}
              </Message>
            </p>
          </div>
        </div>
      )}
      <Failure>{cloud.error && backendText(cloud.error)}</Failure>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button main size="lg" disabled={!gh || cloud.busy} onClick={() => cloud.set(() => api.connect(options))}>
          {cloud.busy ? t("Turning on…") : t("Turn on sync")}
        </Button>
        {gh ? <SignIn /> : <Button icon="reload" disabled={cloud.busy} onClick={() => void cloud.check()}>{t("Check again")}</Button>}
      </div>
    </>
  );
}

function Failure({ children }: { children: string | null }) {
  if (!children) return null;
  const text = children.trim();
  return (
    <p role="alert" className="mt-3 flex items-start gap-2 text-blocked">
      <Icon name="warning" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0"><Message>{/[.!?。！？]$/.test(text) ? text : t("{text}.", { text })}</Message></span>
    </p>
  );
}

function SignIn() {
  const { api } = useMachine();
  const [message, setMessage] = useState("");
  return (
    <>
      <Button onClick={() => void api.runInTerminal("gh auth login --hostname github.com --web")
        .then(() => setMessage(t("Finish signing in from Terminal, then return here.")))
        .catch((e) => setMessage(String(e)))}>
        {t("Sign in with GitHub")}
      </Button>
      {message && <p role="status" className="w-full text-soft">{backendText(message)}</p>}
    </>
  );
}

const INCLUDES = [
  ["skills", t("My skills"), t("Both ways. Skills from agents, plugins, installers and other repositories stay out.")],
  ["instructions", t("Personal instructions"), t("Both ways. You review the text before it leaves this Mac. Project rules, links and installer-managed files stay out.")],
  ["mcp", t("A list of this Mac’s MCP servers"), t("Upload only: names, agents and on or off. It never sets up a server on another Mac, and keys and addresses stay here.")],
] as const;

function Includes({ options, disabled, change, note }: { options: Options; disabled: boolean; change(next: Options): void; note: string }) {
  return (
    <>
    <p className="mt-4 mb-2 max-w-[70ch] text-[13px] leading-[18px] text-soft">{note}</p>
    <div className="card">
      {INCLUDES.map(([key, title, about]) => (
        <div key={key} className="flex items-start gap-4 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{title}</p>
            <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{about}</p>
          </div>
          <Toggle
            on={options[key]}
            label={title}
            disabled={disabled}
            onChange={(on) => change({ ...options, [key]: on })}
          />
        </div>
      ))}
    </div>
    </>
  );
}

function On(data: Data & { repo: string; compared(): void }) {
  const { cloud, changes, home, scan, repo } = data;
  const { api } = useMachine();
  const { connection, plan, busy, error } = cloud;
  // Keep the decisions tied to the displayed preview. A new scan can clear stale choices.
  const keep: Keep = Object.fromEntries(plan?.conflicts.flatMap(c => c.keep ? [[c.key, c.keep]] : []) ?? []);
  const [linkError, setLinkError] = useState<string | null>(null);
  const last = connection?.last;
  const choose = (key: string, side: Place | null) => {
    const now = { ...keep };
    if (side) now[key] = side;
    else delete now[key];
    void cloud.check(now);
  };
  const waits = plan && !plan.quiet;
  const sync = () => {
    if (!plan) return;
    void changes.perform(async () => {
      const done = await api.sync(keep, plan.stamp);
      saveMoved(plan, done.connection.last);
      return done.receipt;
    });
  };
  const open = () => {
    setLinkError(null);
    void api.openGitHub(repo).catch((e) => setLinkError(String(e)));
  };
  return (
    <>
      <section aria-label={t("This Mac and GitHub")} className="panel overflow-hidden">
        <div className="flex items-center gap-3 px-5 pt-6 pb-5 @min-[640px]:gap-5 @min-[640px]:px-8">
          <End name="This Mac" />
          <div className="min-w-0 flex-1 space-y-3">
            <Track to="github" count={plan ? grouped(plan.up).length : null} />
            <Track to="mac" count={plan ? grouped(plan.down).length : null} />
          </div>
          <End name="GitHub" />
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-rule px-5 py-3.5">
          <div className="min-w-56 flex-1">
            <p role="status" className="flex items-center gap-2 text-[15px] leading-5 font-semibold">
              {!busy && !error && !waits && last && <Icon name="checkCircle" className="size-[18px] shrink-0 text-loaded" />}
              {busy ? t("Comparing this Mac with GitHub…") : error ? t("Could not compare") : waits ? t("Nothing moves until you click") : last ? t("GitHub sync is up to date") : t("Not synced yet")}
            </p>
            <p className="mt-0.5 text-[13px] leading-[18px] text-soft">
              {waits && hasSteps(plan) ? note(plan) : last ? t("Synced on {date}.", { date: when(last) }) : t("The first sync asks you first.")}
            </p>
          </div>
          {waits && hasSteps(plan) && (
            <Button main size="lg" icon={!plan.down.length ? "upload" : !plan.up.length ? "download" : "sync"} disabled={busy || changes.busy || !!error} onClick={sync}>
              {syncWords(plan)}
            </Button>
          )}
        </div>
      </section>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-1 gap-y-1 px-1">
        <button type="button" className="mr-auto flex min-w-0 items-center gap-1.5 rounded-[6px] text-left text-[13px] leading-5 font-medium text-accent hover:underline" onClick={open}>
          <span className="min-w-0"><Path>{`github.com/${repo}`}</Path></span>
          <Icon name="open" className="size-3.5 shrink-0" />
        </button>
        <Button variant="ghost" icon="reload" disabled={busy} onClick={() => void cloud.check(keep).then(data.compared)} title={t("Compare this Mac with GitHub now")}>
          {t("Compare again")}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => cloud.set(api.disconnect)} title={t("Stops syncing this Mac. The repository on GitHub stays as it is.")}>
          {t("Turn off sync")}
        </Button>
      </div>
      <Failure>{error && backendText(error)}</Failure>
      <Failure>{linkError && backendText(linkError)}</Failure>
      {error?.includes("gh auth login") && !error.includes("is not installed") && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2"><SignIn /></div>
      )}
      {plan && (
        <>
          {plan.conflicts.length > 0 && <Conflicts all={plan.conflicts} choose={choose} disabled={busy || changes.busy} />}
          {hasSteps(plan) && (
            <div className={`mt-4 grid gap-4 ${plan.up.length && plan.down.length ? "@min-[700px]:grid-cols-2" : ""}`}>
              {plan.up.length > 0 && <Lane to="github" all={plan.up} />}
              {plan.down.length > 0 && <Lane to="mac" all={plan.down} />}
            </div>
          )}
          {Object.keys(plan.instructions).length > 0 && <Heading>{t("Instructions that go up")}</Heading>}
          {Object.entries(plan.instructions).map(([name, text]) => (
            <Fold key={name} title={t("Read {name}", { name })}>
              <pre className="card mt-2 p-3.5 font-mono text-[12px] leading-5 select-text [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</pre>
            </Fold>
          ))}
          {plan.edits.length > 0 && <Heading aside={t("From the download")}>{t("Files that change on this Mac")}</Heading>}
          {plan.edits.map((edit) => <Change key={edit.path} edit={edit} home={home} />)}
          {plan.left_out.length > 0 && (
            <div className="mt-3">
              <Fold title={t("{things} left out, in both directions", { things: plural(plan.left_out.length, "thing") })}>
                <ul className="card mt-2">
                  {plan.left_out.map((line) => <li key={line} className="px-4 py-2.5 text-soft"><Message>{backendText(line)}</Message></li>)}
                </ul>
              </Fold>
            </div>
          )}
        </>
      )}
      <LastMoved key={last ?? 0} />
      {plan && Object.entries(plan.mcp).filter(([id]) => id !== connection?.inventory).map(([id, entries]) => (
        <SavedServers key={id} id={id} rows={serversOf(entries, scan)} data={data} />
      ))}
      <Heading>{t("What goes along")}</Heading>
      <p className="-mt-1.5 mb-2 text-[13px] leading-[18px] text-soft">{t("Profiles and ignored problems always do, both ways.")}</p>
      {connection && <Includes
        options={{ skills: connection.skills, instructions: connection.instructions, mcp: !!connection.inventory }}
        disabled={busy || changes.busy}
        change={(next) => cloud.set(() => api.connect(next))}
        note={t("A switch takes effect at once. Turning one off leaves what is already on GitHub.")}
      />}
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-[12px] leading-[18px] text-soft @min-[640px]:grid-cols-2">
        <div>
          <dt className="font-medium text-ink">{t("Moves by itself")}</dt>
          <dd>{t("Changes to profiles and ignored problems, both ways. Edits to a skill that is on GitHub already go up.")}</dd>
        </div>
        <div>
          <dt className="font-medium text-ink">{t("Waits for your click")}</dt>
          <dd>{t("The first sync, new skills, instructions and MCP lists going up, every file that changes on this Mac, every deletion, and what a download replaced and you brought back with Undo. While one thing waits, the rest waits with it.")}</dd>
        </div>
      </dl>
    </>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details>
      <summary className="flex list-none items-center gap-1.5 rounded-[8px] py-1 text-[13px] leading-5 font-medium hover:text-accent [&::-webkit-details-marker]:hidden">
        <Icon name="next" className="size-3.5 shrink-0 text-soft motion-safe:transition-transform motion-safe:duration-150 [[open]>summary>&]:rotate-90" />
        {title}
      </summary>
      {children}
    </details>
  );
}

const LANES: Record<"github" | "mac", { title: string; about: string; icon: IconName; none: string; some(count: number): string }> = {
  github: { title: t("Upload"), about: t("This Mac → GitHub"), icon: "upload", none: t("Nothing to upload"), some: (count) => t("{count} to upload", { count }) },
  mac: { title: t("Download"), about: t("GitHub → this Mac"), icon: "download", none: t("Nothing to download"), some: (count) => t("{count} to download", { count }) },
};

function End({ name }: { name: "This Mac" | "GitHub" }) {
  return (
    <span className="flex w-20 shrink-0 flex-col items-center gap-2 text-center text-[13px] leading-4 font-semibold">
      {name === "GitHub" ? <BrandTile name={name} size="xl" /> : <IconTile icon="laptop" size="xl" tone="solid" />}
      {name === "This Mac" ? t("This Mac") : name}
    </span>
  );
}

/** An arrow between the two ends. It is solid and green only when something goes that way. */
function Track({ to, count }: { to: "github" | "mac"; count: number | null }) {
  const { icon, none, some } = LANES[to];
  const moves = !!count;
  const line = <span aria-hidden className={`h-0 min-w-3 flex-1 border-t-2 ${moves ? "border-accent" : "border-dashed border-edge"}`} />;
  const head = (
    <svg aria-hidden viewBox="0 0 8 12" className={`h-3 w-2 shrink-0 ${to === "mac" ? "-mr-1 rotate-180" : "-ml-1"} ${moves ? "text-accent" : "text-edge"}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m2 1.5 4.5 4.5L2 10.5" />
    </svg>
  );
  return (
    <p className="flex items-center">
      {to === "mac" && head}
      {line}
      <span className={`mx-2 inline-flex min-h-7 items-center gap-1.5 rounded-full px-3 py-1 text-[13px] leading-4 ${moves ? "bg-added font-semibold text-accent" : "text-soft"}`}>
        <Icon name={icon} className="size-3.5 shrink-0" />
        {count === null ? LANES[to].title : moves ? some(count) : none}
      </span>
      {line}
      {to === "github" && head}
    </p>
  );
}

/** One direction, and what the other side gets from it. */
function Lane({ to, all }: { to: "github" | "mac"; all: SyncStep[] }) {
  const { title, about, icon } = LANES[to];
  return (
    <section aria-label={t("{title}: {about}", { title, about })} className="panel self-start overflow-hidden">
      <header className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
        <IconTile icon={icon} size="sm" />
        <h3 className="text-[15px] leading-5 font-semibold">{title}</h3>
        <span className="ml-auto text-[12px] leading-4 text-soft">{about}</span>
      </header>
      <ul className="pb-1.5">{grouped(all).map((s) => <Step key={s.key} step={s} to={to} />)}</ul>
    </section>
  );
}

function StepTile({ step }: { step: Pick<SyncStep, "thing" | "name"> }) {
  if (step.thing === "skill") return <SkillTile name={step.name} />;
  if (step.thing === "mcp") return <IconTile icon="mcp" tone="quiet" />;
  if (step.thing === "profile") return <NameTile name={step.name} />;
  return <IconTile icon={step.thing === "instruction" ? "instructions" : "eye"} tone="quiet" />;
}

const SHOWN = 8;

function Step({ step, to }: { step: SyncStep; to: "github" | "mac" }) {
  const inside = partWords(step);
  return (
    <li className="flex items-start gap-3 px-4 py-2">
      <StepTile step={step} />
      <div className="min-w-0 flex-1">
      <p className="[overflow-wrap:anywhere]">
        <span className="font-medium">{step.name}</span> {step.thing !== "mcp" && step.thing !== "ignored" && <span className="text-soft">{KIND[step.thing]}</span>}
      </p>
      <p className={`mt-0.5 text-[12px] leading-4 ${step.undone || step.step === "remove" ? "text-limited" : "text-soft"}`}>{stepWords(step, to)}</p>
      {inside && (
        <details className="mt-1 text-[12px] leading-[18px]">
          <summary className="w-fit cursor-pointer text-accent hover:underline">{inside}</summary>
          <ul className="mt-1 space-y-0.5 text-soft">
            {step.parts.slice(0, SHOWN * 5).map((part) => (
              <li key={part.name} className="flex gap-2 [overflow-wrap:anywhere]">
                <span aria-hidden className={`w-2 shrink-0 font-mono ${part.step === "add" ? "text-loaded" : part.step === "remove" ? "text-blocked" : "text-limited"}`}>
                  {{ add: "+", change: "~", remove: "−" }[part.step]}
                </span>
                <span className="sr-only">{{ add: t("Added"), change: t("Changed"), remove: t("Removed") }[part.step]}</span>
                {part.name}
              </li>
            ))}
            {step.parts.length > SHOWN * 5 && <li>{t("and {count} more", { count: step.parts.length - SHOWN * 5 })}</li>}
          </ul>
        </details>
      )}
      </div>
    </li>
  );
}

/** The saved summary names these two in English, so that it reads the same in any language. */
const movedName = (name: string) => name === "the MCP server list" ? t("the MCP server list") : name === "ignored problems" ? t("ignored problems") : name;

/** Changes that need no click would otherwise go by unseen. */
function LastMoved() {
  const [moved] = useState(() => readMoved());
  if (!moved) return null;
  const some = (all: string[]) => {
    const names = all.map(movedName);
    return list(names.length > SHOWN ? [...names.slice(0, SHOWN), t("{count} more", { count: names.length - SHOWN })] : names);
  };
  return (
    <section aria-label={t("Last changes")} className="mt-3 panel px-4 py-3 text-[12px] leading-[18px]">
      <p className="font-medium">{t("What the last sync moved")} <span className="font-normal text-soft">{when(moved.at)}</span></p>
      {moved.up.length > 0 && <p className="mt-1 flex gap-2 text-soft"><Icon name="upload" className="mt-0.5 size-3.5" /><span className="min-w-0 [overflow-wrap:anywhere]">{t("Uploaded {names}", { names: some(moved.up) })}</span></p>}
      {moved.down.length > 0 && <p className="mt-1 flex gap-2 text-soft"><Icon name="download" className="mt-0.5 size-3.5" /><span className="min-w-0 [overflow-wrap:anywhere]">{t("Downloaded {names}", { names: some(moved.down) })}</span></p>}
    </section>
  );
}

/** Each sync that sent something is a version on GitHub. */
function History({ cloud, again }: Pick<Data, "cloud"> & { again: number }) {
  const { api } = useMachine();
  const [all, setAll] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const [restored, setRestored] = useState(0);
  const { plan } = cloud;
  // Another Mac may have uploaded since. Every comparison brings a new plan, and the versions are read again.
  useEffect(() => {
    let here = true;
    api.versions().then(
      (found) => { if (here) { setAll(found); setError(null); } },
      (e) => { if (here) setError(String(e)); },
    );
    return () => {
      here = false;
    };
  }, [api, plan, again, restored]);
  const goBack = (id: string) => {
    setAsked(null);
    setError(null);
    void api
      .restoreVersion(id)
      .then(() => cloud.check())
      .then(() => setRestored((n) => n + 1))
      .catch((e) => setError(String(e)));
  };
  return (
    <>
      <Heading aside={t("Each upload makes one")}>{t("Versions on GitHub")}</Heading>
      <Failure>{error && backendText(error)}</Failure>
      {all === null && !error && <p className="text-soft">{t("Looking…")}</p>}
      {all?.length === 0 && <p className="text-soft">{t("No version yet. The first sync makes one.")}</p>}
      {all && all.length > 0 && (
        <ul className="card">
          {all.map(({ id, about, at }, i) => (
            <li key={id} className="px-4 py-2.5">
              <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <span className="block" title={about}>{versionTitle(about)}</span>
                  <span className="block text-[12px] leading-4 text-soft tabular-nums">{when(Date.parse(at) / 1000)}</span>
                </span>
                {i === 0 ? (
                  <Badge>{t("Now")}</Badge>
                ) : asked !== id && (
                  <Button disabled={cloud.busy} onClick={() => setAsked(id)}>
                    {t("Go back to this")}
                  </Button>
                )}
              </div>
              {asked === id && i !== 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[10px] bg-field px-3 py-2">
                  <p className="min-w-40 flex-1 text-[12px] leading-4 text-limited">
                    {t("GitHub goes back to this version now. Profiles and ignored problems on this Mac can change at once. Changed files and deletions wait for your review. Newer versions stay in this list.")}
                  </p>
                  <Button onClick={() => setAsked(null)}>{t("Cancel")}</Button>
                  <Button main disabled={cloud.busy} onClick={() => goBack(id)}>
                    {t("Restore this version")}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function when(seconds: number): string {
  return t("{date} at {time}", { date: day(seconds), time: time(new Date(seconds * 1000)) });
}

function note(plan: SyncPlan): string {
  const open = plan.conflicts.filter((c) => !c.keep).length;
  return [
    plan.up.length > 0 && t("Uploading changes only GitHub, which keeps every older version."),
    plan.down.length > 0 && (plan.edits.length > 0 ? t("Downloading changes the files below on this Mac. You can undo that.") : t("Downloading changes only profiles and ignored problems in nikothine.")),
    open === 1 && t("{things} without a choice stays as it is.", { things: plural(open, "thing") }),
    open > 1 && t("{things} without a choice stay as they are.", { things: plural(open, "thing") }),
  ].filter((part): part is string => !!part).reduce((first, next) => first ? t("{first} {next}", { first, next }) : next, "");
}

const KIND = { skill: t("Skill"), profile: t("Profile"), instruction: t("Instructions"), mcp: t("MCP server"), ignored: t("Ignored problem") };

const switchText = (state: boolean | null) => state === null ? t("Unknown") : state ? t("On") : t("Off");

function SavedServers({ id, rows, data }: { id: string; rows: ServerComparison[]; data: Data }) {
  const { scan } = data;
  const [review, setReview] = useState<SwitchReview | null>(null);
  const actions = data.batchChanges ? matchingSwitches(serverSlots(scan), rows.filter(row => row.state === "different")) : [];
  const [all, showAll] = useState(false);
  const differences = rows.filter(row => row.state !== "same");
  const visible = all || !differences.length ? rows : differences;
  const matched = rows.length - differences.length;
  const local = (row: ServerComparison) => {
    switch (row.state) {
      case "absent": return t("Agent not found");
      case "missing": return t("Not listed");
      case "ambiguous": return row.duplicateHere ? t("Multiple entries") : switchText(row.here);
      default: return switchText(row.here);
    }
  };
  return (
    <section aria-label={t("MCP list from Mac {id}", { id })} className="@container">
      <Heading aside={differences.length ? t("{count} of {total} to review", { count: differences.length, total: rows.length }) : undefined}>
        {rich("MCP servers from Mac {id}", { id: <span title={id}>{id.slice(0, 6)}</span> })}
      </Heading>
      {rows.length === 0 ? <p className="text-soft">{t("No servers in the saved list.")}</p> : (
        <>
          <p className="-mt-1.5 mb-3 max-w-[82ch] text-[13px] leading-[18px] text-soft">
            {t("Compare the saved names and switches with this Mac. A matching switch can point to a different account or service. GitHub sync never installs a server or changes a switch.")}
          </p>
          {actions.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <Button icon="sync" size="sm" disabled={data.changes.busy} onClick={() => setReview({ actions, scan, fromMac: id.slice(0, 6) })}>
                {t("Review {switches}…", { switches: plural(actions.length, "switch", "switches") })}
              </Button>
              <span className="text-[12px] text-soft">{t("Choose which local switches to match to this list.")}</span>
            </div>
          )}
          {review && <ServerReview review={review} data={data} close={() => setReview(null)} />}
          {!!scan.problems.length && <p className="mb-2 text-limited">{t("The scan was incomplete. Some local settings are unknown.")}</p>}
          <div className="card">
            <div aria-hidden className="hidden grid-cols-[minmax(0,1fr)_80px_120px_108px] gap-3 border-b border-rule px-4 py-2 text-[12px] text-soft @min-[535px]:grid">
              <span>{t("Server and agent")}</span><span>{t("Saved list")}</span><span>{t("This Mac")}</span>
            </div>
            <ul className="divide-y divide-rule">
              {visible.map(row => {
                const { name, agent, state } = row;
                const lookup = state === "missing" && !row.listedHere;
                const action = state === "absent" ? t("View agents") : lookup ? t("Search registry") : t("View settings");
                const href = state === "absent" ? link(["agents"]) : lookup
                  ? link(["discover", "servers"], { q: name }) : link(["mcp"], { q: name });
                return (
                  <li key={agent + ":" + name} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-4 py-2 @min-[535px]:grid-cols-[minmax(0,1fr)_80px_120px_108px]">
                    <span className="flex min-w-0 items-center gap-2.5">
                      <BrandTile name={name} size="sm" />
                      <span className="min-w-0">
                        <span className="block font-medium [overflow-wrap:anywhere]">{name}</span>
                        <span className="block text-[12px] text-soft">{AGENT[agent]}</span>
                      </span>
                    </span>
                    <span className="col-span-2 text-[13px] @min-[535px]:col-auto">
                      <span className="text-soft @min-[535px]:sr-only">{t("Saved list · ")}</span>{row.duplicateThere ? t("Multiple entries") : switchText(row.on)}
                    </span>
                    <span className={`col-span-2 text-[13px] @min-[535px]:col-auto ${state === "same" ? "text-soft" : "font-medium text-limited"}`}>
                      <span className="text-soft @min-[535px]:sr-only">{t("This Mac · ")}</span>{local(row)}
                    </span>
                    <a href={href} aria-label={t("{action} for {name} in {agent}", { action, name, agent: AGENT[agent] })}
                      className="col-start-2 row-start-1 justify-self-end text-right text-[12px] font-medium text-accent hover:underline @min-[535px]:col-auto @min-[535px]:row-auto">
                      {action}
                    </a>
                  </li>
                );
              })}
            </ul>
            {!!matched && !!differences.length && (
              <button type="button" aria-expanded={all} onClick={() => showAll(!all)} className="block w-full border-t border-rule px-4 py-2.5 text-left text-[13px] font-medium text-accent hover:bg-hover">
                {all ? t("Show only differences") : t("Show {switches}", { switches: plural(matched, "matching switch", "matching switches") })}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ConflictDetails({ item }: { item: Conflict }) {
  if (!item.parts.length) {
    if (item.deleted) return null;
    if (item.thing === "profile") return <p className="mt-1 text-[13px] text-soft">{t("The skills match. The name or description changed.")}</p>;
    if (item.thing === "instruction") return <p className="mt-1 text-[13px] text-soft">{t("Choose GitHub to preview the incoming text before syncing.")}</p>;
    return null;
  }
  const side = { add: t("Only on this Mac"), remove: t("Only on GitHub"), change: t("Different on each side") };
  const list = (
    <ul aria-label={t("Differences in {name}", { name: item.name })} className="mt-2 space-y-1 text-[13px]">
      {item.parts.map(part => (
        <li key={part.name} className="flex flex-wrap justify-between gap-x-3 rounded-[6px] bg-field px-2.5 py-1.5">
          <span className="min-w-0 [overflow-wrap:anywhere]">{part.name}</span>
          <span className="text-soft">{side[part.step]}</span>
        </li>
      ))}
    </ul>
  );
  if (item.parts.length <= 4) return list;
  const kind = item.thing === "profile" ? "skill" : "file";
  return <Fold title={t("Compare {items}", { items: plural(item.parts.length, kind) })}>{list}</Fold>;
}

function Conflicts(props: { all: Conflict[]; choose(key: string, side: Place | null): void; disabled: boolean }) {
  const sides: [Place | null, string, IconName | null][] = [[null, t("Skip"), null], ["mac", t("Keep this Mac’s"), "upload"], ["github", t("Keep GitHub’s"), "download"]];
  return (
    <>
      <Heading>{t("Changed on both sides")}</Heading>
      <p className="-mt-1.5 mb-2.5 text-[13px] leading-[18px] text-soft">{t("Choose a version to replace the other at the next sync. Skip leaves both copies untouched.")}</p>
      <ul className="card">
        {props.all.map((c) => (
          <li key={c.key} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <StepTile step={c} />
              <span className="min-w-40 flex-1 [overflow-wrap:anywhere]">
                <span className="font-medium">{c.name}</span> <span className="text-soft">{KIND[c.thing]}</span>
                <span className={`mt-0.5 block text-[12px] leading-4 ${c.keep && c.deleted !== c.keep ? "text-soft" : "text-limited"}`}>{keepWords(c)}</span>
              </span>
              <span role="radiogroup" aria-label={t("Which {name} to keep", { name: c.name })} className="inline-flex flex-wrap items-center rounded-control bg-field p-[3px]">
                {sides.map(([side, title, icon]) => (
                  <label
                    key={side ?? "skip"}
                    className={`relative flex h-[26px] items-center gap-1 rounded-[6px] px-2.5 text-[12px] leading-4 transition-colors duration-100 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent ${
                      c.keep === side ? "lifted font-medium text-ink" : "text-soft hover:text-ink"
                    } ${props.disabled ? "cursor-default opacity-60" : "cursor-pointer"}`}
                  >
                    <input type="radio" name={c.key} checked={c.keep === side} disabled={props.disabled} onChange={() => props.choose(c.key, side)} className="sr-only" />
                    {icon && <Icon name={icon} className="size-3" />}
                    {title}
                    {side && c.deleted === side && <span className="text-limited">{t("(deleted)")}</span>}
                  </label>
                ))}
              </span>
            </div>
            <ConflictDetails item={c} />
          </li>
        ))}
      </ul>
    </>
  );
}
