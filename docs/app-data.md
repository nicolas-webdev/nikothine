# App data

What the desktop app saves in `app-data.json`, how to back it up and restore it, and how the app reads and writes it.

## Where it lives

The desktop app keeps what you save in it in `~/Library/Application Support/nikothine/app-data.json`. The file is private to your account (mode 0600), survives a reset of the webview and is included in backups of your home folder, such as Time Machine. Data about SSH machines that you manage from this Mac is in the same file.

Profiles, Library master copies, ignored problems, file protection and undo history have their own files in that folder. This page covers only `app-data.json`. [Architecture](architecture.md#sync-and-storage) lists the other files.

## Back up and restore

```bash
nikothine data show
nikothine data export -o ~/nikothine-data.json
nikothine data import ~/nikothine-data.json           # shows what would change
nikothine data import ~/nikothine-data.json --apply
nikothine data import ~/nikothine-data.json --replace --apply
```

- `export` creates a new private file and never overwrites one. Without `-o` it prints the data.
- `import` adds entries that this Mac does not have and keeps yours where they differ. `--replace` makes the data match the backup and first saves the previous data as `app-data.before-import-<time>.json` in the same folder.
- A one-time approval for an automatic repair (`monitor-approval`) is never exported or imported.
- Server sets, activity and setup history are keyed by home folder. On a Mac with another user name those entries are imported but not shown.

An export holds names of skills, servers, machines and repositories, file paths and exclusion reasons. Keep it private.

## Format

```json
{
  "format": "nikothine-app-data",
  "version": 1,
  "migrated": true,
  "entries": { "monitor-enabled": "yes", "named-setups-v1": "[]" }
}
```

Each value is the exact text the app stored, usually JSON.

| Key | Holds |
| --- | --- |
| `named-setups-v1` | Saved snapshots |
| `["server-sets-v1", machine, home]` | Server sets |
| `["library", machine, item, agent]` | Library assignments and exclusions |
| `managed-destinations`, `ssh-destinations` | Managed and recent machines |
| `machine-checks-v1` | Recent comparison results |
| `["kept-differences", machine]` | Kept differences |
| `["activity-v1", machine, home]`, with `:last` and `:seen` | Activity history, last scan fingerprints, acknowledged time |
| `["setup-v1", machine, home]` | Daily setup history |
| `["instruction-budget", machine, agent]` | Token budgets |
| `monitor-enabled`, `monitor-approval` | Monitoring settings |
| `last-sync` | What the last GitHub sync moved |
| `nikothine.sharedRepository` | Shared source repository |
| `onboarding-dismissed` | Whether onboarding was finished |
| `ignored-problems` | Only until the app moves it to its own file |

View preferences, such as theme, sidebar, sort order and the last chosen agent, stay in the webview's localStorage.

## How it works

The code is in `apps/desktop/src/storage.ts`, `apps/desktop/src-tauri/src/app_data.rs` and `crates/core/src/app_data.rs`.

- `main.tsx` loads the file before the app starts. `apps/desktop/src/storage.ts` mirrors it in memory and writes each change through the `app_data` command to `crates/core/src/app_data.rs`.
- The first start copies every localStorage entry except view preferences and sets `migrated` in the same write. The old copies stay unused in the webview and are not read again. If `nikothine data import` created the file earlier, imported entries win and the rest is still copied.
- Writers lock the folder, reread the file, change only their own keys and replace the file atomically. The app checks for outside changes on focus and every 15 seconds.
- When two writers change the same key, activity rows are merged, automatic records such as setup history take the newest value, and for everything else the first write stays and the other window says its change was not saved.
- An approval for an automatic repair is removed from the file before the repair runs, so it runs at most once.
- A failed write shows a notice and is retried. Changes still waiting are lost if the app quits.
- A damaged file, or one with an unknown version, is never overwritten. The app stops at startup and explains why. Restore the file from a backup, or move it aside and import an export. After moving it aside without importing, the app copies the old localStorage values again if the webview still has them.
- The browser development build and tests keep using localStorage.

## Adding data

To store new durable data, use `storage` from `storage.ts` instead of `localStorage`, and add the key to the table above.
