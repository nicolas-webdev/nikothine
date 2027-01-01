import { t } from "./i18n";
import type { ReactNode } from "react";
import { StateArt, type ArtName } from "./art";
import type { Cell, Colour } from "./types";
import { STATE } from "./words";

export type MarkState = Colour | "none";

export function markState(cell: Cell): MarkState {
  return cell.entries.length === 0 ? "none" : cell.colour;
}

const TINT: Record<MarkState, string> = {
  green: "text-loaded",
  amber: "text-limited",
  red: "text-blocked",
  gray: "text-soft",
  none: "text-soft opacity-55",
};

export function Mark({ state, className = "size-3" }: { state: MarkState; className?: string }) {
  return (
    <svg viewBox="0 0 12 12" className={`inline-block shrink-0 ${className} ${TINT[state]}`} aria-hidden>
      {state === "green" && <circle cx="6" cy="6" r="4.1" fill="currentColor" />}
      {state === "amber" && <path d="M6 1.2 11.3 10.7a.4.4 0 0 1-.35.6h-9.9a.4.4 0 0 1-.35-.6Z" fill="currentColor" />}
      {state === "red" && <rect x="1.6" y="1.6" width="8.8" height="8.8" rx="1.4" fill="currentColor" />}
      {state === "gray" && (
        <circle cx="6" cy="6" r="3.4" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
      {state === "none" && <circle cx="6" cy="6" r="1.1" fill="currentColor" />}
    </svg>
  );
}

export function Legend() {
  const states: MarkState[] = ["green", "amber", "red", "gray", "none"];
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-soft">
      {states.map((state) => (
        <span key={state} className="flex items-center gap-1.5">
          <Mark state={state} />
          {STATE[state]}
        </span>
      ))}
    </span>
  );
}

const ICONS = {
  laptop: "M5 16V6a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v10M5 16h14l2 3H3z",
  server: "M5 4h14a1 1 0 0 1 1 1v5H4V5a1 1 0 0 1 1-1zM4 14h16v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM7 7h2M7 17h2",
  down: "m6 9 6 6 6-6",
  close: "M6 6l12 12M18 6 6 18",
  copy: "M8 8h12v12H8zM4 15V4h11",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  home: "M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z",
  compass: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M15.5 8.5l-2 5-5 2 2-5z",
  share: "M12 15V4M8 7.5 12 4l4 3.5M6 12v7h12v-7",
  shield: "M12 3l7.5 3v5.5c0 4.5-3 8-7.5 9.5-4.5-1.5-7.5-5-7.5-9.5V6zM9 12l2.2 2.2L15 10.5",
  repair: "M20 7.5a5 5 0 0 1-6.6 4.7L7 18.6A2 2 0 0 1 4.2 15.8l6.4-6.4A5 5 0 0 1 16.5 4L14 6.5l.5 3 3 .5z",
  skills: "M4 6h16M4 12h16M4 18h16",
  profiles: "M4 8l8-4 8 4-8 4zM4 12l8 4 8-4M4 16l8 4 8-4",
  mcp: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4",
  instructions: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  settings: "M10 2h4l.6 2.6 2 .9L19 4.2 21.8 8l-1.9 2v4l1.9 2-2.8 3.8-2.4-1.3-2 .9L14 22h-4l-.6-2.6-2-.9L5 19.8 2.2 16l1.9-2v-4L2.2 8 5 4.2l2.4 1.3 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  agents: "M5 8h14v11H5zM12 8V4M9 13v1M15 13v1",
  check: "m5 12.5 4.5 4.5L19 7.5",
  next: "m9 5 7 7-7 7",
  back: "m15 5-7 7 7 7",
  search: "M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12M15 15l5 5",
  reload: "M19 12a7 7 0 1 1-2-5l2 2M19 4v5h-5",
  folder: "M4 7a1.5 1.5 0 0 1 1.5-1.5H9L11 8h7.5A1.5 1.5 0 0 1 20 9.5V17a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17z",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  inspector: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM14 4v16",
  plus: "M12 5v14M5 12h14",
  keyboard: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 9h.01M11 9h.01M15 9h.01M17 9h.01M7 12.5h.01M11 12.5h.01M15 12.5h.01M17 12.5h.01M8 16h8",
  info: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M12 11v5M12 8h.01",
  clock: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M12 7v5l3 2",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  edit: "M4 20h4l10-10-4-4L4 16v4zM13.5 6.5l4 4",
  terminal: "M5 7l5 5-5 5M12 17h7",
  sparkles: "M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7zM18.5 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z",
  globe: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  file: "M6 3h8l4 4v14H6zM14 3v4h4",
  play: "M8 5l11 7-11 7z",
  pause: "M8 5v14M16 5v14",
  filter: "M4 6h16l-6 7v5l-4 2v-7z",
  sync: "M7 20V5M3.5 8.5 7 5l3.5 3.5M17 4v15M13.5 15.5 17 19l3.5-3.5",
  open: "M14 5h5v5M19 5l-8 8M17 13.5V19H5V7h5.5",
  upload: "M12 15V4M8 8l4-4 4 4M5 19h14",
  sort: "M8 5v14M8 19l-3-3M8 19l3-3M16 19V5M16 5l-3 3M16 5l3 3",
  download: "M12 4v11M8 11l4 4 4-4M5 19h14",
  warning: "M12 4l9 16H3zM12 10v4M12 17h.01",
  checkCircle: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18M8.5 12l2.5 2.5 4.5-5",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 20a6.5 6.5 0 0 1 13 0M16 3.5a4 4 0 0 1 0 7.5M18 14.5a5.5 5.5 0 0 1 3.5 5.5",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className = "size-4" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={ICONS[name]} pathLength={1} />
    </svg>
  );
}

export function Tool(props: { icon: IconName; label: string; onClick(): void; disabled?: boolean; pressed?: boolean; className?: string; iconClassName?: string }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      aria-pressed={props.pressed}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      className={`grid size-7 shrink-0 place-items-center rounded-control text-soft transition-colors duration-100 enabled:hover:bg-hover enabled:hover:text-ink enabled:active:bg-chosen disabled:opacity-35 ${props.className ?? ""}`}
    >
      <Icon name={props.icon} className={`size-[17px] ${props.iconClassName ?? ""}`} />
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] border border-edge bg-ground px-1 font-sans text-[11px] leading-none font-medium text-soft">
      {children}
    </kbd>
  );
}

export function Title({ children, count, about, aside }: {
  children: ReactNode;
  /** How many there are, beside the name. */
  count?: string | undefined;
  about?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="mb-6 flex min-h-9 flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.024em]">
          {children}
          {/* The space keeps the name and the count apart when read aloud. */}
          {count && <>{" "}<span className="ml-1 font-medium text-soft/75 tabular-nums">{count}</span></>}
        </h1>
        {about && <p className="mt-1 max-w-[64ch] text-[14px] leading-5 text-pretty text-soft">{about}</p>}
      </div>
      {aside && <div className="flex max-w-full flex-wrap items-center gap-2">{aside}</div>}
    </header>
  );
}

export function Heading({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-9 mb-3 flex items-baseline justify-between gap-3">
      <h2 className="text-[17px] leading-6 font-semibold tracking-[-0.014em]">{children}</h2>
      {aside && <div className="text-[13px] font-normal text-soft">{aside}</div>}
    </div>
  );
}

/** A message from the scan. It marks names and paths with backticks. */
export function Message({ children }: { children: string }) {
  return (
    <span className="cursor-text select-text [overflow-wrap:anywhere]">
      {children.split("`").map((part, i) => (i % 2 ? <b key={i} className="font-semibold">{part}</b> : part))}
    </span>
  );
}

/** Paths can be selected, and break after a slash when they are too long. */
export function Path({ children }: { children: string }) {
  const parts = children.split(/(?<=\/)/);
  return (
    <span className="cursor-text select-text [overflow-wrap:anywhere]">
      {parts.flatMap((part, i) => [part, <wbr key={i} />])}
    </span>
  );
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "tinted" | "danger";

export function Button(props: {
  onClick(): void;
  children: ReactNode;
  disabled?: boolean;
  /** The one main action of the screen or dialog. */
  main?: boolean;
  joined?: boolean;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  icon?: IconName;
  title?: string;
  label?: string;
  className?: string;
}) {
  const variant = props.variant ?? (props.main ? "primary" : "secondary");
  const look = {
    primary: "border-transparent bg-action bg-linear-to-b from-white/14 to-transparent text-white shadow-[inset_0_1px_0_#ffffff2e,inset_0_0_0_1px_#00000014,0_1px_2px_#00000029] enabled:hover:bg-action-hover",
    secondary: "border-transparent bg-raised text-ink shadow-(--button-shadow) enabled:hover:bg-field",
    ghost: "border-transparent bg-transparent text-soft enabled:hover:bg-hover enabled:hover:text-ink",
    tinted: "border-transparent bg-added text-accent enabled:hover:brightness-95",
    danger: "border-transparent bg-raised text-blocked shadow-(--button-shadow) enabled:hover:bg-removed",
  }[variant];
  const size = { sm: "min-h-7 px-2.5 text-[12px]", md: "min-h-8 px-3 py-1", lg: "min-h-10 px-4 py-2 text-[14px]" }[props.size ?? "md"];
  return (
    <button
      type="button"
      title={props.title}
      aria-label={props.label}
      onClick={props.onClick}
      disabled={props.disabled}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 border font-medium whitespace-nowrap transition-[background-color,color,scale] duration-100 disabled:opacity-45 motion-safe:enabled:active:scale-[0.975] ${size} ${props.joined ? "rounded-l-control" : "rounded-control"} ${look} ${props.className ?? ""}`}
    >
      {props.icon && <Icon name={props.icon} className="size-3.5" />}
      {props.children}
    </button>
  );
}

/** Turns a skill on or off in one agent. */
export function Toggle(props: { on: boolean; label: string; disabled?: boolean; onChange(on: boolean): void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.on}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={() => props.onChange(!props.on)}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[2px] shadow-[inset_0_1px_2px_#0000001f] transition-colors duration-200 disabled:opacity-50 ${
        props.on ? "bg-action" : "bg-soft/45"
      }`}
    >
      <span
        aria-hidden
        className={`block size-[18px] rounded-full bg-white shadow-[0_1px_3px_#00000047,0_0_0_0.5px_#0000001a] motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.3,1.3,0.5,1)] ${
          props.on ? "translate-x-[16px]" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export function Badge(props: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "loaded" | "limited" | "blocked";
  className?: string;
}) {
  const look = {
    neutral: "bg-field text-soft",
    accent: "bg-added text-accent",
    loaded: "bg-added text-loaded",
    limited: "bg-limited/10 text-limited",
    blocked: "bg-blocked/10 text-blocked",
  }[props.tone ?? "neutral"];
  return (
    <span className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-[6px] px-1.5 text-[11px] leading-none font-medium whitespace-nowrap ${look} ${props.className ?? ""}`}>
      {props.children}
    </span>
  );
}

/** A small segmented switch, like the tabs of a window. */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: Record<T, string>;
  onChange(value: T): void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={props.label} className={`inline-flex h-8 shrink-0 items-center rounded-control bg-field p-[3px] ${props.className ?? ""}`}>
      {(Object.entries(props.options) as [T, string][]).map(([value, text]) => (
        <button
          key={value}
          type="button"
          aria-pressed={props.value === value}
          onClick={() => props.onChange(value)}
          className={`h-full rounded-[6px] px-2.5 text-[12px] font-medium whitespace-nowrap ${
            props.value === value ? "lifted text-ink" : "text-soft hover:text-ink"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** An inline message: all well, or something to look at. */
export function Notice(props: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  good?: boolean;
  className?: string;
}) {
  return (
    <div className={`max-w-xl panel p-5 ${props.className ?? ""}`}>
      <h2 className="mb-1 flex items-center gap-2 text-[17px] leading-6 font-semibold">
        {props.good && <Icon name="checkCircle" className="size-5 text-loaded" />}
        {props.title}
      </h2>
      <div className="text-soft">{props.children}</div>
      {props.action && <div className="mt-4 flex flex-wrap gap-2">{props.action}</div>}
    </div>
  );
}

/** A whole-screen empty or error state with the app's own drawing. */
export function EmptyState(props: {
  art?: ArtName;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`mx-auto flex max-w-[460px] flex-col items-center px-6 py-10 text-center ${props.className ?? ""}`}>
      <StateArt name={props.art ?? "clear"} className="h-[132px] w-[220px] shrink-0" />
      <h2 className="mt-5 text-[20px] leading-7 font-semibold tracking-[-0.018em] text-balance">{props.title}</h2>
      {props.children && <div className="mt-1.5 max-w-[44ch] text-[14px] leading-[21px] text-pretty text-soft">{props.children}</div>}
      {props.actions && <div className="mt-5 flex flex-wrap justify-center gap-2">{props.actions}</div>}
    </div>
  );
}

/** Brings a part of the screen into view, without the ride when motion is reduced. */
export function reveal(id: string) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
}

export function Skeleton({ lines = 8 }: { lines?: number }) {
  return (
    <div role="status" aria-label={t("Reading the folders of your agents")} className="mx-auto max-w-[920px]">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="flex h-[60px] items-center gap-3.5 border-b border-rule last:border-b-0">
          <div className="skeleton-line size-9 rounded-[10px]" />
          <div className="flex-1 space-y-2">
            <div className="skeleton-line h-3" style={{ width: `${18 + ((i * 37) % 24)}%` }} />
            <div className="skeleton-line h-2.5" style={{ width: `${34 + ((i * 23) % 30)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
