# History

History, a tab under Activity, is a dated timeline for the selected machine. It joins the changes nikothine recorded, differences noticed between scans, and the outcome of snapshot and GitHub sync work, and leads back to review or Undo.

## Sub-features

- `activity-timeline` lists events newest first, 40 at a time, with **Show more**.
- `activity-filter` switches between **All**, **Changes** and **Failed or skipped**, and searches by action or path.
- `activity-observed` reports differences in agent versions, skills, instructions and MCP servers since the last scan as `Writer unknown`, leaving out what nikothine's own recorded changes explain.
- `activity-restart` advises starting a new session or restarting the affected agent after a change.
- `activity-undo` opens a recorded change for review and Undo.
- `activity-recovery` separates failed and skipped work, names a known cause and links back to the place to retry.
- `activity-attention` shows a pending monitoring approval, monitoring errors, and waiting or failed GitHub sync.

## How to get to it (user POV)

- Choose **Activity** in the sidebar or press ⌘5. While problems are open, also choose the **History** tab.
- Search for `History` with [Search](./search.md).
- Open `#/activity`.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser`, `v open '#/activity' --reset`.
- Monitoring approvals and skipped snapshot work need the native app; skipped work also needs SSH machines.

- **Empty.** Expect `0 events` and `Nothing has changed yet.` `v click button "Failed or skipped"` shows `No failed or skipped work recorded.` `v click button "All"` returns.
- **Outside edit.** By hand, append a line to `~/.claude/CLAUDE.md`. `v click button "Check again"` adds `2 differences detected` with `Writer unknown`. `v click disclosure "See differences"` lists `Changed · Instructions · Claude Code · ~/.claude/CLAUDE.md` and the same for Grok Build.
- **Restart guidance.** Expect `Open sessions may still use earlier settings.` `v click button "Dismiss"` hides it, also after `v open '#/activity'`, until a newer change.
- **Recorded change.** Save `v sums`. `v go '#/repair/trash'` previews the edit and leaves `v sums` unchanged. `v click button "Apply repair"` changes them. `v click link "History"` shows `Grok Build loads 1 skill from the trash` with the `nikothine` badge, an `Applied` time and the guidance again. No new `Writer unknown` entry appears.
- **Search.** `v fill searchbox "Search activity" ".grok/config.toml"` leaves `1 event`. `v click disclosure "1 file"` shows the path. A miss shows `No activity matches your search.`
- **Refused undo.** `v click link "Review & undo"` opens the change under [Problems](./repair.md). By hand, save a copy of `~/.grok/config.toml` outside the fixture and append `# outside`. `v click button "Undo"` says it `was edited after this change, so undoing would lose that edit.`
- **Recovery.** `v go '#/activity'`, `v click button "Failed or skipped"`. Expect `Change could not be confirmed` marked `Failed` with `Undo would overwrite a later change`. `v click link "Check repairs"` opens `#/repair`. Put the saved copy back.
- **Undo.** `v go '#/activity'`, `v click link "Review & undo"`, `v click button "Undo"`. `v sums` matches the saved listing. `v go '#/activity'`, `v click button "Changes"` shows the entry as `Undone` without a link.
- **Undo another change.** `v cli -- off verify-notes codex`, `v open '#/activity'`, `v click link "Review & undo"`, `v click button "Undo"`. You return to `#/activity` and `v sums` matches.
- **Snapshot failure.** `v go '#/setup'`, `v select combobox "Skill switches" "Match Codex"`, `v click button "Review changes"`. By hand, append `# outside` to `~/.grok/config.toml`, then `v click button "Apply to 1 machine"`. `v go '#/activity'` shows `Apply snapshot · This Mac` as `Failed` with `Files changed after the review` and **Open Snapshots**. See [Snapshots](./setups.md).
- **GitHub sync.** `v github`, `v open '#/sync/github'`, `v click button "Turn on sync"`. On a fresh stand-in, `v go '#/activity'` shows `GitHub sync items waiting` and **Review GitHub sync**; uploading from `#/sync/github` adds `GitHub sync` as `Completed`. Create `hub/signed-out` in the helper's state folder and `v open '#/activity'`: `GitHub sync could not finish.` and a `Failed` entry with **Review sync**. Remove that file; `v click button "Retry sync"` clears the notice. See [GitHub sync](./github-sync.md).
- **Skipped and approvals.** (needs SSH) When one destination of a snapshot run fails, later ones appear as `Skipped` with **Open Snapshots**. (native app) An approved repair in [Monitoring](./monitoring.md) shows `One repair is approved for the next local check.` with **Review approval**. The browser cannot start monitoring.
- **Proof.** `v proof activity/timeline` and `v proof activity/failed` write to `.ui-shots/verify/activity/`. Keep the `v sums` listings beside them.

## Gotchas

- A change nikothine recorded adds no `Writer unknown` entry. An outside edit to the same file between the same two scans is usually not told apart. For changes that switch several items at once, any matching on/off change in that agent counts as explained. Side effects of disabling plugins can still appear as unknown.
- `Seen` is when a scan noticed the difference. The first scan only sets the baseline, and a scan with read errors records nothing.
- Edits to settings files that change no skill or MCP server are noticed only in the native app on This Mac.
- Observed differences and outcomes are kept in the app on This Mac, up to 120 per account, so reseeding the same path keeps them. Change records stay on the machine where files changed and include CLI changes.
- Failed entries never keep error text, only a fixed cause such as `A file is protected` or `GitHub sign-in needed`. An unrecognized cause shows none. **Check repairs** opens the overview, not the change that failed.
- After Undo, a repair returns to its problem. Any other change, or a repair whose problem is gone, returns to History.
