# Problems

Problems, the first tab under Activity and formerly called Repair, lists what stops or limits skills and instructions on the selected machine. Each problem shows its evidence and, where one exists, a repair that previews its file changes and can be undone. Elsewhere an agent can propose a repair.

## Sub-features

- `repair-open` lists open problems with labels such as `Safe to apply` and `Look first`, explained under **What the labels mean**.
- `repair-filter` narrows the list by agent, by whether a repair exists, and by title or skill.
- `repair-step` moves between problems with **Previous** and **Next** and back with **All problems**.
- `repair-evidence` shows affected skills or files beside the problem, or in an **Evidence** sheet in a narrow window, and opens affected skills on the [map](./skills.md).
- `repair-apply` previews a repair on the problem page and applies it, or applies every safe repair at once.
- `repair-undo` restores the original files from the result page, **Done recently** or [History](./activity.md).
- `repair-ignore` hides a problem until it touches another skill or agent, or starts to block.
- `repair-kept` leaves out differences kept in [Sync](./sync.md) or excluded in [Library](./library.md), and reviews the remaining copies together.
- `repair-ask` asks Claude Code, Codex or Grok Build for a proposal to review, discard or apply.
- `repair-command` offers a command to copy or run in Terminal, or opens an agent session with a prepared prompt.
- `repair-prompt` copies one prompt for all open problems or opens it with an agent.
- `repair-managed` points to the source when an installer or plugin manages every affected copy.

## How to get to it (user POV)

- Choose **Activity** in the sidebar or press ⌘5 while problems are open. Otherwise choose the **Problems** tab there.
- Choose **Review problems** or one problem on [Home](./home.md), or find it with [Search](./search.md). `repair` still finds this screen.
- Open `#/repair` or `#/repair/<problem>`, such as `#/repair/trash`.

## Driving it with verify-nikothine

Preconditions:

- `v seed`, `v launch-browser`, `v open '#/' --reset`. Save `v sums`.
- Finder, Terminal and agent sessions need the native app. Repairs on another machine need SSH.

- **Open.** `v click link "Activity"`. Expect `3 open problems · 3 with a repair from nikothine`.
- **Shared prompt.** `v click button "Copy prompt"` shows `Copied`. `v select combobox "Agent to open" "Codex"`, then `v click button "Fix with Codex"` says `A terminal opens only from the app.` (native app) Terminal starts that agent with one prompt for every open problem.
- **Filter.** `v select combobox "Agent" "Claude Code (1)"` shows `1 of 3`. `v click button "No repair yet"` shows `No problem fits`. `v click button "Show all problems"` resets. `v fill searchbox "Filter problems by title or skill" "verify-broken"` shows `1 of 3`.
- **Preview.** `v click link "1 skill links to a folder that is gone"`. Expect `What the repair does`, `Check first:` and `Remove link`. `v see 'aside[aria-label=Evidence]'` names `~/gone/verify-broken`. `v sums` is unchanged.
- **Move around.** Expect `2 of 3`. `v click button "Next"` opens `#/repair/out-of-sync` and `v click button "Previous"` returns. `v click link "Show on map"` opens the map filtered to this problem. `v go '#/repair/broken-links'`.
- **Apply and undo.** `v click button "Apply repair"`. Expect `Fixed` and `Undo restores it`, and `v sums` changed. `v click button "Undo"` returns to the problem with `v sums` identical.
- **Safe repairs.** `v go '#/repair'`, `v click button "Apply 1 safe repair"`. The single result opens. `v go '#/repair'` lists it under `Done recently`. `v click link "Grok Build loads 1 skill from the trash"`, then `Undo`.
- **Ignore.** `v go '#/repair/broken-links'`, `v click button "Ignore"` moves to the next problem. `v go '#/repair'` shows `1 ignored` and `Ignored by you`. `v click button "Stop ignoring"` restores `3 open problems`.
- **Kept copies.** `v go '#/sync?view=skills'`, `v click button "Keep as is : verify-drift"`. `v go '#/repair'` shows `Kept as is`. By hand, add differing copies of a `verify-two` skill under `~/.claude/skills` and `~/.codex/skills`. `v open '#/repair/out-of-sync'` shows `Review copies` and `Different on purpose`. `v click button "Review 1 skill…"` previews only `verify-two`. Check `v sums` before and after `v click button "Sync 1 skill"` and after `Undo`.
- **Ask.** By hand, write `~/.codex/skills/verify-bare/SKILL.md` whose front matter holds only `name: verify-bare`. `v click button "Read again (⌘R)"` reports `Re-read complete:` with `1 new`; `v click button "Dismiss read status"` hides the strip below the page. `v go '#/repair/unreadable'`, `v click radio "Codex"`, `v click button "Ask Codex"`. The stub fails: `Codex stopped: fixture codex only answers --version.`
- **Proposal.** `v stand-in proposal` makes the stub propose a description. Ask again. Expect `Codex proposes` and unchanged `v sums`. `v click button "Discard"`, ask again, `v click button "Apply 1 change"`, then `Undo`, checking `v sums` each time.
- **Agent session.** `v click button "Copy prompt"` shows `Copied`. `v click button "Fix with Codex"` says `A terminal opens only from the app.` (native app) Terminal starts that agent with the prompt.
- **Command.** (native app) A `Run a command` problem offers **Copy command** and **Run in Terminal**, which ends with `Go back to nikothine and read again.` In the browser **Run in Terminal** says `A terminal opens only from the app.` (needs SSH) Only **Copy command** is offered.
- **Managed copy.** By hand, add a described skill `~/.agents/skills/verify-managed/SKILL.md` with `$ARGUMENTS` in its body and write `{"skills":["verify-managed"]}` to `~/Library/Application Support/nikothine/managed.json`. `v open '#/repair/arguments'` shows `Managed copy`, `Change the source` and `Managed by the installer`, with no ask controls. **Open shared rules and skills** leads to [Settings](./settings.md).
- **Flagged plugins.** **Disable flagged plugins…** below the list is covered in [Instructions](./instructions.md).
- **Empty.** `v seed --minimal`, `v open '#/repair'`. Expect `There is nothing to repair`.
- **Proof.** `v proof repair/overview`, `v proof repair/preview` and `v proof repair/applied` write to `.ui-shots/verify/repair/`. Keep the `v sums` listings beside them.

## Gotchas

- **Apply 1 safe repair** writes at once without a separate preview and ignores the filters. With several it reads **Apply all N safe repairs** on a problem page. A single result opens directly.
- Agent and repair filters persist across reloads. **Previous** and **Next** ignore them and wrap around.
- Warnings only a skill's authors can solve sit in their own group and are not counted anywhere.
- Asking an agent is offered only without a usable repair. One run goes at a time for up to five minutes, and a new read drops an unused proposal. **Stop** works only in the native app.
- nikothine cannot undo a command. Its built-in command repair appears only when Homebrew is installed and a common tool such as `rg` or `jq` is missing, and the scan also looks in usual install folders outside the fixture.
- Ignored problems are stored on the selected machine and travel with [GitHub sync](./github-sync.md). **Done recently** shows the last five changes. [History](./activity.md) has the rest.
- `v cli -- fix` and `v cli -- undo` cover the same repairs. See [CLI](./cli.md).
