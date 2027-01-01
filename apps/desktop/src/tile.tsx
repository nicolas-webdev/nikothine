import type { CSSProperties, ReactNode } from "react";
import { brandOf } from "./brands";
import { type Glyph, glyphOf, hueOf, lettersOf } from "./identity";
import { Logo } from "./parts";
import type { AgentId } from "./types";
import { Icon, type IconName } from "./ui";

const PATHS: Record<Glyph, string> = {
  shield: "M12 3.2 19 6v5.4c0 4.4-2.9 7.7-7 9.4-4.1-1.7-7-5-7-9.4V6zM9 12l2.2 2.2 4-4.2",
  pen: "M4.5 19.5l1-4.5L16 4.5a2 2 0 0 1 3 0l.5.5a2 2 0 0 1 0 3L9 18.5zM14 6.5l3.5 3.5",
  page: "M7 3.5h7l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19V5a1.5 1.5 0 0 1 1-1.5M9.5 12h5M9.5 16h5",
  code: "M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5M13.5 5l-3 14",
  rocket: "M9 15c-.5-5 2-10 10-11 .2 7.5-4.5 10.8-10 11M9 15l-3.5-1 3-4h2.5M9 15l1 3.5 4-3v-2.5M5.5 18.5l2-2M15 8.5h.01",
  data: "M5 6.5C5 4.8 8 4 12 4s7 .8 7 2.5S16 9 12 9 5 8.2 5 6.5v11C5 19.2 8 20 12 20s7-.8 7-2.5v-11M5 12c0 1.7 3 2.5 7 2.5s7-.8 7-2.5",
  chart: "M4.5 4.5v15h15M8.5 15.5v-3M12.5 15.5v-7M16.5 15.5V11",
  flask: "M9.5 3.5h5M10.5 3.5V10l-5 8a1.7 1.7 0 0 0 1.5 2.5h10a1.7 1.7 0 0 0 1.5-2.5l-5-8V3.5M8 15h8",
  globe: "M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17",
  branch: "M7 8v8M7 8a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 7 8M7 20.4A2.2 2.2 0 1 0 7 16a2.2 2.2 0 0 0 0 4.4M17 10a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4M17 10c0 4-4 4-10 5",
  mail: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5M4 7l8 6 8-6",
  box: "M12 3.5l7.5 4v9L12 20.5l-7.5-4v-9zM4.5 7.5 12 11.5l7.5-4M12 11.5v9",
  slides: "M4 5h16M5.5 5v10.5h13V5M12 15.5v2.5M8.5 20.5 12 18l3.5 2.5M9 11.5l2-2 1.5 1.5L15 8.5",
  people: "M9 11a3.3 3.3 0 1 0 0-6.6A3.3 3.3 0 0 0 9 11M3 19.5a6 6 0 0 1 12 0M16 4.8a3.3 3.3 0 0 1 0 6M18 14.5a5.5 5.5 0 0 1 3 5",
  plan: "M6 5.5h12A1.5 1.5 0 0 1 19.5 7v11.5A1.5 1.5 0 0 1 18 20H6a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 6 5.5M8.5 3.5v4M15.5 3.5v4M9 14l2 2 4-4.5",
  card: "M5 5.5h14A1.5 1.5 0 0 1 20.5 7v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7A1.5 1.5 0 0 1 5 5.5M3.5 10h17M7 15h3",
  image: "M5.5 4.5h13A1.5 1.5 0 0 1 20 6v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18V6a1.5 1.5 0 0 1 1.5-1.5M4.5 17l5-5 4 4 2.5-2.5 3.5 3.5M15 9h.01",
};

export type TileSize = "xs" | "sm" | "md" | "lg" | "xl";

/** Corners grow with the tile, as those of app icons do. */
const SIZE: Record<TileSize, { box: string; icon: string; logo: string; text: string }> = {
  xs: { box: "size-5 rounded-[6px]", icon: "size-3", logo: "size-3 text-[11px]", text: "text-[9px]" },
  sm: { box: "size-7 rounded-[8px]", icon: "size-4", logo: "size-4 text-[14px]", text: "text-[11px]" },
  md: { box: "size-9 rounded-[10px]", icon: "size-5", logo: "size-5 text-[18px]", text: "text-[13px]" },
  lg: { box: "size-11 rounded-[12px]", icon: "size-6", logo: "size-[26px] text-[23px]", text: "text-[16px]" },
  xl: { box: "size-16 rounded-[17px]", icon: "size-8", logo: "size-9 text-[32px]", text: "text-[23px]" },
};

function Box({ size, className, hue, children }: { size: TileSize; className: string; hue?: number; children: ReactNode }) {
  return (
    <span aria-hidden style={hue === undefined ? undefined : ({ "--h": hue } as CSSProperties)}
      className={`grid shrink-0 place-items-center font-semibold tracking-[-0.02em] select-none ${SIZE[size].box} ${className}`}>
      {children}
    </span>
  );
}

function Drawing({ glyph, className }: { glyph: Glyph; className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[glyph]} />
    </svg>
  );
}

/** A skill is a light tile: a glyph when its name says what it is about, and otherwise its letters. */
export function SkillTile({ name, size = "md" }: { name: string; size?: TileSize }) {
  const glyph = glyphOf(name);
  return (
    <Box size={size} hue={hueOf(name)} className="tile-soft">
      {glyph ? <Drawing glyph={glyph} className={SIZE[size].icon} /> : <span className={SIZE[size].text}>{lettersOf(name)}</span>}
    </Box>
  );
}

/** Display the service mark on a fixed surface, even before the image decodes. */
export function BrandTile({ name, size = "md" }: { name: string; size?: TileSize }) {
  const mark = brandOf(name);
  if (!mark) return <NameTile name={name} size={size} />;
  return (
    <Box size={size} className="tile-white relative overflow-hidden">
      <img src={mark.src} alt="" draggable={false}
        className={`absolute inset-0 m-auto object-contain ${mark.full ? "size-full" : "size-[66%]"}`} />
    </Box>
  );
}

/** Profiles and services without artwork keep the same initials in every view. */
export function NameTile({ name, size = "md" }: { name: string; size?: TileSize }) {
  return (
    <Box size={size} hue={hueOf(name)} className="tile-solid">
      <span className={SIZE[size].text}>{lettersOf(name)}</span>
    </Box>
  );
}

const WHITE: AgentId[] = ["claude_code", "antigravity", "fx"];

/** An agent is its logo, drawn as an app icon that is the same in light and dark. */
export function AgentTile({ id, size = "md", className = "" }: { id: AgentId; size?: TileSize; className?: string }) {
  const white = WHITE.includes(id);
  return (
    <Box size={size} className={`${white ? "tile-white" : "tile-black"} ${className}`}>
      <Logo id={id} ground={white ? "white" : "black"} className={SIZE[size].logo} />
    </Box>
  );
}

export function IconTile({ icon, size = "md", tone = "green" }: { icon: IconName; size?: TileSize; tone?: "green" | "amber" | "red" | "quiet" | "solid" }) {
  const look = {
    green: "bg-added text-accent",
    amber: "bg-limited/12 text-limited",
    red: "bg-blocked/12 text-blocked",
    quiet: "bg-field text-soft",
    solid: "tile-black",
  }[tone];
  return <Box size={size} className={look}><Icon name={icon} className={SIZE[size].icon} /></Box>;
}
