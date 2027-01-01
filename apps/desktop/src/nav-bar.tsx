import { t } from "./i18n";
import type { Data } from "./app";
import { MachineButton, MachineGauges, type Readings } from "./machine";
import { SECTIONS, type SectionId, actionable, entry, hrefOf, keysOf, locate } from "./nav";
import { link } from "./route";
import { UpdateNotice } from "./self-update";
import { Badge, Icon, Tool } from "./ui";
import { number, plural, time } from "./words";

// WebKit can suspend transitions for a covered window. Selection must match the current page immediately.
const ROW =
  "flex min-h-8 items-center gap-2.5 rounded-[8px] px-2.5 text-[13px] font-medium text-ink/80 hover:bg-hover hover:text-ink aria-[current=page]:lifted aria-[current=page]:text-ink [&>svg]:text-soft aria-[current=page]:[&>svg:first-child]:text-accent";

type Count = { count: number; about: string; tone: "limited" | "blocked" };

function problemCount(data: Data | null): Count | null {
  const open = actionable(data?.issues ?? []);
  const count = open.length;
  if (!count) return null;
  return { count, about: plural(count, "open problem"), tone: open.some((i) => i.effect === "blocks") ? "blocked" : "limited" };
}

function syncCount(data: Data | null): Count | null {
  const count = data?.cloud.waiting ?? 0;
  return count ? { count, about: t("{items} waiting in GitHub sync", { items: plural(count, "item") }), tone: "limited" } : null;
}

function Counted({ of, className = "" }: { of: Count | null | undefined; className?: string }) {
  if (!of) return null;
  return (
    <span title={of.about} className={`flex shrink-0 ${className}`}>
      <Badge tone={of.tone} className="tabular-nums">
        <span aria-hidden>{number(of.count)}</span>
        <span className="sr-only">, {of.about}</span>
      </Badge>
    </span>
  );
}

export function Sidebar(props: {
  data: Data | null;
  busy: boolean;
  at: Date | null;
  path: string[];
  readings: Readings;
  docked: boolean;
  search(): void;
  choose(): void;
  hide(): void;
}) {
  const { data, path } = props;
  const current = locate(path)?.section.id;
  const counts: Partial<Record<SectionId, Count | null>> = { sync: syncCount(data), activity: problemCount(data) };
  return (
    <nav data-sidebar aria-label={t("Sidebar")} className={`flex shrink-0 flex-col pr-2 pl-2 select-none ${
      props.docked ? "w-[clamp(214px,21vw,272px)]" : "w-[clamp(208px,21vw,248px)]"
    }`}>
      <div data-tauri-drag-region className="mt-2 flex h-11 shrink-0 items-center gap-1 pl-20">
        <Tool icon="sidebar" label={t("Hide the sidebar (⌘B)")} onClick={props.hide} />
        <Tool icon="search" label={t("Search (⌘K)")} className="ml-auto" disabled={!data} onClick={props.search} />
      </div>
      <MachineButton placement="sidebar" open={props.choose} disabled={!!data?.changes.busy}
        host={props.readings.resources?.hostname ?? null} />
      {/* Room for the shadow of the chosen item. */}
      <div className="-mx-1.5 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-1.5 py-2">
        {SECTIONS.map((section) => (
          <a
            key={section.id}
            href={entry(section, counts.activity?.count ?? 0)}
            title={`${section.title} (${keysOf(section)})`}
            aria-current={current === section.id ? "page" : undefined}
            className={ROW}
          >
            <Icon name={section.icon} className="size-[17px]" />
            {section.title}
            <Counted of={counts[section.id]} className="ml-auto" />
          </a>
        ))}
      </div>
      {!props.docked && <MachineGauges readings={props.readings} />}
      <div className="shrink-0 py-1 empty:hidden"><UpdateNotice /></div>
      <footer className="flex shrink-0 items-center gap-1 pb-1.5">
        <a
          title={t("Settings (⌘,)")}
          href={link(["settings"])}
          aria-current={path[0] === "settings" ? "page" : undefined}
          className={`${ROW} min-w-0 flex-1`}
        >
          <Icon name="settings" className="size-[17px]" />
          {t("Settings")}
        </a>
        <span className="flex shrink-0 items-center gap-1.5 pr-1 text-[11px] text-soft tabular-nums" role="status" title={props.at ? t("The time of the last read") : undefined}>
          <span aria-hidden className={`size-1.5 rounded-full ${props.busy ? "bg-limited motion-safe:animate-pulse" : "bg-loaded/70"}`} />
          <span className="sr-only">{props.busy ? t("Reading folders") : t("Read at ")}</span>
          {props.busy ? t("Reading…") : props.at ? time(props.at) : ""}
        </span>
      </footer>
    </nav>
  );
}

/** The tabs of the open section. They stand outside the scrolling page. */
export function SectionTabs({ data, path }: { data: Data | null; path: string[] }) {
  const at = locate(path);
  if (!at || at.section.tabs.length < 2) return null;
  const counts: Record<string, Count | null> = { repair: problemCount(data), "sync/github": syncCount(data) };
  return (
    <nav aria-label={t("{section} tabs", { section: at.section.title })} data-section-tabs className="@container shrink-0 border-b border-rule">
      {/* Scrolls only when a docked inspector leaves less room than the smallest window. */}
      <div className="overflow-x-auto px-6 [scrollbar-width:none] @min-[640px]:px-8 [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto max-w-[920px]">
        <div className="-mx-1.5 flex h-10 w-max items-stretch @min-[640px]:-mx-2.5 @min-[640px]:gap-1">
          {at.section.tabs.map((tab) => (
            <a
              key={tab.route}
              href={hrefOf(tab.route)}
              aria-current={tab === at.tab ? "page" : undefined}
              className="relative flex shrink-0 items-center gap-1.5 rounded-t-[6px] px-1.5 text-[13px] font-medium whitespace-nowrap text-soft hover:text-ink focus-visible:-outline-offset-2 aria-[current=page]:text-ink aria-[current=page]:after:absolute aria-[current=page]:after:inset-x-1.5 aria-[current=page]:after:bottom-0 aria-[current=page]:after:h-0.5 aria-[current=page]:after:rounded-full aria-[current=page]:after:bg-accent @min-[640px]:px-2.5 @min-[640px]:aria-[current=page]:after:inset-x-2.5"
            >
              {tab.label}
              <Counted of={counts[tab.route]} />
            </a>
          ))}
        </div>
      </div>
      </div>
    </nav>
  );
}
