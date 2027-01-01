# Snapshots

Snapshots, under Profiles, combines skill switches, MCP server switches and assigned Library copies into one reviewed change per machine. You can save the combination as a named snapshot and restore it later. It switches what is installed and does not back up files, models or sign-ins.

## Sub-features

- `setups-match` copies one agent's switches to the other selected agents.
- `setups-snapshot` saves, selects and removes named snapshots on this Mac.
- `setups-restore` puts saved switches back and skips missing items, changed servers and Library copies that changed since.
- `setups-combine` joins a [profile](./profiles.md), a [server set](./server-sets.md) and [Library](./library.md) assignments.
- `setups-apply` previews each machine, applies in order, verifies the result and reports per machine.
- `setups-machine` leads to copying files between machines.

## How to get to it (user POV)

- Choose **Profiles** in the sidebar, then the **Snapshots** tab.
- Choose **Combine with MCP in Snapshots…** in [Profiles](./profiles.md), or search for **Snapshots** (formerly **Setups**). **Save snapshot** in search opens the name field.
- Open `#/setup`, or `#/setup?save=1` to start saving.

## Driving it with verify-nikothine

Preconditions:

- `v seed` made the default fixture and `v launch-browser` is serving it.
- `v open '#/' --reset` cleared saved snapshots. Save `v sums`.
- Steps marked (needs SSH) require the native app on This Mac and another saved machine running a current nikothine.

- **Nothing to do.** `v click link "Profiles"`, then `v click link "Snapshots"`. Instead of a review button the page says **These switches are already in place on This Mac, so there is nothing to change. Choose an agent to match instead.**
- **Match an agent.** `v select combobox "Skill switches" "Match Codex"` and `v click button "Review changes"`. The preview lists **Grok Build · linear · turn on** in `~/.grok/config.toml`. `v click disclosure "4 skipped"` shows items such as **Claude Code · verify-shared · missing**. `v sums` is unchanged.
- **Apply.** `v click button "Apply to 1 machine"`. The result is **This Mac · Verified. Undo is available in Activity → History on that machine.** `v sums` changed.
- **Undo.** `v click button "Undo"` in the bar at the bottom. You stay on Snapshots and `v sums` matches again.
- **Save a snapshot.** `v select combobox "Skill switches" "Current on This Mac"`, `v go '#/setup?save=1'`, `v fill textbox "Snapshot name" "Baseline"`, `v click button "Save snapshot"`. **Snapshot saved on this Mac. No files changed.** appears and **Baseline** is selected.
- **Restore.** Run `v cli -- off verify-notes codex` and by hand change `mcp.example.com` to `other.example.com` in the fixture's `~/.codex/config.toml`. Save `v sums`, run `v open '#/setup'`, select `"Baseline"` and review. The preview lists **Codex · verify-notes · turn on** and **1 skipped** (**The server changed.**). Apply, then `v click link "Activity"`, `v click link "History"`, `v click link "Review & undo" --nth 1` and `v click button "Undo" --in main`. You return to [History](./activity.md) with the saved sums.
- **Prepare a combination.** Reseed and clear state as in Preconditions. Run `v cli -- profile save Work verify-off`. In `#/mcp/sets`, `v select combobox "Set shown switches in Codex" "All off"`, **Save as…**, fill `"Set name"` with `Quiet`, **Save set**. In `#/library` click **Write shared instructions**, fill `"AGENTS.md"` with `Be brief.`, **Review and save…**, **Save to Library**, then `v click button "Assign" --nth 3` for Grok Build.
- **Combine.** `v open '#/setup'`, select `"Work"` for skills and `"Quiet"` in `"MCP server switches"`. The summary reads **3 skill switches · 3 MCP switches · 1 Library source**. Review shows a skill, two servers and a new `~/.grok/AGENTS.md` in one change. Apply and undo with the same `v sums` checks.
- **Remove.** Select a snapshot, `v click button "Remove…"` then `v click button "Confirm removal"`. **Removed the snapshot. Installed files are unchanged.**
- **Several machines.** (needs SSH) Tick more machines under **Apply to**. Each gets its own preview card and result line. The first failure stops the run and later machines read **Skipped after an earlier failure.** The browser offers only **This Mac**.
- **Copy files.** `v click link "Copy files between machines…"` opens the **Machines** tab of Sync, which says **This needs the Mac app** in the browser. (needs SSH) Choose **Copy from** and **Set up (copy into)**, then **Review missing items…** ([Compare](./compare.md)).
- **Proof.** Run `v proof setups/review` on the Match Codex preview. `.ui-shots/verify/setups/review.png` and its snapshot show the planned change and **Apply to 1 machine**.

## Gotchas

- Matching and profiles never install missing skills or servers. A profile only turns its installed skills on. Missing servers are reported as **Not set up in this agent**.
- Items kept as is in [Sync](./sync.md) are skipped as **kept separate**. Library copies with **Local edits** are skipped.
- A snapshot remembers which Library version it saw, not its files. If that version changed or was removed, review skips the assignment with **the Library version changed after this snapshot was saved** or **no longer in the Library**, and the switches can still be restored.
- With the current switches and only this machine selected, **Review changes** appears only when an assigned Library copy is missing or out of date.
- A snapshot saves the choices on screen, including a matched agent or a profile.
- Editing a target file after the preview makes apply fail with **The setup changed. Review it again.** Failures appear in [History](./activity.md) with **Open Snapshots**.
- Choices lock during a preview, and reading again discards the preview. Changing **Skill switches** resets the other two choices.
- An incomplete scan or no selected agent blocks saving. Names must be unique, ignoring case. Read-only switches are not saved.
- Earlier machines keep their changes after a later failure. Switch to a remote machine to undo its change. An outdated remote helper fails the whole review. Agents that only another machine or the snapshot has appear marked `not on This Mac`.
