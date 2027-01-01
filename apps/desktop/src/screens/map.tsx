import { Fragment, memo, useCallback, useMemo, useState } from "react";
import type { Data } from "../app";
import { t } from "../i18n";
import { type MapCellKind, type MapGroup, mapCellKind, mapGroups } from "../map-layout";
import { Logo } from "../parts";
import { link } from "../route";
import { cellKey, loadedIn } from "../summary";
import type { Cell, Skill, SkillCopy } from "../types";
import { Mark, type MarkState } from "../ui";
import { STATE, number, plural } from "../words";

const ROWS = 5;

type Hover = { row: number; col: number; skill: string };

function colSlots(group: MapGroup): number {
  return Math.max(1, Math.min(group.skills.length, Math.ceil(group.skills.length / ROWS)));
}

function colTrack(group: MapGroup): string {
  const slots = colSlots(group);
  if (group.band === "shared") return `minmax(104px,${Math.max(2, slots)}fr)`;
  return `minmax(74px,${Math.min(3, Math.max(1.7, slots))}fr)`;
}

/** Every skill in every agent at once. The table has the same facts for the keyboard and for screen readers. */
export const SkillMap = memo(function SkillMap(props: {
  scan: Data["scan"];
  copies: Map<string, SkillCopy>;
  sources: Map<string, string[]>;
  /** `null` when nothing is chosen. */
  lit: Set<string> | null;
  point(skill: Skill, cell: Cell): void;
  leave(): void;
}) {
  const { scan, copies, sources, lit } = props;
  const all = useMemo(() => mapGroups(scan, sources), [scan, sources]);
  const [hover, setHover] = useState<Hover | null>(null);
  const loaded = useMemo(() => scan.agents.map((a) => loadedIn(scan, a.id).length), [scan]);
  const { point } = props;
  const enter = useCallback((at: Hover, skill: Skill, cell: Cell) => {
    setHover(at);
    point(skill, cell);
  }, [point]);
  const sharedCols = all.filter((g) => g.band === "shared");
  const agentCols = all.filter((g) => g.band === "agent");
  const sharedSkillCount = sharedCols.reduce((sum, g) => sum + g.skills.length, 0);
  const agentSkillCount = agentCols.reduce((sum, g) => sum + g.skills.length, 0);
  const hasBothBands = sharedCols.length > 0 && agentCols.length > 0;
  const firstAgentCol = hasBothBands ? sharedCols.length : -1;

  const columns = `116px ${all.map(colTrack).join(" ")}`;
  const colBorder = (col: number) => (col === firstAgentCol ? "border-l-2 border-edge" : "border-l border-rule");
  const rowline = (row: number) => (row > 0 ? "border-t border-rule" : "");

  return (
    <div
      className="shrink-0 overflow-hidden panel"
      role="img"
      aria-label={t("Map of all skills grouped into shared skills and agent-specific built-ins and plugins. The table view has the same facts.")}
      onMouseLeave={() => {
        setHover(null);
        props.leave();
      }}
    >
      <div className="grid overflow-x-auto" style={{ gridTemplateColumns: columns }} aria-hidden onMouseLeave={() => setHover(null)}>
        {hasBothBands && (
          <>
            <span className="border-b border-rule bg-field/70 px-2.5 py-1 text-[11px] leading-4 text-soft" />
            <span
              className="truncate border-b border-l border-rule bg-field/70 px-2.5 py-1 text-[11px] leading-4 font-medium text-soft"
              style={{ gridColumn: `span ${sharedCols.length}` }}
            >
              {t("Shared")} <span className="font-normal tabular-nums">· {plural(sharedSkillCount, "skill")}</span>
            </span>
            <span
              className="truncate border-b border-l-2 border-edge bg-field/70 px-2.5 py-1 text-[11px] leading-4 font-medium text-soft"
              style={{ gridColumn: `span ${agentCols.length}` }}
            >
              {t("Built-in & plugins")} <span className="font-normal tabular-nums">· {plural(agentSkillCount, "skill")}</span>
            </span>
          </>
        )}
        <span className="flex items-end border-b border-edge bg-field px-2.5 py-1.5 text-[12px] leading-4 text-soft">{t("Source")}</span>
        {all.map((group, col) => (
          <span
            key={`head-${group.band}-${group.name}`}
            title={group.full}
            className={`min-w-0 border-b border-edge px-1.5 py-1.5 text-center leading-4 transition-colors duration-100 ${
              col === firstAgentCol ? "border-l-2 border-l-edge" : "border-l border-l-edge"
            } ${hover?.col === col ? "bg-edge/60" : "bg-field"}`}
          >
            <b className="block truncate text-[12px] font-semibold">{group.name}</b>
            <span className="block truncate text-[11px] text-soft tabular-nums">{group.subtitle}</span>
          </span>
        ))}
        {scan.agents.map((agent, row) => (
          <Fragment key={agent.id}>
            <span
              className={`flex min-w-0 items-center gap-1.5 py-1.5 pr-1.5 pl-2.5 transition-colors duration-100 ${rowline(row)} ${
                hover?.row === row ? "bg-chosen" : ""
              }`}
            >
              <Logo id={agent.id} className="size-3.5 text-[13px]" />
              <span className="min-w-0">
                <b className="block truncate text-[12px] leading-4 font-semibold">{agent.name}</b>
                <span className="block truncate text-[12px] leading-4 text-soft tabular-nums">
                  {t("{count} loaded", { count: number(loaded[row] ?? 0) })}
                </span>
              </span>
            </span>
            {all.map((group, col) => (
              <Block
                key={`${group.band}-${group.name}`}
                {...{ group, row, col, copies, lit, enter }}
                look={`${colBorder(col)} ${rowline(row)}`}
                active={hover?.row === row}
                pointed={hover?.row === row && hover.col === col ? hover.skill : null}
              />
            ))}
          </Fragment>
        ))}
      </div>
    </div>
  );
});

/** One group in one agent. Pointing at a mark draws only its own row again, and not all of the map. */
const Block = memo(function Block(props: {
  group: MapGroup;
  row: number;
  col: number;
  copies: Map<string, SkillCopy>;
  lit: Set<string> | null;
  look: string;
  active: boolean;
  pointed: string | null;
  enter(at: Hover, skill: Skill, cell: Cell): void;
}) {
  const { group, row, col, copies, lit, active, pointed } = props;
  const marks = useMemo(
    () => group.skills.map((skill) => {
      const cell = skill.cells[row]!;
      return { skill, cell, key: cellKey(skill.name, cell.agent), kind: mapCellKind(skill, cell, group.band, copies) };
    }),
    [group, row, copies],
  );
  const muted = group.band === "agent" && marks.every(({ cell }) => cell.entries.length === 0);
  return (
    <span
      className={`${props.look} grid content-center p-1 transition-colors duration-100 ${active ? "bg-hover" : muted ? "bg-field/40" : ""}`}
      style={{ gridTemplateColumns: `repeat(${colSlots(group)},minmax(0,1fr))` }}
    >
      {marks.map(({ skill, cell, key, kind }) => (
        <a
          key={key}
          tabIndex={-1}
          href={link(["skills", skill.name])}
          onMouseEnter={() => props.enter({ row, col, skill: skill.name }, skill, cell)}
          className={`grid h-[12px] min-w-0 place-items-center rounded-[3px] transition-opacity duration-150 ${
            pointed === skill.name ? "bg-chosen shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--soft)_55%,transparent)]" : ""
          } ${!lit || lit.has(key) ? "" : "opacity-20"}`}
        >
          <Marker kind={kind} />
        </a>
      ))}
    </span>
  );
});

/** The map draws a loaded skill as a bar, so its key does too. */
export function MapLegend({ showSkipped = false }: { showSkipped?: boolean }) {
  const states: Array<{ kind: MapCellKind; label: string }> = [
    { kind: "green", label: STATE.green },
    { kind: "amber", label: STATE.amber },
    { kind: "red", label: STATE.red },
    { kind: "gray", label: STATE.gray },
    { kind: "absent", label: STATE.none },
    ...(showSkipped ? [{ kind: "skipped" as const, label: t("Skipped by design") }] : []),
  ];
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-4 text-soft">
      {states.map(({ kind, label }) => (
        <span key={kind} className="flex items-center gap-1.5">
          <span className="grid h-[9px] w-3.5 shrink-0 place-items-center">
            <Marker kind={kind} />
          </span>
          {label}
        </span>
      ))}
    </span>
  );
}

/** A loaded skill is a bar here, so that full groups read as a block. Agent-only blanks stay quiet. */
function Marker({ kind }: { kind: MapCellKind }) {
  if (kind === "green") return <span className="block h-[5px] w-full max-w-[14px] rounded-[2px] bg-loaded" />;
  if (kind === "absent") return <span className="block size-[3px] rounded-full bg-soft/45" />;
  if (kind === "skipped") return <span className="block h-[1.5px] w-[7px] rounded-full bg-soft/45" />;
  if (kind === "not_applicable") return null;
  const mark: MarkState = kind;
  return <Mark state={mark} className="size-[9px]" />;
}
