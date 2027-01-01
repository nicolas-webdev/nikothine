import { backendText, rich, t } from "./i18n";
import { useSyncExternalStore } from "react";
import { dismissStorage, retryStorage, storageProblem, watchStorage } from "./storage";
import { Button, EmptyState, Path } from "./ui";

/** Stays in view while changes are not on disk. */
export function StorageNotice() {
  const problem = useSyncExternalStore(watchStorage, storageProblem, storageProblem);
  if (!problem) return null;
  return (
    <div role="alert" className="panel fixed right-4 bottom-4 z-50 w-[360px] max-w-[calc(100vw-2rem)] bg-raised p-4 shadow-lg">
      {problem.kind === "failed" ? (
        <>
          <h2 className="font-semibold text-blocked">{t("nikothine can’t save its data")}</h2>
          <p className="mt-1 text-soft [overflow-wrap:anywhere]">{backendText(problem.reason)}</p>
          <p className="mt-1 text-soft">{t("Recent changes in this window are lost if you quit before saving works.")}</p>
          <Button className="mt-3" size="sm" icon="reload" onClick={retryStorage}>{t("Try again")}</Button>
        </>
      ) : (
        <>
          <h2 className="font-semibold">{t("Your change wasn’t saved")}</h2>
          <p className="mt-1 text-soft">{t("Another nikothine window or command changed the same data first. Its version is kept. Reopen the screen to see it.")}</p>
          <Button className="mt-3" size="sm" onClick={dismissStorage}>{t("Dismiss")}</Button>
        </>
      )}
    </div>
  );
}

/** Shown instead of the app, so that nothing starts from empty data. */
export function StorageBlocked({ reason, retry }: { reason: string; retry(): void }) {
  return (
    <main className="flex h-full flex-col">
      <div data-tauri-drag-region className="h-12 shrink-0" />
      <div role="alert" className="flex flex-1 items-center justify-center overflow-auto pb-12">
        <EmptyState art="error" title={t("nikothine couldn’t open its saved data")} actions={<Button main icon="reload" onClick={retry}>{t("Try again")}</Button>}>
          <p className="cursor-text select-text [overflow-wrap:anywhere]">{backendText(reason)}</p>
          <p className="mt-2">{rich("Nothing was overwritten. Check that {path} is writable. To recover a damaged app-data.json, restore it from a backup, or move it elsewhere and import an export with {command}.", {
            path: <Path>~/Library/Application Support/nikothine/</Path>, command: <code>nikothine data import</code>,
          })}</p>
        </EmptyState>
      </div>
    </main>
  );
}
