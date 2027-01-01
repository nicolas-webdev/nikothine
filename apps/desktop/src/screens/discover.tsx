import { composing } from "../keyboard";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMachine } from "../api";
import type { Data } from "../app";
import { type Candidate, type Found, agentsWithServer, agentsWithSkill, brief, gaps, isManual, pick, targetText, understand, engineError } from "../discover";
import { AddServerDialog } from "../add-server";
import { InstallDialog, type SkillSource } from "../install";
import { Logos } from "../parts";
import { COLLECTIONS, SERVERS, SERVER_TOPICS, SKILL_TOPICS, TOPIC_LABEL } from "../popular";
import { Failed, period } from "../preview";
import { type Route, link, replace } from "../route";
import type { FoundServer, FoundServers, FoundSkill, RepoSkill } from "../types";
import { hueOf } from "../identity";
import { BrandTile, SkillTile } from "../tile";
import { Badge, Button, EmptyState, Icon, Segmented, Title } from "../ui";
import { AGENT, list, plural } from "../words";
import { rich, t } from "../i18n";

type Tab = "skills" | "servers";
type Results =
  | { state: "reading" }
  | { state: "failed"; why: string }
  | { state: "skills"; skills: FoundSkill[] }
  | { state: "servers"; servers: FoundServer[]; next: string | null };

/** Answers of this session, so that going back shows them at once. */
const seen = new Map<string, Results>();
const repos = new Map<string, RepoSkill[]>();

export type ServerChoice = { candidate: Candidate; about: FoundServer | null };

export function Discover({ data, route }: { data: Data; route: Route }) {
  const { api, destination } = useMachine();
  const tab: Tab = route.path[1] === "servers" ? "servers" : "skills";
  const query = route.query.get("q") ?? "";
  const repo = route.query.get("repo");
  const [text, setText] = useState(query);
  const [results, setResults] = useState<Results | null>(null);
  const [pasted, setPasted] = useState<Extract<Found, { kind: "servers" | "wrong" }> | null>(null);
  const [skill, setSkill] = useState<SkillSource | null>(null);
  const [server, setServer] = useState<ServerChoice | null>(null);
  const [more, setMore] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => setText(query), [query]);
  const key = `${tab}:${query.toLowerCase()}`;
  /** The search on screen. An answer to an older one is kept for later and not shown. */
  const current = useRef(key);
  current.current = key;
  const run = (again = false) => {
    const known = seen.get(key);
    if (!query) return setResults(null);
    if (known && !again) return setResults(known);
    setResults({ state: "reading" });
    const done = (found: Results) => {
      if (found.state !== "failed") seen.set(key, found);
      if (current.current === key) setResults(found);
    };
    (tab === "skills"
      ? api.library<FoundSkill[]>({ op: "search_skills", query }).then((skills): Results => ({ state: "skills", skills }))
      : api.library<FoundServers>({ op: "search_servers", query, from: null }).then((found): Results => ({ state: "servers", ...found }))
    ).then(done, (error) => done({ state: "failed", why: String(error) }));
  };
  // A tab switch should paint the new results or their placeholder on its first frame.
  useLayoutEffect(() => run(), [api, tab, query]);

  const go = (input: string) => {
    const found = understand(input);
    setPasted(null);
    if (found.kind === "words") {
      if (found.words.length >= 2) location.hash = link(["discover", tab], { q: found.words });
    } else if (found.kind === "repo") {
      if (found.path !== null) setSkill({ repo: found.repo, path: found.path, name: found.path.split("/").at(-1) || found.repo, commit: found.commit });
      else if (found.skill) setSkill({ repo: found.repo, path: null, name: found.skill });
      else location.hash = link(["discover", "skills"], { repo: found.repo });
    } else {
      if (found.kind === "servers" && tab !== "servers") replace(link(["discover", "servers"]));
      setPasted(found);
      if (found.kind === "servers" && found.servers.length === 1) setServer({ candidate: found.servers[0]!, about: null });
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    go(text);
  };
  const typed = understand(text);
  const verb = typed.kind === "words" ? t("Search") : typed.kind === "repo" && !typed.skill && !typed.path ? t("Browse") : t("Review");
  const loadMore = async () => {
    if (results?.state !== "servers" || !results.next) return;
    setMore(true);
    try {
      const page = await api.library<FoundServers>({ op: "search_servers", query, from: results.next });
      const known = new Set(results.servers.map((s) => s.id));
      const all: Results = { state: "servers", servers: [...results.servers, ...page.servers.filter((s) => !known.has(s.id))], next: page.next };
      seen.set(key, all);
      if (current.current === key) setResults(all);
    } catch (error) {
      setPasted({ kind: "wrong", why: t("Could not load more. {reason}.", { reason: engineError(error) }) });
    } finally {
      setMore(false);
    }
  };

  return (
    <div className="mx-auto max-w-[920px]">
      <Title
        about={t("Read a skill or server first, then add it to the agents you choose.")}
        aside={
          <Segmented<Tab>
            label={t("What to look for")}
            value={tab}
            options={{ skills: t("Skills"), servers: t("MCP servers") }}
            onChange={(next) => {
              setPasted(null);
              location.hash = link(["discover", next], { q: query });
            }}
          />
        }
      >
        {t("Discover")}
      </Title>
      <form onSubmit={submit} role="search" className="flex gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center gap-3 panel px-4 transition-colors focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent hover:border-soft/50">
          <Icon name="search" className="size-[18px] text-soft" />
          <input
            ref={field}
            autoFocus
            aria-label={tab === "skills" ? t("Search skills") : t("Search MCP servers")}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e.nativeEvent)) return;
              if (e.key === "Escape" && text) {
                e.preventDefault();
                setText("");
              }
            }}
            onPaste={(e) => {
              // A line field joins the lines of JSON. The clipboard still has them.
              const whole = e.clipboardData.getData("text");
              if (understand(whole).kind === "words") return;
              e.preventDefault();
              setText(whole.replace(/\s+/g, " ").trim());
              go(whole);
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder={tab === "skills" ? t("What should your agent be good at?") : t("Which app or tool should your agent use?")}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-hidden"
          />
          {text && (
            <button type="button" aria-label={t("Clear the search")} onClick={() => { setText(""); setPasted(null); replace(link(["discover", tab])); field.current?.focus(); }}
              className="grid size-6 place-items-center rounded-full text-soft hover:bg-hover hover:text-ink">
              <Icon name="close" className="size-3.5" />
            </button>
          )}
        </label>
        <Button main size="lg" className="min-h-12! w-25 rounded-[14px]!" disabled={text.trim().length < 2} onClick={() => go(text)}>{verb}</Button>
      </form>
      <p className="mt-2 px-1 text-[13px] leading-[18px] text-soft">
        {tab === "skills" ? t("Or paste owner/repo, a GitHub or skills.sh link, or an npx skills add command.") : t("Or paste a server URL, start command or MCP settings in JSON.")}
      </p>
      {pasted?.kind === "wrong" && <div className="mt-4"><Failed>{pasted.why}</Failed></div>}
      {pasted?.kind === "servers" && pasted.servers.length > 1 && (
        <Group title={t("{servers} in what you pasted", { servers: plural(pasted.servers.length, "server") })}>
          <ul className="card overflow-hidden">
            {pasted.servers.map((one) => (
              <Row key={one.name} tile={<BrandTile name={one.name} />} title={one.name} about={targetText(one.target)} meta={one.needs.length ? t("Needs {items}", { items: one.needs.join(", ") }) : undefined}
                action={t("Review")} onOpen={() => setServer({ candidate: one, about: null })} />
            ))}
          </ul>
        </Group>
      )}
      <div className="pb-6">
        {repo && tab === "skills" && !query ? (
          <Repository repo={repo} data={data} open={setSkill} />
        ) : query ? (
          <Listing
            {...{ results, data, query, tab, more }}
            retry={() => run(true)}
            loadMore={() => void loadMore()}
            openSkill={(one) => setSkill({ repo: one.repo, path: null, name: one.name })}
            openServer={setServer}
          />
        ) : (
          <Start tab={tab} data={data} search={(words) => { location.hash = link(["discover", tab], { q: words }); }} openServer={setServer} />
        )}
      </div>
      {skill && <InstallDialog data={data} source={skill} find={(one) => findSkill(api.library, one)} close={() => setSkill(null)} />}
      {server && <AddServerDialog data={data} choice={server} remote={destination !== null} close={() => setServer(null)} />}
    </div>
  );
}

async function listRepo(library: ReturnType<typeof useMachine>["api"]["library"], repo: string): Promise<RepoSkill[]> {
  const known = repos.get(repo);
  if (known) return known;
  const found = await library<RepoSkill[]>({ op: "repo_skills", repo });
  repos.set(repo, found);
  return found;
}

/** A directory gives a name. The folder comes from the repository itself. */
async function findSkill(library: ReturnType<typeof useMachine>["api"]["library"], source: SkillSource): Promise<string> {
  if (source.path !== null) return source.path;
  const found = pick(await listRepo(library, source.repo), source.name);
  if (!found) throw new Error(t("{repo} has no folder for {name}. Browse the repository to choose one.", { repo: source.repo, name: source.name }));
  return found.path;
}

function Group({ title, about, children }: { title: string; about?: string; children: React.ReactNode }) {
  return (
    <section className="mt-9">
      <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.014em]">{title}</h2>
      {about && <p className="text-[13px] leading-[18px] text-soft">{about}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Row(props: {
  title: string;
  about?: string | undefined;
  meta?: string | undefined;
  aside?: React.ReactNode;
  tile: React.ReactNode;
  action: string;
  onOpen(): void;
}) {
  return (
    <li className="group relative flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-hover">
      {props.tile}
      <div className="min-w-0 flex-1">
        <button type="button" onClick={props.onOpen} className="block max-w-full truncate text-left text-[15px] leading-5 font-semibold tracking-[-0.01em] after:absolute after:inset-0">
          {props.title}
        </button>
        {props.about && <p className="line-clamp-2 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">{props.about}</p>}
        {props.meta && <p className="mt-1 text-[13px] leading-[18px] text-soft [overflow-wrap:anywhere]">{props.meta}</p>}
      </div>
      {props.aside}
      <span aria-hidden className="inline-flex h-7 shrink-0 items-center rounded-full bg-added px-3.5 text-[12px] font-semibold text-accent transition-colors group-hover:bg-action group-hover:text-white">
        {props.action}
      </span>
    </li>
  );
}

/** A picture of what is inside: tiles of its topics, drawn as skills are drawn everywhere else. */
function Cover({ topics }: { topics: readonly string[] }) {
  return (
    <span aria-hidden className="flex h-[92px] items-center justify-center gap-2.5 overflow-hidden tile-cover" style={{ "--h": hueOf(topics[0]!) } as React.CSSProperties}>
      {topics.map((topic, i) => (
        <span key={topic} className={`rounded-[12px] shadow-[0_6px_16px_-4px_#00000033] transition-transform duration-300 ease-out ${["-rotate-6 motion-safe:group-hover:-translate-y-1", "-translate-y-1 motion-safe:group-hover:-translate-y-2.5", "rotate-6 motion-safe:group-hover:-translate-y-1"][i]}`}>
          <SkillTile name={topic} size="lg" />
        </span>
      ))}
    </span>
  );
}

function Start({ tab, data, search, openServer }: { tab: Tab; data: Data; search(words: string): void; openServer(choice: ServerChoice): void }) {
  return (
    <>
      <div aria-label={t("Topics")} role="group" className="mt-4 flex flex-wrap gap-1.5">
        {(tab === "skills" ? SKILL_TOPICS : SERVER_TOPICS).map((topic) => (
          <button key={topic} type="button" onClick={() => search(topic)}
            className="inline-flex h-8 grow basis-[29%] items-center gap-2 rounded-full bg-raised @min-[720px]:basis-[18%] pr-3.5 pl-1.5 text-[13px] font-medium text-ink/85 shadow-(--button-shadow) transition-colors hover:bg-field hover:text-ink">
            <SkillTile name={topic} size="xs" />
            {TOPIC_LABEL[topic] ?? topic}
          </button>
        ))}
      </div>
      {tab === "skills" ? (
        <Group title={t("Collections")} about={t("Browse the skills in each GitHub repository and review them before installing.")}>
          <div className="grid auto-rows-fr gap-3 @min-[480px]:grid-cols-2 @min-[760px]:grid-cols-3">
            {COLLECTIONS.map(({ repo, title, about, topics }) => (
              <a key={repo} href={link(["discover", "skills"], { repo })} title={repo} className="group block overflow-hidden panel-link">
                <Cover topics={topics} />
                <span className="flex items-start gap-3 px-4 py-3.5">
                  <BrandTile name={title} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-5 font-semibold tracking-[-0.01em]">{title}</span>
                    <span className="block text-[13px] leading-[18px] text-soft">{about}</span>
                  </span>
                </span>
                <span className="sr-only">{repo}</span>
              </a>
            ))}
          </div>
        </Group>
      ) : (
        <Group title={t("Popular servers")} about={t("Review the address or command, then choose which agents can use it.")}>
          <ul className="grid auto-rows-fr gap-3 @min-[600px]:grid-cols-2">
            {SERVERS.map(({ name, title, about, target, signIn }) => {
              const having = agentsWithServer(data.scan, target);
              return (
                <li key={name} className="@container relative flex items-center gap-3.5 panel-link px-4 py-3.5">
                  <BrandTile name={title} size="lg" />
                  <span className="flex min-w-0 flex-1 flex-col self-stretch">
                    <span className="flex items-center justify-between gap-1">
                      <button type="button" className="text-left text-[15px] leading-5 font-semibold tracking-[-0.01em] after:absolute after:inset-0"
                        aria-describedby={`about-${name} setup-${name}`}
                        title={having.length ? t("Registered in {agents}", { agents: list(having.map((id) => AGENT[id])) }) : undefined}
                        onClick={() => openServer({ candidate: { name, target, needs: [] }, about: null })}>
                        {title}
                      </button>
                      <Icon name="next" className="size-3.5 shrink-0 text-soft" />
                    </span>
                    <span id={`about-${name}`} className="block flex-1 text-[13px] leading-[18px] text-soft">{about}</span>
                    <span id={`setup-${name}`} className="mt-1 flex min-h-4 items-center justify-between gap-1 text-[12px] leading-4 text-soft">
                      {target.kind === "program" ? t("Runs on this Mac") : signIn ? t("Sign-in required") : t("No account needed")}
                      {having.length > 0 && (
                        <span>
                          <span className="hidden items-center gap-1.5 @min-[330px]:flex">
                            {rich("In {agents}", { agents: <Logos agents={having} /> })}
                          </span>
                          <span className="@min-[330px]:hidden">{t("In {count}", { count: plural(having.length, "agent") })}</span>
                        </span>
                      )}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </Group>
      )}
    </>
  );
}

function Waiting({ what }: { what: string }) {
  return (
    <div role="status" aria-label={what} className="card mt-5">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} aria-hidden className="space-y-2 px-4 py-3.5">
          <div className="skeleton-line h-3" style={{ width: `${22 + ((i * 31) % 26)}%` }} />
          <div className="skeleton-line h-2.5" style={{ width: `${48 + ((i * 17) % 34)}%` }} />
        </div>
      ))}
    </div>
  );
}

function Listing(props: {
  results: Results | null;
  data: Data;
  query: string;
  tab: Tab;
  more: boolean;
  retry(): void;
  loadMore(): void;
  openSkill(skill: FoundSkill): void;
  openServer(choice: ServerChoice): void;
}) {
  const { results, data, query } = props;
  if (!results || results.state === "reading") return <Waiting what={props.tab === "skills" ? t("Searching skills.sh") : t("Searching the official MCP registry")} />;
  if (results.state === "failed") {
    return (
      <EmptyState className="mt-5" art="error" title={t("The search did not work")} actions={<Button main icon="reload" onClick={props.retry}>{t("Try again")}</Button>}>
        {t("{reason}. You can still paste a link or a command above.", { reason: engineError(results.why) })}
      </EmptyState>
    );
  }
  const count = results.state === "skills" ? results.skills.length : results.servers.length;
  if (count === 0) {
    return (
      <EmptyState className="mt-5" title={t("Nothing found for “{query}”", { query })} actions={<Button onClick={() => { location.hash = link(["discover", props.tab]); }}>{t("Start again")}</Button>}>
        {t("Try one general word, or paste the link of a repository.")}
      </EmptyState>
    );
  }
  return (
    <>
      <p role="status" className="mt-5 mb-2 px-1 text-[12px] leading-4 text-soft">
        {results.state === "skills"
          ? t("{results} for “{query}” from skills.sh", { results: plural(count, "result"), query })
          : results.next
            ? t("First {count} results for “{query}” from the official MCP registry", { count, query })
            : t("{results} for “{query}” from the official MCP registry", { results: plural(count, "result"), query })}
      </p>
      <ul className="card overflow-hidden">
        {results.state === "skills"
          ? results.skills.map((one) => {
              const having = agentsWithSkill(data.scan, one.name);
              return (
                <Row key={`${one.repo}/${one.name}`} tile={<SkillTile name={one.name} />} title={one.name} about={one.repo} action={t("Review")} onOpen={() => props.openSkill(one)}
                  aside={
                    <>
                      {having.length > 0 && <span title={t("You already have a skill with this name")}><Logos agents={having} /></span>}
                      <span className="w-16 shrink-0 text-right text-[12px] text-soft tabular-nums" title={t("Installs counted by skills.sh")}>
                        {brief(one.installs)}<span className="sr-only"> {t("installs")}</span>
                        <Icon name="download" className="ml-1 inline size-3" />
                      </span>
                    </>
                  } />
              );
            })
          : results.servers.map((one) => {
              const best = one.ways[0];
              const having = one.ways.flatMap((w) => agentsWithServer(data.scan, w.target));
              const kinds = [...new Set(one.ways.map((w) => (w.target.kind === "remote" ? t("Web address") : t("Runs on this Mac"))))];
              return (
                <Row key={one.id} tile={<BrandTile name={one.title} />} title={one.title} about={one.description} meta={one.id} action={best ? t("Review") : t("Details")}
                  onOpen={() => props.openServer({ candidate: { name: serverName(one), target: best?.target ?? { kind: "remote", url: "" }, needs: best?.needs ?? [] }, about: one })}
                  aside={
                    <span className="hidden shrink-0 flex-col items-end gap-1 @min-[560px]:flex">
                      {having.length > 0 && <Logos agents={[...new Set(having)]} />}
                      {kinds.map((kind) => <Badge key={kind}>{kind}</Badge>)}
                      {best && gaps(best).length > 0 && <Badge tone="limited">{t("Needs something from you")}</Badge>}
                      {(!best || (isManual(best) && !gaps(best).length)) && <Badge tone="limited">{t("Manual setup")}</Badge>}
                    </span>
                  } />
              );
            })}
      </ul>
      {results.state === "servers" && results.next && (
        <div className="mt-3 flex justify-center">
          <Button disabled={props.more} onClick={props.loadMore}>{props.more ? t("Loading…") : t("Show more")}</Button>
        </div>
      )}
      <p className="mt-3 px-1 text-[13px] leading-[18px] text-soft">
        {t("Anyone can publish here. Read what you add, and look at who made it.")}
      </p>
    </>
  );
}

function serverName(one: FoundServer): string {
  const last = one.id.split("/").at(-1) ?? one.id;
  return last.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^(mcp-server-|mcp-)|(-mcp-server|-mcp)$/g, "").replace(/^[-_]+|[-_]+$/g, "").slice(0, 64) || "server";
}

function Repository({ repo, data, open }: { repo: string; data: Data; open(source: SkillSource): void }) {
  const { api, destination } = useMachine();
  const [found, setFound] = useState<RepoSkill[] | { error: string } | null>(repos.get(repo) ?? null);
  const [filter, setFilter] = useState("");
  const [tries, again] = useState(0);
  useEffect(() => {
    let live = true;
    setFound(repos.get(repo) ?? null);
    listRepo(api.library, repo).then((all) => live && setFound(all), (error) => live && setFound({ error: String(error) }));
    return () => { live = false; };
  }, [api, repo, tries]);
  const shown = Array.isArray(found) ? found.filter((s) => `${s.name} ${s.path}`.toLowerCase().includes(filter.trim().toLowerCase())) : [];
  return (
    <section className="mt-5">
      <header className="mb-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="min-w-0 flex-1 truncate text-[15px] leading-6 font-semibold">{repo}</h2>
        {Array.isArray(found) && found.length > 8 && (
          <input type="search" aria-label={t("Filter these skills")} placeholder={t("Filter {count} skills", { count: found.length })} value={filter} onChange={(e) => setFilter(e.target.value)} className="quiet-input w-48" />
        )}
        {!destination && <Button size="sm" icon="globe" onClick={() => void api.openGitHub(repo)}>{t("Open on GitHub")}</Button>}
      </header>
      {found === null && <Waiting what={t("Reading {repo}", { repo })} />}
      {found && "error" in found && (
        <EmptyState art="error" title={t("Could not read this repository")} actions={<Button main icon="reload" onClick={() => again((n) => n + 1)}>{t("Try again")}</Button>}>
          {found.error.includes("gh auth login")
            ? `${engineError(found.error)}${period(engineError(found.error))}`
            : t("{reason}. A private repository needs the GitHub CLI, signed in with gh auth login.", { reason: engineError(found.error) })}
        </EmptyState>
      )}
      {Array.isArray(found) && shown.length === 0 && <p role="status" className="px-1 py-6 text-soft">{filter ? t("No skill here matches “{filter}”.", { filter }) : t("This repository has no skills that nikothine can install.")}</p>}
      {shown.length > 0 && (
        <ul className="card overflow-hidden">
          {shown.map((one) => {
            const having = agentsWithSkill(data.scan, one.name);
            return (
              <Row key={one.path} tile={<SkillTile name={one.name} />} title={one.name} about={one.path && one.path !== one.name ? one.path : undefined} action={t("Review")}
                aside={having.length > 0 && <Logos agents={having} />}
                onOpen={() => open({ repo, path: one.path, name: one.name })} />
            );
          })}
        </ul>
      )}
    </section>
  );
}
