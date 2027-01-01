# Agents

Agents lists each installed agent with its version and counts, compares what two agents load, points to apps that run agents, and opens a page per agent.

## Sub-features

- `agents-list` shows version, loaded skills, MCP servers, instruction tokens and open problems per agent.
- `agents-page` shows one agent's problems, what it has, what can be added, and its folders in reading order.
- `agents-compare` puts two agents' instructions, skills and servers side by side and marks differences.
- `agents-inspect` reads model and update channel settings, and lists Gemini CLI and GitHub Copilot CLI read only.
- `agents-apps` shows T3 Code and Orca when they are present, or when asked for, and where their settings live.
- `agents-unsupported` names agents that nikothine cannot read.

## How to get to it (user POV)

- Choose **Agents** in the sidebar or press ⌘2. The **Overview** tab lists them. Also `#/agents` or `#/agents/<id>`.
- Choose an agent card on [Home](./home.md), or search for an agent's name.
- For coding apps, search for **T3 Code and Orca** or open `#/agents?view=apps`.
- Ids are `claude_code`, `codex`, `grok`, `open_code`, `antigravity` and `fx`.

## Driving it with verify-nikothine

Preconditions:

- Default seed, browser launched. Record `v sums` first.
- Settings inspection, project comparison, provider folders and opening apps need the native app on this Mac.

- **List.** `v open '#/agents'`. Expect `3 agents · 7 skills · 19–24 instruction tokens per session` and a row each for Claude Code, Codex and Grok Build.
- **Compare.** Under **Compare loaded setups**, Claude Code faces Codex with `Loaded skills · 3 · 2 different`. `v click disclosure "Loaded skills" --nth 1` marks `verify-drift` and `verify-solo` as `different`, not `verify-notes`. `v select combobox "Second agent" "Grok Build"` shows `Loaded skills · 6 · 3 different` and no difference for instructions or servers.
- **Settings (native app).** Each side shows `Model · Custom or hidden` for the fixture's `fixture-model`, and Claude Code shows `Update channel · latest · ~/.claude/settings.json`. **Choose project…** adds project instructions and overrides; **Personal only** returns. The browser shows neither settings nor the picker.
- **Read-only agents.** The browser shows `GitHub Copilot is on this machine too. nikothine cannot read it yet.` under **Other agents**. (native app) GitHub Copilot CLI moves to **Other local agents** with a `Read only` badge and `~/.copilot`.
- **Coding apps.** Under **Apps that run agents**, T3 Code reads `Data folder found` and Orca is absent. T3 Code does not count as an agent. `v go '#/agents?view=apps'` puts this section first and adds Orca as `Not detected`.
- **Providers (native app).** With a T3 Code provider that sets its own config folder, expect `Codex · <folder> (separate from ~/.codex)`, otherwise `No explicit provider folder verified.` An installed app shows `App found` and **Open T3 Code**. The browser shows neither.
- **Agent page.** `v click link "Codex 0.100.0" --in main`. Expect `2 problems in Codex`, tiles for skills, MCP servers and instruction tokens, `verify-solo` (and not `verify-trashed`) under **Skills your other agents load**, and `~/.codex/skills` first in **Folders, in reading order**. `v click link "MCP servers 2"` opens `#/mcp/codex`.
- **Add a server.** `v go '#/agents/grok'`, `v click button "Add"` beside `fixture-docs`. Only Grok Build is newly chosen; `v sums` is unchanged. `v click button "Add server"`; `v sums` changes. `v click button "Undo"` in the bar at the bottom; `v sums` matches.
- **Missing agent.** `v go '#/agents/fx'`. Expect `This agent is not on this machine`.
- **Proof.** `v proof agent-list/list`, `v proof agent-list/compare` and `v proof agent-list/codex` write to `.ui-shots/verify/agent-list/`.

## Gotchas

- When `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`, `XDG_CONFIG_HOME` or `OPENCODE_CONFIG_DIR` moves an agent's folder, a notice above the page says which folder nikothine uses instead. To see it, write `export CODEX_HOME=~/elsewhere` to the fixture's `~/.zshrc` and reload.
- The comparison reads files, not a running session. Disabled items are left out, and a changed instruction order marks several files different.
- Inspection is read only. Unrecognized model names show as `Custom or hidden`. Linked, unreadable or oversized settings are skipped, and a rescan drops the chosen project.
- (needs SSH) Inspection, provider folders, app launching and adding servers are absent on another machine.
- With one agent the comparison becomes **Loaded setup**.
- `Unknown` tokens or counts are not `0`.
- **Skills your other agents load** leaves out skills that exist only in the trash or cannot be read.
- Problems link to [Problems](./repair.md). For two machines use [Compare](./compare.md).
