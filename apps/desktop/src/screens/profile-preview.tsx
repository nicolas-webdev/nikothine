import { composing } from "../keyboard";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon, Tool } from "../ui";
import { list, number } from "../words";
import { backendText, t } from "../i18n";

export function ProfileFilter({ label, placeholder = label, value, onChange }: { label: string; placeholder?: string; value: string; onChange(text: string): void }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const focus = (e: KeyboardEvent) => {
      if (composing(e)) return;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (!(e.target instanceof Element) || e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.target.closest("dialog") !== field.current?.closest("dialog")) return;
      e.preventDefault();
      field.current?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  return (
    <div className="relative min-w-[180px] flex-1">
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-soft" />
      <input
        ref={field}
        type="search"
        aria-label={label}
        aria-keyshortcuts="/"
        placeholder={placeholder}
        title={t("Press / to filter")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e.nativeEvent)) return;
          if (e.key === "Escape" && value) {
            e.preventDefault();
            onChange("");
          }
        }}
        className="quiet-input w-full pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <Tool icon="close" label={t("Clear filter")} iconClassName="size-3.5" className="absolute top-1/2 right-0.5 -translate-y-1/2"
          onClick={() => { onChange(""); field.current?.focus(); }} />
      )}
    </div>
  );
}

export type Look<T> = { found: T } | { error: string } | null;

/** Asks again when `key` changes, and drops an answer that comes too late. */
export function useLook<T>(ask: () => Promise<T>, key: unknown): Look<T> {
  const [look, setLook] = useState<{ key: unknown; result: Look<T> } | null>(null);
  useEffect(() => {
    let current = true;
    setLook(null);
    ask().then(
      (found) => current && setLook({ key, result: { found } }),
      (error) => current && setLook({ key, result: { error: String(error) } }),
    );
    return () => {
      current = false;
    };
  }, [key]);
  return look && look.key === key ? look.result : null;
}

export function Failure({ look }: { look: Look<unknown> }) {
  if (look === null) return <p className="mt-3 text-soft">{t("Looking…")}</p>;
  return "error" in look ? (
    <p role="alert" className="mt-3 text-limited">
      {t("nikothine cannot do this: {error}.", { error: backendText(look.error) })}
    </p>
  ) : null;
}

export function Bullets({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-5 text-soft">{children}</ul>;
}

/** Long lists of names are cut, because a profile can hold hundreds. */
export function some(names: string[]): string {
  return names.length > 8 ? t("{names} and {count} more", { names: names.slice(0, 6).join(t(", ")), count: number(names.length - 6) }) : list(names);
}

export const LABEL = "mb-1.5 block text-[12px] leading-4 font-medium text-soft";
export const HELP = "mt-1.5 text-[12px] leading-4 text-soft";
export const AREA =
  "block w-full resize-none rounded-control border border-edge bg-ground px-2.5 py-2 leading-5 transition-colors placeholder:text-soft hover:border-soft/50 focus-visible:outline-offset-1";
