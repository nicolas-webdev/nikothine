import { About } from "../about";
import { Updates } from "./releases";
import { type ReactNode, useEffect, useState } from "react";
import { desktop, useMachine } from "../api";
import type { Data } from "../app";
import { AppUpdatesCard, UpdatePreview, UpdateStatus, useAppUpdates } from "../app-updates";
import { managed } from "../machines";
import { link, useRoute } from "../route";
import { LatestUpdate } from "../self-update";
import { IconTile } from "../tile";
import { Icon, Segmented, Title, reveal } from "../ui";
import { plural } from "../words";
import { type ThemeChoice, chooseTheme, savedTheme } from "../theme";
import { SharedSources, showSharedSources } from "./shared-sources";

const SECTIONS = {
  updates: "App updates",
  appearance: "Appearance",
  tools: "Command-line tools",
  sync: "Sync with GitHub",
  sources: "Shared rules and skills",
  about: "About",
} as const;
type SectionId = keyof typeof SECTIONS;

export function SettingsScreen(props: Data) {
  const { destination } = useMachine();
  const { cloud } = props;
  const { connection } = cloud;
  const route = useRoute();
  const wanted = route.path[1];
  const shared = !destination && !!connection?.gh;
  useEffect(() => {
    // Shared rules open themselves, because they are folded.
    if (!wanted || wanted === "sources") return;
    // After the window has put a new screen back at the top.
    const timer = window.setTimeout(() => reveal(`settings-${wanted}`), 80);
    return () => window.clearTimeout(timer);
  }, [wanted]);
  const sections = (Object.keys(SECTIONS) as SectionId[]).filter((id) => id !== "sources" || shared);
  return (
    <div className="mx-auto w-full max-w-[920px]">
      <Title about="Updates, appearance, the tools on this Mac and information about nikothine.">
        Settings
      </Title>
      <nav aria-label="Settings sections" className="-mt-2 mb-2 flex flex-wrap gap-1.5">
        {sections.map((id) => (
          <a
            key={id}
            href={link(["settings", id])}
            aria-current={wanted === id ? "location" : undefined}
            // The same address again changes no route.
            onClick={() => { if (wanted === id) id === "sources" ? showSharedSources() : reveal(`settings-${id}`); }}
            className="rounded-full bg-field px-3 py-1.5 text-[12px] leading-4 font-medium text-soft transition-colors hover:bg-chosen hover:text-ink aria-[current]:bg-added aria-[current]:text-accent"
          >
            {SECTIONS[id]}
          </a>
        ))}
      </nav>
      <Section id="updates" about="nikothine on this Mac and on the machines it manages over SSH.">
        <SettingsUpdates />
      </Section>
      <Section id="appearance" about="Only the look of this window. Your agents are not affected.">
        <Appearance />
      </Section>
      <Section id="tools" about="The coding agents you have, their versions, and the command that updates each one.">
        <Updates agents={props.scan.agents} />
      </Section>
      <Section id="sync" about="Keeps profiles, ignored problems and, if you want, skills and instructions the same on all your Macs.">
        <a href={link(["sync", "github"])} className="card flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-hover">
          <IconTile icon="sync" tone={connection?.repo ? "green" : "quiet"} />
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{destination ? "Only from the app on that machine" : connection?.repo ? "Sync is on" : "Sync is off"}</span>
            <span className="block text-[12px] leading-4 text-soft">See what goes up to GitHub and what comes down, choose what goes along, and go back to an older version.</span>
          </span>
          <span className="flex items-center gap-1 text-[12px] font-medium text-accent">Open Sync<Icon name="next" className="size-3" /></span>
        </a>
      </Section>
      {shared && (
        <section id="settings-sources" className="scroll-mt-4">
          <SharedSources />
        </section>
      )}
      <Section id="about" about="The version you have and where to find help.">
        <About />
      </Section>
    </div>
  );
}

function Section({ id, about, children }: { id: SectionId; about: string; children: ReactNode }) {
  return (
    <section id={`settings-${id}`} aria-labelledby={`settings-${id}-title`} className="scroll-mt-4">
      <div className="mt-8 mb-3">
        <h2 id={`settings-${id}-title`} className="text-[17px] leading-6 font-semibold tracking-[-0.01em]">{SECTIONS[id]}</h2>
        <p className="mt-0.5 max-w-[72ch] text-[13px] leading-[18px] text-soft">{about}</p>
      </div>
      {children}
    </section>
  );
}

function SettingsUpdates() {
  const { destination } = useMachine();
  const [targets] = useState(managed);
  const updates = useAppUpdates(targets);
  if (!desktop) {
    return (
      <div className="card">
        <div className="flex items-start gap-3 px-4 py-3.5">
          <Icon name="info" className="mt-0.5 size-4 shrink-0 text-soft" />
          <p className="min-w-0 text-soft">
            Updates are checked and installed by the Mac app. Open nikothine on your Mac to update it.
          </p>
        </div>
      </div>
    );
  }
  return (
    <>
      <LatestUpdate />
      <AppUpdatesCard
        secondary={!destination}
        local={updates.local}
        localError={updates.localError}
        reports={updates.reports}
        listCount={targets.length}
        locked={!!updates.busy || !!updates.plan}
        checking={!!updates.checking}
        updateLabel="Update all instances"
        alwaysUpdate
        onUpdate={updates.setPlan}
        onCheck={() => void updates.refresh()}
      />
      <div className="mt-3 empty:hidden">
        <UpdateStatus busy={updates.busy} checking={updates.checking} error={updates.error} result={updates.result} />
      </div>
      {updates.plan && (
        <UpdatePreview local={updates.local} plan={updates.plan} onCancel={() => updates.setPlan(null)} onConfirm={() => void updates.confirmPlan()} />
      )}
      <p className="mt-2 text-[13px] leading-[18px] text-soft">
        Review changes before confirming. Updates run on{" "}
        {targets.length ? <a className="text-accent hover:underline" href={link(["machines"])}>{plural(targets.length, "managed machine")}</a> : "managed machines"}{" "}
        first, then this Mac’s app, CLI and Linux helpers. Previous builds are kept as backups.
      </p>
    </>
  );
}

const THEMES: Record<ThemeChoice, string> = { system: "Follow macOS", light: "Light", dark: "Dark" };
const THEME_ABOUT: Record<ThemeChoice, string> = {
  system: "Light or dark, as your Mac is set in System Settings, and it changes when your Mac does.",
  light: "Always light, whatever your Mac uses.",
  dark: "Always dark, whatever your Mac uses.",
};

function Appearance() {
  const [theme, setTheme] = useState<ThemeChoice>(savedTheme);
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium">Theme</p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{THEME_ABOUT[theme]}</p>
        </div>
        <Segmented
          label="Theme"
          value={theme}
          options={THEMES}
          onChange={(next) => {
            setTheme(next);
            chooseTheme(next);
          }}
        />
      </div>
    </div>
  );
}
