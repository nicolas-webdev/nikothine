import { type ReactNode, useMemo, useState } from "react";
import { Logo } from "../parts";
import { loadedSkills } from "../profile-draft";
import { browseProfiles, SORT, STATUS } from "../profile-list";
import { type Route, link, replace } from "../route";
import { NameTile } from "../tile";
import type { Profile, Scan } from "../types";
import { Badge, Button, Icon } from "../ui";
import { AGENT, number, plural } from "../words";
import { CompareProfiles } from "./profile-compare";
import { ProfileFilter } from "./profile-preview";
import { t } from "../i18n";

function Menu({ label, joined, onChange, children }: {
  label: string;
  joined?: boolean;
  onChange(value: string): void;
  children: ReactNode;
}) {
  return (
    <span className={`relative flex w-8 shrink-0 items-center justify-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${
      joined ? "-ml-px rounded-r-control border border-action border-l-white/30 bg-action text-white hover:bg-action-hover"
        : "h-8 rounded-control text-soft hover:bg-field hover:text-ink"
    }`}>
      {joined ? <Icon name="down" className="size-3.5" /> : <span aria-hidden className="text-[12px] tracking-wider">•••</span>}
      <select aria-label={label} title={label} value="" onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 h-full w-full min-w-0 max-w-full cursor-pointer appearance-none overflow-hidden text-ink opacity-0">
        <option value="" disabled>{label}</option>
        {children}
      </select>
    </span>
  );
}

export function ProfileButtons({ scan, loaded }: { scan: Scan; loaded: Set<string> }) {
  const create = (from: "current" | "blank", agent?: string) => (location.hash = link(["profiles", "new"], { from, agent }));
  const choose = loaded.size > 0 && scan.agents.length > 1;
  return (
    <>
      <Button title={t("Open Snapshots")} onClick={() => location.hash = link(["setup"])}>{t("Combine with MCP in Snapshots…")}</Button>
      <Button main={!loaded.size} icon="plus" onClick={() => create("blank")}>{t("New profile")}</Button>
      <span className="flex">
        <Button main={!!loaded.size} joined={choose} icon="profiles" disabled={!loaded.size} onClick={() => create("current")}
          title={loaded.size ? t("Review {skills} before saving", { skills: plural(loaded.size, "loaded skill") }) : t("No skills are loaded on this machine.")}>
          {t("Save current as Profile")}
        </Button>
        {choose && (
          <Menu label={t("Save skills from one agent")} joined onChange={(agent) => create("current", agent)}>
            {scan.agents.map(({ id }) => {
              const count = loadedSkills(scan, id).size;
              return <option key={id} value={id} disabled={!count}>{AGENT[id]} · {plural(count, "skill")}</option>;
            })}
          </Menu>
        )}
      </span>
    </>
  );
}

export function ProfileList({ profiles, scan, loaded, route, share }: {
  profiles: Profile[];
  scan: Scan;
  loaded: Set<string>;
  route: Route;
  share(profile: Profile): void;
}) {
  const agents = useMemo(() => scan.agents.map(({ id }) => ({ id, skills: loadedSkills(scan, id) })), [scan]);
  const known = useMemo(() => new Set(scan.skills.map((s) => s.name)), [scan]);
  const [comparing, setComparing] = useState<string | null>(null);
  const { shown, counts, selected, sort } = browseProfiles(profiles, known, loaded, route.query);
  const query = route.query.get("q") ?? "";
  const filter = (changes: Record<string, string>) => replace(link(["profiles"], { ...Object.fromEntries(route.query), ...changes }));
  const filtered = !!query.trim() || selected !== "all";
  const clear = () => filter({ q: "", status: "" });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 basis-full @min-[610px]:flex-1">
          <ProfileFilter label={t("Filter by name, description or skill")} value={query} onChange={(q) => filter({ q })} />
        </div>
        <select aria-label={t("Profile status")} className="field-control w-40 px-1.5 text-[12px] @max-[610px]:flex-1" value={selected}
          onChange={(e) => filter({ status: e.target.value === "all" ? "" : e.target.value })}>
          {Object.entries(STATUS).map(([id, label]) => (
            <option key={id} value={id}>{label} ({number(counts[id as keyof typeof STATUS])})</option>
          ))}
        </select>
        <select aria-label={t("Sort profiles")} className="field-control px-1.5 text-[12px] @max-[610px]:flex-1" value={sort}
          onChange={(e) => filter({ sort: e.target.value === "name" ? "" : e.target.value })}>
          {Object.entries(SORT).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <Button onClick={() => setComparing((shown[0]?.profile ?? profiles[0]!).id)}>{t("Compare…")}</Button>
      </div>
      <div className="flex h-9 items-center gap-3">
        <p role="status" className="meta tabular-nums">
          {filtered ? t("{shown} of {total}", { shown: number(shown.length), total: plural(profiles.length, "profile") })
            : agents.length ? t("Skills loaded per agent") : t("Saved profiles")}
        </p>
        {filtered && shown.length > 0 && <button type="button" className="text-[12px] font-medium text-accent hover:underline" onClick={clear}>{t("Clear filters")}</button>}
      </div>
      {shown.length === 0 && (
        <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <span className="text-soft">{t("No profiles match these filters.")}</span>
          <Button size="sm" onClick={clear}>{t("Show all profiles")}</Button>
        </div>
      )}
      <ul className="card overflow-hidden empty:hidden" aria-label={t("Profiles")}>
        {shown.map(({ profile, missing, current }) => (
          <li key={profile.id} className="flex items-center pr-2">
            <a
              href={link(["profiles", profile.id])}
              className="flex min-h-[62px] min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2.5 pr-1 pl-4 py-3 transition-colors hover:bg-hover focus-visible:outline-offset-[-2px]"
            >
              <NameTile name={profile.name} />
              <span className="min-w-0 flex-1 basis-[220px]">
                <span className="flex items-center gap-2">
                  <span title={profile.name} className="truncate text-[15px] leading-5 font-semibold">{profile.name}</span>
                  {current && <Badge tone="loaded">{t("Matches current skills")}</Badge>}
                  {missing > 0 && <Badge tone="limited">{t("{count} missing", { count: number(missing) })}</Badge>}
                </span>
                {profile.about && (
                  <span title={profile.about} className="block truncate text-[13px] leading-[18px] text-soft">{profile.about}</span>
                )}
              </span>
              <span className="flex max-w-full flex-1 basis-full justify-between @min-[750px]:flex-initial flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="flex flex-wrap items-center gap-1">
                  {agents.map(({ id, skills }) => {
                    const loaded = profile.skills.filter((name) => skills.has(name)).length;
                    return (
                      <span
                        key={id}
                        title={t("{count} loaded in {agent}", { count: number(loaded), agent: AGENT[id] })}
                        className={`inline-flex h-6 items-center gap-1 rounded-[6px] bg-field px-1.5 text-[12px] tabular-nums ${
                          loaded > 0 ? "text-ink" : "text-soft"
                        }`}
                      >
                        <Logo id={id} className="size-[14px] text-[13px]" />
                        <span style={{ minWidth: Math.max(2, number(skills.size).length) + "ch" }} className="text-right">{number(loaded)}</span>
                        <span className="sr-only">{t(" loaded in {agent}", { agent: AGENT[id] })}</span>
                      </span>
                    );
                  })}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-[12px] leading-4 text-soft tabular-nums">
                  <span className="min-w-[72px] text-right whitespace-nowrap">{plural(profile.skills.length, "skill")}</span>
                </span>
              </span>
            </a>
            <Menu label={t("Actions for {name}", { name: profile.name })} onChange={(action) => {
              if (action === "compare") setComparing(profile.id);
              else if (action === "share") share(profile);
              else location.hash = link(["profiles", profile.id, action]);
            }}>
              <option value="edit">{t("Edit")}</option>
              <option value="duplicate">{t("Duplicate")}</option>
              <option value="compare">{t("Compare…")}</option>
              <option value="share">{t("Share…")}</option>
            </Menu>
          </li>
        ))}
      </ul>
      {comparing && <CompareProfiles profiles={profiles} loaded={loaded} initial={comparing} close={() => setComparing(null)} />}
    </>
  );
}
