# Sync

Sync gathers the ways to have the same setup elsewhere. Its tabs are **Between agents**, **GitHub**, **Machines**, **Compare**, **Library** and **Manage machines**. This file covers the status line and the comparison between agents on one machine. See [GitHub sync](./github-sync.md), [Compare](./compare.md), [Library](./library.md) and [Machines](./machines.md) for the others.

## Sub-features

- `sync-ways` shows one status line for agents, GitHub and machines at the top of those three tabs.
- `sync-includes` shows the **What sync includes** table: what each way carries. Keys and sign-ins never move.
- `sync-skills` lists personal skills that are missing, switched differently or have differing versions, and previews a copy.
- `sync-servers` lists MCP servers that differ and previews setup for a server without credentials.
- `sync-instructions` shows file and token counts per agent and sends you to the [Library](./library.md).
- `sync-filter` narrows the list to one agent or adds matching items.
- `sync-keep` sets a deliberate difference aside with **Keep as is** until it changes.

## How to get to it (user POV)

- Choose **Sync** in the sidebar, press ⌘4, or open `#/sync`.
- On [Home](./home.md), choose **Review difference** when a kept difference changed and no problem is open.
- Search for **Sync** in the toolbar.
- Open `#/sync?view=servers` or `#/sync?view=instructions` for another list.

## Driving it with verify-nikothine

Preconditions:

- Default fixture from `v seed`, browser UI running, `v sums` recorded.

- **Overview.** `v open '#/' --reset`, `v click link "Sync"`. The **Sync status** line reads `Between agents: 7 items to review`, `GitHub: Not connected` and `Machines: No saved machines`. The list shows `Skills (4)` and `MCP servers (3)`, without `verify-broken` or `verify-trashed`. `v expect "What sync includes"`.
- **Switch tabs.** `v click link "GitHub: Not connected"` opens `#/sync/github`. `v click link "Between agents" --in '[data-section-tabs]'` returns to `#/sync`.
- **Copy a skill.** `v click button "Review copy…" --in 'li:has(a[href="#/skills/verify-solo"])'` opens `Give verify-solo to another agent` with Codex chosen. `v click radio "Copy"`. `v sums` is unchanged. `v click button "Copy"`. `v sums` changes, `~/.codex/skills/verify-solo/SKILL.md` exists and the list reads `Skills (3)`. `v click button "Undo"` restores the original sums.
- **Differing versions.** `v click link "Review versions"` opens the [problem page](./repair.md) `verify-drift is out of sync`. `v go '#/sync'`.
- **Keep as is.** `v click button "Keep as is : verify-drift"` shows `verify-drift stays as it is. No file was changed.` and `6 items to review · 1 kept`. `v sums` is unchanged. `v click button "Undo"` shows `verify-drift is back in the list.` Keep it again.
- **Problems respects it.** `v go '#/repair'` shows `2 open problems` and a `Kept as is` group. `v open '#/sync'`. `v click disclosure "Kept as is"` shows the kept skill and its date.
- **Changed since kept.** Add `extra.md` by hand to `~/.codex/skills/verify-drift/` in the fixture. `v open '#/sync'`. `v expect "Changed since you kept it"` and `v expect "Codex has another version of the skill."` The status line adds `1 difference you kept has changed.`
- **Review again.** Keep it again, `v click disclosure "Kept as is"`, `v click button "Review again : verify-drift"`. Remove `extra.md`. `v go '#/repair'` shows `3 open problems`.
- **Filter.** `v open '#/sync'`. `v select combobox "Show what one agent lacks or has differently" "Claude Code"` gives `Skills (3)` and hides `verify-solo`. `v click checkbox "Include matching items"` adds `verify-notes`.
- **MCP servers.** `v go '#/sync?view=servers'`. `fixture-keyed` says `Enter credentials separately in each agent.` and offers only **View server**. `v click button "Review setup…" --in 'li:has(a[href="#/mcp?q=fixture-docs"])'` opens `Add fixture-docs`. `v sums` is unchanged. `v click button "Add to 2 agents"` changes it and gives `MCP servers (2)`. `v click button "Undo"` restores it.
- **Instructions.** `v click button "Instructions"` lists each agent, such as `1 file · 19 tokens`. `v click button "Open Library"` opens `#/library`.
- **Too few agents.** `v open '#/sync' --state empty` shows `Needs two agents` and `No agent found`.
- **CLI respects kept skills.** (native app) Keep `verify-drift` in the Mac app. `nikothine fix` no longer offers it and `nikothine sync verify-drift` refuses with `This would affect a kept or excluded skill.` In the browser the choice stays inside that browser.
- **Proof.** `v proof sync/agents` and `v proof sync/kept` write to `.ui-shots/verify/sync/`.

## Gotchas

- Grok Build reads Claude Code's skills, so `verify-solo` is on in both and lacks only Codex.
- **Review copy…** defaults to **Link**. Choose **Copy** for a separate folder.
- Skills that exist only in the trash, as a broken link or as an unreadable folder are left out here. They belong in [Problems](./repair.md).
- To apply one agent's switches to others in one change, use [Snapshots](./setups.md).
- An on/off difference alone stays in the list and offers **View skill** or **View server**.
- A kept skill whose copies did not differ comes back only for a new agent, a changed switch or newly differing versions. Editing its files does not bring it back.
- **Keep as is** is hidden while a scan is partial or a state is unknown. Kept choices are per machine and are not synced.
- When a kept skill is among the differing ones, **Review versions** on the others opens the [skill page](./skill.md).
- With no skill differences but some server differences, Sync opens on **MCP servers**.
- The CLI and [Monitoring](./monitoring.md) see only choices kept in the Mac app. Check them with `v launch-native`.
