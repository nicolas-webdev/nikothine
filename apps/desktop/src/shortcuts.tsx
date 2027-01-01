import { composing } from "./keyboard";
import { rich, t } from "./i18n";
import { useEffect, useId, useRef } from "react";
import { SECTIONS, entry, keysOf } from "./nav";
import { Button, Kbd } from "./ui";

type Pressed = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">;

/** Where ⌘1 to ⌘5, ⌘[ and ⌘] take you, or `null` for any other key. */
export function screenKey(event: Pressed, problems = 0): string | null {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  if (event.key === "[" || event.code === "BracketLeft") return "back";
  if (event.key === "]" || event.code === "BracketRight") return "forward";
  // The code also works on keyboards where the digits need Shift.
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1] ?? (/^[1-9]$/.test(event.key) ? event.key : null);
  const section = digit ? SECTIONS[Number(digit) - 1] : undefined;
  return section ? entry(section, problems) : null;
}

/** Listens on the window. A key does nothing while a dialog is open, so that it never leaves a change half made. */
export function onScreenKey(event: KeyboardEvent, problems = 0) {
  if (composing(event)) return;
  const where = screenKey(event, problems);
  if (!where || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  event.preventDefault();
  if (where === "back") history.back();
  else if (where === "forward") history.forward();
  else if (location.hash !== where) location.hash = where;
}

/** ⌘1 to ⌘5 open the sections of the sidebar, ⌘[ and ⌘] go back and forward. */
export function useScreenKeys(problems = 0) {
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => onScreenKey(event, problems);
    window.addEventListener("keydown", pressed);
    return () => window.removeEventListener("keydown", pressed);
  }, [problems]);
}

const GROUPS: { title: string; keys: [keys: string, what: string][] }[] = [
  {
    title: t("Find and do"),
    keys: [
      ["⌘K", t("Search, or type what you want to do")],
      ["⌘R", t("Read every agent folder again")],
      ["⌘B", t("Show or hide the sidebar")],
      ["⌘,", t("Open Settings")],
      ["?", t("Show this list")],
      ["esc", t("Close a dialog or clear the search")],
    ],
  },
  {
    title: t("Go to"),
    keys: [
      ...SECTIONS.map((section): [string, string] => [keysOf(section), section.title]),
      ["⌘[", t("Back")],
      ["⌘]", t("Forward")],
    ],
  },
];

/** Every key the window answers to, in one quiet sheet. */
export function ShortcutsDialog({ onClose }: { onClose(): void }) {
  const frame = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => frame.current?.showModal(), []);
  return (
    <dialog
      ref={frame}
      onClose={onClose}
      aria-labelledby={title}
      className="m-auto max-h-[calc(100%-48px)] w-[min(560px,calc(100%-48px))] flex-col overflow-hidden panel p-0 text-ink shadow-[var(--dialog-shadow)] backdrop:bg-(--scrim) open:flex"
    >
      <div className="@container min-h-0 overflow-y-auto px-5 pt-5 pb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id={title} className="text-[17px] leading-6 font-semibold">{t("Keyboard shortcuts")}</h2>
            <p className="mt-0.5 text-soft">{t("Everything here works from any screen. In a text field, only the keys with ⌘ work.")}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => frame.current?.close()}>{t("Close")}</Button>
        </div>
        <div className="mt-4 grid gap-x-6 gap-y-5 @min-[440px]:grid-cols-2">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2 text-[12px] font-semibold text-soft">{group.title}</h3>
              <dl className="grid grid-cols-[44px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
                {group.keys.map(([keys, what]) => (
                  <div key={keys} className="contents">
                    <dt><Kbd>{keys}</Kbd></dt>
                    <dd className="text-[13px] leading-[18px]">{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
      <footer className="flex shrink-0 items-center justify-between border-t border-rule px-5 py-3 text-[12px] text-soft">
        <span>{rich("Use {key} to close", { key: <Kbd>esc</Kbd> })}</span>
        <span>nikothine</span>
      </footer>
    </dialog>
  );
}
