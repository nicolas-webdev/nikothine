import { useState } from "react";
import { t } from "./i18n";
import type { Edit, Side, What } from "./types";
import { Message, Path } from "./ui";
import { number, plural, short } from "./words";

const WHAT: Record<What["kind"], string> = {
  edit: t("Edit"),
  new_file: t("New file"),
  remove_file: t("Remove file"),
  new_link: t("Link"),
  new_folder: t("New folder"),
  remove_link: t("Remove link"),
  swap_for_link: t("Replace with link"),
  swap_for_copy: t("Replace with copy"),
  remove_folder: t("Move to Trash"),
  move_folder: t("Move"),
};

function detail(what: What, home: string): string | null {
  switch (what.kind) {
    case "new_link":
      return t("Points to `{path}`", { path: short(what.to, home) });
    case "new_folder":
      return what.from.startsWith("/")
        ? t("Copy of `{path}`, {files}", { path: short(what.from, home), files: plural(what.files, "file") })
        : t("From {source}, {files}", { source: what.from, files: plural(what.files, "file") });
    case "swap_for_link":
      return t("Becomes a link to `{path}`. The folder that is here now goes to the Trash", { path: short(what.to, home) });
    case "swap_for_copy":
      return t("Becomes a copy of `{path}`. The folder that is here now goes to the Trash", { path: short(what.from, home) });
    case "remove_link":
      return t("The skill it points to stays");
    case "move_folder":
      return t("Goes to `{path}`", { path: short(what.to, home) });
    case "remove_folder":
      return plural(what.files, "file");
    default:
      return null;
  }
}

const LINES = 14;

/** A line that stays is shown for its place only, so it never looks like a change. */
const SIDE: Record<Side, { mark: string; word: string; ground: string; ink: string }> = {
  first: { mark: "−", word: t("Removed: "), ground: "bg-removed", ink: "text-blocked" },
  second: { mark: "+", word: t("Added: "), ground: "bg-added", ink: "text-loaded" },
  both: { mark: "", word: "", ground: "", ink: "" },
};

/** One file, link or folder that changes, with its changed lines. */
export function Change({ edit, home }: { edit: Edit; home: string }) {
  const total = edit.lines.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  const [all, setAll] = useState(total <= LINES + 4);
  const about = detail(edit.what, home);
  let left = all ? Infinity : LINES;
  const hunks = edit.lines.flatMap((hunk) => {
    const lines = hunk.lines.slice(0, left);
    left -= lines.length;
    return lines.length ? [{ ...hunk, lines }] : [];
  });
  return (
    <div className="panel mb-3 overflow-hidden">
      <p className="flex justify-between gap-4 bg-side px-3.5 py-2">
        <b className="font-semibold">
          <Path>{short(edit.path, home)}</Path>
        </b>
        <span className="shrink-0 text-soft">{WHAT[edit.what.kind]}</span>
      </p>
      {about && (
        <p className="border-t border-rule px-3.5 py-2">
          <Message>{about}</Message>
        </p>
      )}
      {hunks.map((hunk) => (
        <div key={hunk.line} className="cursor-text border-t border-rule font-mono text-[12px] leading-5 select-text">
          {hunk.lines.map((line, i) => (
            <p key={i} className={`flex gap-2 px-3.5 ${SIDE[line.side].ground || "text-soft"}`}>
              <span aria-hidden className={`w-2 shrink-0 select-none ${SIDE[line.side].ink}`}>{SIDE[line.side].mark}</span>
              {SIDE[line.side].word && <span className="sr-only">{SIDE[line.side].word}</span>}
              <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap">{line.text || " "}</span>
            </p>
          ))}
        </div>
      ))}
      {!all && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full border-t border-rule bg-side px-3.5 py-1.5 text-left font-semibold text-accent hover:underline"
        >
          {t("Show all {count} lines", { count: number(total) })}
        </button>
      )}
    </div>
  );
}
