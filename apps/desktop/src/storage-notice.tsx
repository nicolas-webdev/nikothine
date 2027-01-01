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
          <h2 className="font-semibold text-blocked">nikothine can’t save its data</h2>
          <p className="mt-1 text-soft [overflow-wrap:anywhere]">{problem.reason}</p>
          <p className="mt-1 text-soft">Recent changes in this window are lost if you quit before saving works.</p>
          <Button className="mt-3" size="sm" icon="reload" onClick={retryStorage}>Try again</Button>
        </>
      ) : (
        <>
          <h2 className="font-semibold">Your change wasn’t saved</h2>
          <p className="mt-1 text-soft">Another nikothine window or command changed the same data first. Its version is kept. Reopen the screen to see it.</p>
          <Button className="mt-3" size="sm" onClick={dismissStorage}>Dismiss</Button>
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
        <EmptyState art="error" title="nikothine couldn’t open its saved data" actions={<Button main icon="reload" onClick={retry}>Try again</Button>}>
          <p className="cursor-text select-text [overflow-wrap:anywhere]">{reason}</p>
          <p className="mt-2">Nothing was overwritten. Check that <Path>~/Library/Application Support/nikothine/</Path> is writable. To recover a damaged app-data.json, restore it from a backup, or move it elsewhere and import an export with <code>nikothine data import</code>.</p>
        </EmptyState>
      </div>
    </main>
  );
}
