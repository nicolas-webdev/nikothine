import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { desktop, useMachine } from "./api";
import type { Data } from "./app";
import { InstallDialog } from "./install";
import { readInstallLink } from "./install-link";
import { turnPreview, turnTargets, wouldEmpty } from "./profile-actions";
import type { Turned, Upstream } from "./types";
import { Button } from "./ui";
import { AGENT } from "./words";
import { backendText, t } from "./i18n";

/** The native dialog has nothing below it, so skipped skills are listed here. */
export function profileSummary(found: Turned) {
  const preview = turnPreview(found, "only");
  const nothing = !found.plan.edits.length && preview.limited;
  const rows = [backendText(found.title), nothing ? t("Nothing can be changed.") : preview.summary];
  for (const [agent, group] of preview.byAgent) {
    if (group.on.length) rows.push(t("{agent} on · {skills}", { agent: AGENT[agent], skills: group.on.join(", ") }));
    if (group.off.length) rows.push(t("{agent} off · {skills}", { agent: AGENT[agent], skills: group.off.join(", ") }));
  }
  rows.push(...found.plan.edits.map(edit => edit.path));
  if (preview.limited && !nothing) rows.push(t("Unavailable skills and refused changes will be skipped."));
  for (const { why, skills } of found.skipped) rows.push(t("Skipped · {why}: {skills}", { why: backendText(why), skills: skills.join(", ") }));
  for (const refused of found.plan.refused) rows.push(t("Not possible · {why}", { why: backendText(refused) }));
  return rows.join("\n");
}

const dialog = (message: string, apply = false, more = false) => invoke<boolean>("review_profile", { message, apply, more });

/** Keep native confirmations readable even for profiles with hundreds of switches. */
export function reviewPages(summary: string) {
  const pages: string[] = [];
  let page = "";
  for (const line of summary.split("\n")) {
    for (const part of line.match(/.{1,380}(?:, |$)|.{1,380}/gu) ?? []) {
      if (page && (page.length + part.length > 650 || page.split("\n").length >= 10)) {
        pages.push(page);
        page = "";
      }
      page += (page ? "\n" : "") + part;
    }
  }
  if (page) pages.push(page);
  return pages;
}

/** Use the same preview stamp and empty-agent guard as Profiles. No window navigation. */
function useProfileMenu(data: Data | null) {
  const { api, destination } = useMachine();
  const current = useRef(data);
  current.current = data;
  const ready = !!data;
  const lastMenu = useRef("");
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      const list = ready && !destination ? await api.profiles().catch(() => []) : [];
      if (!active || request !== generation) return;
      const profiles = list.filter(p => p.skills.length).map(p => [p.id, p.name]);
      const names = JSON.stringify(profiles);
      if (names === lastMenu.current) return;
      try {
        await invoke("set_profile_menu", { profiles });
        lastMenu.current = names;
      } catch { lastMenu.current = ""; }
    };
    void refresh();
    window.addEventListener("profiles-changed", refresh);
    return () => {
      active = false;
      window.removeEventListener("profiles-changed", refresh);
    };
  }, [api, destination, ready, data?.cloud.at, data?.scan]);

  useEffect(() => {
    if (!desktop || destination) return;
    let active = true;
    let waiting = false;
    const choose = async (event: Event) => {
      const context = current.current;
      if (!context || waiting || context.changes.busy) return;
      waiting = true;
      try {
        const id = (event as CustomEvent<string>).detail;
        const profile = (await api.profiles()).find(p => p.id === id);
        if (!active) return;
        if (!profile) return void await dialog(t("This profile is no longer available. Refresh Profiles."));
        const { scan } = context;
        const agents = turnTargets(scan, profile.skills, scan.agents.map(a => a.id), "only");
        if (!agents.length) return void await dialog(t("No skill switches can change for this profile on this Mac."));
        const found = await api.previewTurn(profile, agents, "only");
        if (!active) return;
        const unsafe = wouldEmpty(scan.skills, profile.skills, turnPreview(found, "only"));
        if (unsafe.length) return void await dialog(t("This would turn off every skill in an agent. Review it in Profiles."));
        const summary = profileSummary(found);
        if (!found.plan.edits.length) {
          const [first, ...rest] = reviewPages(summary);
          return void await dialog(rest.length ? t("{page}\nOpen Profiles to see the rest.", { page: first! }) : summary);
        }
        const pages = reviewPages(summary);
        for (const [i, page] of pages.entries()) {
          const heading = pages.length > 1 ? t("This Mac · {current} of {total}", { current: i + 1, total: pages.length }) : t("This Mac");
          if (!await dialog(`${heading}\n${page}`, true, i + 1 < pages.length) || !active) return;
        }
        // A rescan alone changes nothing. The core refuses the stamp when the files did change.
        const now = current.current;
        const moved = now && now.scan !== scan && (turnTargets(now.scan, profile.skills, agents, "only").join() !== agents.join()
          || wouldEmpty(now.scan.skills, profile.skills, turnPreview(found, "only")).length > 0);
        if (!now || now.changes.busy || moved) {
          return void await dialog(t("This Mac changed during review. Choose the profile again."));
        }
        await now.changes.perform(async () => {
          try {
            return await api.turn(profile, agents, "only", found.plan.stamp);
          } catch (error) {
            await dialog(t("Could not switch profiles. Refresh and check the changes in Activity → History."));
            throw error;
          }
        });
      } catch {
        if (active) await dialog(t("Could not review this profile. Open Profiles and try again.")).catch(() => {});
      } finally {
        waiting = false;
      }
    };
    window.addEventListener("switch-profile", choose);
    return () => {
      active = false;
      window.removeEventListener("switch-profile", choose);
    };
  }, [api, destination]);
}

export function NativeShortcuts({ data }: { data: Data | null }) {
  const [pending, setPending] = useState<Upstream | "invalid" | null>(null);
  const [review, setReview] = useState<Upstream | null>(null);
  useProfileMenu(data);
  useEffect(() => {
    if (!desktop) return;
    const read = async () => {
      const raw = await invoke<string | null>("take_install_link").catch(() => null);
      if (raw) setPending(readInstallLink(raw) ?? "invalid");
    };
    void read();
    window.addEventListener("install-link", read);
    return () => window.removeEventListener("install-link", read);
  }, []);
  if (!pending && !review) return null;
  return (
    <>
      {pending && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-rule px-5 py-3 text-[13px]">
          {pending === "invalid" ? <p role="alert" className="flex-1">{t("Invalid skill link. Ask for a new link from Discover.")}</p> : (
            <>
              <p className="min-w-48 flex-1 [overflow-wrap:anywhere]">
                {t("Shared skill · {source} · {commit}", { source: `${pending.repo}/${pending.path}`, commit: pending.commit.slice(0, 7) })}
              </p>
              <Button main size="sm" disabled={!data || !!review} onClick={() => { setReview(pending); setPending(null); }}>
                {t("Review from GitHub…")}
              </Button>
            </>
          )}
          <Button size="sm" onClick={() => setPending(null)}>{t("Dismiss")}</Button>
        </div>
      )}
      {review && data && <InstallDialog data={data} source={{ ...review, name: review.path.split("/").at(-1) || review.repo }}
        find={async () => review.path} close={() => setReview(null)} />}
    </>
  );
}
