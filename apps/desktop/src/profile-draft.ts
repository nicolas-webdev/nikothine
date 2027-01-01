import type { Route } from "./route";
import { isLoaded } from "./summary";
import type { AgentId, Profile, Scan } from "./types";
import { AGENT, order } from "./words";
import { t } from "./i18n";

/** Profiles store names once, even when several agents or copies load a skill. */
export function loadedSkills(scan: Scan, agent?: AgentId): Set<string> {
  const names = new Set<string>();
  for (const skill of scan.skills) {
    if (skill.cells.some((c) => (!agent || c.agent === agent) && c.entries.some(isLoaded))) {
      names.add(skill.name);
    }
  }
  return names;
}

export function matchesCurrent(profile: Profile, loaded: Set<string>) {
  return loaded.size > 0 && profile.skills.length === loaded.size && profile.skills.every((n) => loaded.has(n));
}

export function filterProfiles(profiles: Profile[], text: string) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return profiles;
  return profiles.filter((p) => {
    const content = [p.name, p.about, ...p.skills].join(" ").toLowerCase();
    return words.every((word) => content.includes(word));
  });
}

export function nameTaken(profiles: Profile[], name: string, id: string) {
  const wanted = name.trim().toLowerCase();
  return profiles.some((p) => p.id !== id && p.name.toLowerCase() === wanted);
}

function uniqueName(profiles: Profile[], base: string) {
  let name = base;
  for (let i = 2; nameTaken(profiles, name, ""); i++) {
    const suffix = ` (${i})`;
    name = [...base].slice(0, 100 - suffix.length).join("").trimEnd() + suffix;
  }
  return name;
}

export type ProfileDraft =
  | { kind: "edit" | "duplicate"; source: Profile }
  | { kind: "current"; agent?: AgentId }
  | { kind: "new"; skills: string[] };

/** A profile named “New” can itself have the id "new". */
export function draftFor({ path: [, id, action], query }: Route, profile?: Profile): ProfileDraft | null {
  if (profile && (action === "edit" || action === "duplicate")) return { kind: action, source: profile };
  if (id !== "new" || action) return null;
  if (query.get("from") === "current") {
    const agent = query.get("agent");
    if (!agent) return { kind: "current" };
    return Object.hasOwn(AGENT, agent) ? { kind: "current", agent: agent as AgentId } : null;
  }
  if (profile && !query.has("skills") && query.get("from") !== "blank") return null;
  const skills = (query.get("skills") ?? "").split(",").filter(Boolean);
  return { kind: "new", skills: [...new Set(skills)].sort(order) };
}

export function startProfile(draft: ProfileDraft, profiles: Profile[], scan: Scan, now = new Date()): Profile {
  switch (draft.kind) {
    case "edit":
      return draft.source;
    case "duplicate": {
      const base = t("Copy of {name}", { name: [...draft.source.name].slice(0, 92).join("").trimEnd() });
      return { ...draft.source, id: "", name: uniqueName(profiles, base) };
    }
    case "current": {
      const date = now.toLocaleDateString("sv-SE");
      const name = uniqueName(profiles, `${draft.agent ? AGENT[draft.agent] : t("Current")} · ${date}`);
      return { id: "", name, about: "", skills: [...loadedSkills(scan, draft.agent)].sort(order) };
    }
    case "new":
      return { id: "", name: "", about: "", skills: draft.skills };
  }
}
