import { t } from "./i18n";
import { type ReactNode, type RefObject, useEffect, useId, useRef } from "react";
import { useMachine } from "./api";
import { address } from "./machines";
import { Button, Tool } from "./ui";

/** Asks before something changes. The browser closes it with Escape. */
export function Dialog(props: {
  frame: RefObject<HTMLDialogElement | null>;
  title: string;
  /** The picture of what this is about. */
  tile?: ReactNode;
  local?: boolean;
  /** Stands beside the buttons. */
  note?: ReactNode;
  confirm: string;
  /** `null` while there is nothing to confirm. */
  onConfirm: (() => void) | null;
  onClose(): void;
  children: ReactNode;
  /** A wider dialog for diffs and lists. */
  wide?: boolean;
  /** For a decision where "Cancel" could mean leaving the editor. */
  cancelLabel?: string;
  /** The confirm removes or trashes something. It never wears the safe green. */
  destructive?: boolean;
}) {
  const { destination } = useMachine();
  const { frame } = props;
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // The browser would focus Close. A field that asked for the focus keeps it, and otherwise the title is read out.
    const wanted = frame.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement) : heading.current;
    frame.current?.showModal();
    wanted?.focus();
  }, []);
  return (
    <dialog
      ref={frame}
      onClose={props.onClose}
      aria-labelledby={title}
      className={`m-auto max-h-[calc(100%-48px)] ${props.wide ? "w-[min(760px,calc(100%-48px))]" : "w-[min(600px,calc(100%-48px))]"} flex-col overflow-hidden panel p-0 text-ink shadow-[var(--dialog-shadow)] backdrop:bg-(--scrim) open:flex`}
    >
      <header className={`flex gap-3 px-6 pt-5 pb-1 ${props.tile ? "items-center pb-2" : "items-start"}`}>
        {props.tile}
        <div className="min-w-0 flex-1">
          <h2 ref={heading} tabIndex={-1} id={title} className="outline-none text-[20px] leading-7 font-bold tracking-[-0.018em] text-balance [overflow-wrap:anywhere]">
            {props.title}
          </h2>
          {destination && !props.local && (
            <p className="mt-0.5 text-[12px] text-soft [overflow-wrap:anywhere]">{t("On {machine} over SSH", { machine: address(destination) })}</p>
          )}
        </div>
        <Tool icon="close" label={t("Close")} onClick={() => frame.current?.close()} className="-mt-1 -mr-2" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-6">{props.children}</div>
      <footer className="flex min-h-16 items-center gap-2 border-t border-rule bg-ground px-6 py-3">
        <p className="min-w-0 flex-1 text-[13px] leading-[18px] text-soft">{props.note}</p>
        <Button onClick={() => frame.current?.close()}>{props.cancelLabel ?? t("Cancel")}</Button>
        <Button
          main={!props.destructive}
          variant={props.destructive ? "danger" : undefined}
          disabled={!props.onConfirm}
          onClick={() => props.onConfirm?.()}
        >
          {props.confirm}
        </Button>
      </footer>
    </dialog>
  );
}

export function Part({ children }: { children: ReactNode }) {
  return <h3 className="mt-5 mb-2 text-[13px] leading-5 font-semibold">{children}</h3>;
}
