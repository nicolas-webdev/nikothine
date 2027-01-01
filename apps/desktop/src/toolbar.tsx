import { composing } from "./keyboard";
import { t } from "./i18n";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { useMachine } from "./api";
import type { Data } from "./app";
import { plural } from "./words";
import { address } from "./machines";
import { actionable } from "./nav";
import { IssueMark, Logos } from "./parts";
import { useRoute } from "./route";
import { type Command, type Hit, quick, search } from "./search";
import { AgentTile, BrandTile, SkillTile } from "./tile";
import { Icon, Kbd, Tool } from "./ui";

export function Toolbar(props: {
  data: Data | null;
  busy: boolean;
  title: string;
  /** The title of the screen has scrolled under this bar. */
  under: boolean;
  docked: boolean;
  inspect(): void;
  search: RefObject<HTMLInputElement | null>;
  shortcuts(): void;
  machine: React.ReactNode;
  load(): void;
  /** Shows the sidebar again. Set only while it is hidden. */
  show: (() => void) | null;
}) {
  useRoute();
  const { destination } = useMachine();
  // Older versions of macOS cannot say whether there is a step to go to.
  const steps = "navigation" in window ? window.navigation : null;
  return (
    <header
      data-tauri-drag-region
      className={`@container relative z-20 flex h-12 shrink-0 items-center gap-0.5 rounded-t-[14px] pr-3 transition-shadow duration-150 ${props.under ? "shadow-[0_1px_0_var(--rule)]" : ""} ${props.show ? "pl-[84px]" : "pl-3"}`}
    >
      {props.show && <Tool icon="sidebar" label={t("Show the sidebar (⌘B)")} onClick={props.show} />}
      <Tool icon="back" label={t("Back")} disabled={steps?.canGoBack === false} onClick={() => history.back()} />
      <Tool icon="next" label={t("Forward")} disabled={steps?.canGoForward === false} onClick={() => history.forward()} />
      <div data-tauri-drag-region aria-hidden={!props.under}
        className={`pointer-events-none ml-2 hidden min-w-0 items-baseline gap-2 transition-[opacity,translate] duration-150 @min-[490px]:flex ${props.under ? "" : "translate-y-1 opacity-0"}`}>
        <span className="shrink-0 text-[14px] font-semibold tracking-[-0.01em]">{props.title}</span>
        {!props.show && destination && <span className="hidden truncate text-[13px] text-soft @min-[660px]:block">{address(destination)}</span>}
      </div>
      {props.machine}
      <Search data={props.data} input={props.search} run={(command) => (command === "read" ? props.load() : props.shortcuts())} />
      <Tool
        icon="reload"
        label={props.busy ? t("Reading…") : t("Read again (⌘R)")}
        disabled={props.busy}
        onClick={props.load}
        iconClassName={props.busy ? "spin-slow" : ""}
      />
      <Tool icon="keyboard" label={t("Keyboard shortcuts (?)")} onClick={props.shortcuts} className="hidden @min-[470px]:grid" />
      <Tool icon="inspector" label={props.docked ? t("Hide machine inspector") : t("Show machine inspector")}
        pressed={props.docked} onClick={props.inspect} className="aria-pressed:bg-added aria-pressed:text-accent" />
    </header>
  );
}

const GROUP: Record<Hit["kind"], string> = {
  agent: t("Agents"),
  problem: t("Problems"),
  skill: t("Skills"),
  server: t("MCP servers"),
  action: t("Actions"),
  screen: t("Go to"),
  discover: t("Find something new"),
};

const keyOf = (hit: Hit) => `${hit.kind}:${hit.href}:${hit.text}`;

function Search({ data, input, run }: { data: Data | null; input: RefObject<HTMLInputElement | null>; run(command: Command): void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const hits = useMemo(() => (data ? search(text, data.scan, data.issues) : []), [data?.scan, data?.issues, text]);
  const problems = actionable(data?.issues ?? []).length;
  const first = useMemo(() => quick(problems), [problems]);
  const typed = text.trim() !== "";
  const shown = open ? (typed ? hits : first) : [];
  const index = Math.min(at, Math.max(0, shown.length - 1));

  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (composing(event)) return;
      if (event.metaKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        input.current?.select();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, [input]);

  const go = (hit: Hit) => {
    setText("");
    setAt(0);
    input.current?.blur();
    if (hit.kind === "action" && hit.run) run(hit.run);
    else location.hash = hit.href;
  };
  const pressed = (event: React.KeyboardEvent) => {
    // An input method uses these keys too.
    if (composing(event.nativeEvent)) return;
    if (event.key === "Escape") {
      if (!text && !open) input.current?.blur();
      setText("");
      setOpen(false);
    } else if (event.key === "Enter" && shown[index]) {
      event.preventDefault();
      go(shown[index]);
    } else if (shown.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setAt((index + (event.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if (!open && event.key !== "Tab") {
      setOpen(true);
    }
  };
  return (
    <div className="relative mr-1.5 ml-auto max-w-[310px] min-w-[138px] flex-1">
      <label className="flex h-8 items-center gap-2 rounded-[9px] bg-field px-2.5 text-[12px] text-soft transition-colors duration-100 focus-within:bg-raised focus-within:outline-2 focus-within:outline-accent focus-within:outline-offset-1">
        <Icon name="search" className="size-3.5" />
        <input
          ref={input}
          role="combobox"
          aria-label={t("Search skills, servers, problems and agents, or type what you want to do")}
          aria-autocomplete="list"
          aria-expanded={shown.length > 0}
          aria-controls="hits"
          aria-activedescendant={shown.length > 0 && shown[index] ? `hit-${index}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={data ? t("Search or do something…") : t("Reading your agents…")}
          value={text}
          disabled={!data}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={pressed}
          className="min-w-0 flex-1 truncate bg-transparent text-[13px] text-ink outline-hidden placeholder:text-soft"
        />
        {text ? (
          <button
            type="button"
            aria-label={t("Clear the search")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { setText(""); setAt(0); input.current?.focus(); }}
            className="-mr-1 grid size-5 shrink-0 place-items-center rounded-[5px] text-soft hover:bg-hover hover:text-ink"
          >
            <Icon name="close" className="size-3" />
          </button>
        ) : (
          <span className="hidden @min-[620px]:inline-flex"><Kbd>⌘K</Kbd></span>
        )}
      </label>
      <span role="status" className="sr-only">
        {open && typed ? (hits.length ? plural(hits.length, "result") : t("No matches")) : ""}
      </span>
      {shown.length > 0 && (
        <div
          // Keeps the focus in the field, so that a click arrives before the list closes.
          onMouseDown={(e) => e.preventDefault()}
          className="pop-enter absolute top-9 right-0 z-30 flex max-h-[min(460px,calc(100vh-90px))] w-full min-w-[380px] flex-col panel shadow-[var(--popover-shadow)]"
        >
          <ul id="hits" role="listbox" aria-label={typed ? t("Results") : t("Actions and screens")} className="min-h-0 space-y-px overflow-y-auto p-1.5">
            {shown.map((hit, i) => (
              <HitRow
                key={keyOf(hit)}
                hit={hit}
                index={i}
                selected={i === index}
                header={i === 0 || shown[i - 1]!.kind !== hit.kind ? GROUP[hit.kind] : null}
                onHover={() => i !== index && setAt(i)}
                onPick={() => go(hit)}
              />
            ))}
          </ul>
          <div className="flex shrink-0 items-center gap-3 border-t border-rule px-3.5 py-2 text-[11px] text-soft">
            <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> {t("move")}</span>
            <span className="flex items-center gap-1"><Kbd>↵</Kbd> {t("open")}</span>
            <span className="ml-auto flex items-center gap-1"><Kbd>esc</Kbd> {t("close")}</span>
          </div>
        </div>
      )}
      {open && typed && shown.length === 0 && (
        <div className="pop-enter absolute top-9 right-0 z-30 w-full min-w-[290px] panel p-3 shadow-[var(--popover-shadow)]">
          <p className="text-[13px]">{t("No matches for “{query}”.", { query: text.trim() })}</p>
          <p className="mt-0.5 text-[12px] text-soft">{t("Type one more letter to search Discover as well.")}</p>
        </div>
      )}
    </div>
  );
}

function HitRow({ hit, index, selected, header, onHover, onPick }: {
  hit: Hit;
  index: number;
  selected: boolean;
  header: string | null;
  onHover(): void;
  onPick(): void;
}) {
  return (
    <>
      {header && (
        <li role="presentation" className="px-2 pt-2 pb-1 text-[11px] font-semibold text-soft first:pt-1">
          {header}
        </li>
      )}
      <li
        id={`hit-${index}`}
        role="option"
        aria-selected={selected}
        ref={(row) => {
          if (selected) row?.scrollIntoView({ block: "nearest" });
        }}
        onMouseMove={onHover}
        onClick={onPick}
        className={`flex min-h-9 items-center gap-2.5 rounded-[8px] px-2 py-1.5 ${selected ? "bg-chosen" : ""}`}
      >
        <span className={`grid size-7 shrink-0 place-items-center ${hit.kind === "discover" ? "text-accent" : "text-soft"}`}>
          {hit.kind === "agent" && <AgentTile id={hit.agent} size="sm" />}
          {hit.kind === "problem" && <IssueMark issue={hit.issue} />}
          {hit.kind === "skill" && <SkillTile name={hit.text} size="sm" />}
          {hit.kind === "server" && <BrandTile name={hit.text} size="sm" />}
          {(hit.kind === "screen" || hit.kind === "action" || hit.kind === "discover") && <Icon name={hit.icon} className="size-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] text-ink">{hit.text}</span>
          {hit.sub && <span className="block truncate text-[11px] text-soft">{hit.sub}</span>}
        </span>
        {hit.kind === "server" && <Logos agents={hit.agents} />}
        {hit.keys ? <Kbd>{hit.keys}</Kbd> : selected && <span className="text-[11px] text-soft">↵</span>}
      </li>
    </>
  );
}
