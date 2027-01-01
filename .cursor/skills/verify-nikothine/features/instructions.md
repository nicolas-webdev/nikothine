# Instructions

Instructions shows the files each agent reads before you type, in order, with rough token costs and per-agent budgets. This entry also covers turning off flagged plugins from Problems.

## Sub-features

- `instructions-list` lists files by agent or by file, marking shared, imported, linked and off files.
- `instructions-read` opens a file's text in place and copies it.
- `instructions-project` adds the files of one project folder.
- `instructions-budget` warns when an agent reads more than a chosen number of tokens.
- `instructions-cli` prints the same list in a terminal.
- `plugins-disable` turns off every plugin with flagged skills or older copies in one reviewed change.

## How to get to it (user POV)

- Choose **Agents** in the sidebar and then the **Instructions** tab, the **Instruction tokens** tile on an [agent page](./agent-list.md), or open `#/instructions`.
- Choose **Choose a project…**. On this Mac it opens a folder dialog. (needs SSH) Over SSH you type the remote path and choose **Read folder**.
- Run `nikothine instructions [folder]`.
- For plugins, find **Flagged plugins** below the list in [Problems](./repair.md). It appears only when a plugin is flagged.

## Driving it with verify-nikothine

Preconditions:

- Default seed, browser launched. Record `v sums` first.
- The plugin steps need a hand-made Codex plugin in the fixture.

- **Open.** `v open '#/instructions'`. Expect `Codex reads the most: 24 tokens before you type. 2 files, 1 shared by several agents.` `~/.claude/CLAUDE.md` is marked `Also read by Grok Build`.
- **Read.** `v click button "Read file AGENTS.md"` shows `Keep commits small.` and a **Copy** button. `v click button "Hide AGENTS.md"`.
- **Group.** `v click button "By file"` shows `Read by Claude Code and Grok Build`. `v click button "By agent"` returns.
- **Budget.** `v click button "Set budget for Codex"`. `v fill textbox "Codex token budget" "0"` shows `Enter a positive whole number.` Fill `10` and `v click button "Save"`. Expect `14 over budget` and `Trim 14 tokens to meet this budget. Start with ~/.codex/AGENTS.md`. It survives `v open '#/instructions'`. `v sums` is unchanged.
- **Project.** `v click button "Choose a project"`, then `v browser dialog accept <fixture home>/project` with the absolute path. Expect `What each agent reads in ~/project`, `~/project/AGENTS.md` after each personal file, and `29 over budget`.
- **Clear budget.** `v click button "Edit budget for Codex"`, `v fill textbox "Codex token budget" "5"`, `v browser press Backspace`, `v click button "Clear"`. **Set budget** returns.
- **Leave project.** `v click button "Show every project"` returns to `24 tokens`. `v go '#/instructions?folder=%2Fnonexistent-x'` shows `This folder could not be read`.
- **CLI.** `v cli -- instructions` prints `Codex, about 24 tokens in every session`. `v cli -- instructions project` adds `~/project/AGENTS.md`. `v cli -- instructions --json` holds paths and counts but no file text.
- **Plugin fixture.** In the fixture, create `~/.codex/plugins/cache/m/p/1/.codex-plugin/plugin.json` containing `{"skills":"./skills/"}`, and `skills/s/SKILL.md` in the same plugin folder with front matter `name: s` and `description: For the mcp__my-notes__* tools`. Append `[plugins."p@m"]` and `enabled = true` to `~/.codex/config.toml`. Record `v sums` again.
- **Disable plugins.** `v open '#/repair'`, `v click button "Disable flagged plugins (1)"`. The preview names `Codex · p@m`; `v sums` is unchanged. `v click button "Disable plugins"`. The panel goes away and `v sums` changes.
- **Undo.** `v click button "Undo"` in the bar at the bottom. `v sums` matches and the panel returns.
- **Proof.** `v proof instructions/budget` and `v proof instructions/plugins` write to `.ui-shots/verify/instructions/`.

## Gotchas

- This screen does not edit files. Use [Library](./library.md) for shared rules or [Project setup](./project-setup.md) for one checkout.
- Tokens are rough, one per four bytes. Off and on-demand files cost nothing.
- A budget is only a warning, kept in the app per machine and agent. It counts the selected project too.
- `v fill` with empty text does not clear the budget field; use Backspace.
- The grouping choice persists. **Read file** exists only in the **By agent** view.
- Disabling a plugin also turns off its healthy skills and servers. Undo it from the bar at the bottom or later in [History](./activity.md).
- Keep real instruction text out of evidence.
