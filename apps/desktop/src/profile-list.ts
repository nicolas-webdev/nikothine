import { filterProfiles, matchesCurrent } from "./profile-draft";
import type { Profile } from "./types";
import { order } from "./words";
import { t } from "./i18n";

export const STATUS = {
  all: t("All profiles"), complete: t("All skills here"), missing: t("Missing skills"), current: t("Matches current"), empty: t("Empty"),
};
export const SORT = {
  name: t("Name A–Z"), reverse: t("Name Z–A"), most: t("Most skills"), least: t("Fewest skills"), missing: t("Most missing"),
};

export function browseProfiles(profiles: Profile[], known: Set<string>, loaded: Set<string>, query: URLSearchParams) {
  const status = query.get("status") ?? "";
  const sort = query.get("sort") ?? "";
  const selected = Object.hasOwn(STATUS, status) ? status : "all";
  const counts = { all: 0, complete: 0, missing: 0, current: 0, empty: 0 };
  const shown = filterProfiles(profiles, query.get("q") ?? "").map((profile) => {
    const missing = profile.skills.filter((name) => !known.has(name)).length;
    const current = matchesCurrent(profile, loaded);
    const group = !profile.skills.length ? "empty" : missing ? "missing" : "complete";
    counts.all++;
    counts[group]++;
    if (current) counts.current++;
    return { profile, missing, current, group };
  }).filter((row) => selected === "all" || selected === row.group || (selected === "current" && row.current));
  shown.sort((a, b) => {
    const byName = order(a.profile.name, b.profile.name);
    const size = a.profile.skills.length - b.profile.skills.length;
    switch (sort) {
      case "reverse": return -byName;
      case "most": return -size || byName;
      case "least": return size || byName;
      case "missing": return b.missing - a.missing || byName;
      default: return byName;
    }
  });
  return { shown, counts, selected, sort: Object.hasOwn(SORT, sort) ? sort : "name" };
}

export function compareSkills(first: string[], second: string[]) {
  const left = new Set(first);
  const right = new Set(second);
  return {
    left: [...left].filter((s) => !right.has(s)).sort(order),
    both: [...left].filter((s) => right.has(s)).sort(order),
    right: [...right].filter((s) => !left.has(s)).sort(order),
  };
}
