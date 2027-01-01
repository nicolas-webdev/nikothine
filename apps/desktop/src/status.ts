import { t } from "./i18n";
import type { Status } from "./api";
import type { Issue } from "./issues";
import { number, plural, time } from "./words";

/** `open` is `null` when nothing could be read. A list with a gap never says that all is well. */
export function statusOf(open: Issue[] | null, whole: boolean, at: Date | null): Status {
  const read = at ? t("Read at {time}", { time: time(at) }) : t("Not read yet");
  if (open === null) return { mark: "unread", count: null, problems: at ? t("Your agents could not be read") : t("Reading…"), read };
  // Warnings that only a skill's authors can solve are not counted, as in the window.
  open = open.filter((i) => !i.sourceOnly);
  if (open.length === 0) {
    return whole
      ? { mark: "ok", count: null, problems: t("No open problem"), read }
      : { mark: "unread", count: null, problems: t("Not everything could be read"), read };
  }
  const blocks = open.some((i) => i.effect === "blocks");
  return { mark: blocks ? "bad" : "warn", count: number(open.length), problems: plural(open.length, "open problem"), read };
}
