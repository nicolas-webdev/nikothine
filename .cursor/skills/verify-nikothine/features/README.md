# nikothine feature map

The maintained description of what nikothine does for a user and how to prove each part works. Read this index, then the matching feature file. `v` is the helper described in [the skill](../SKILL.md).

## Baseline preconditions

- `v seed`, `v launch-browser`, `v doctor` and `v open '#/' --reset` give a clean start.
- The default fixture has Claude Code, Codex and Grok Build as stub commands.

| In the fixture | State |
| --- | --- |
| `verify-notes` | Identical copies in Claude Code and Codex |
| `verify-drift` | Differing copies. The Codex copy is newer |
| `verify-solo` | Only in Claude Code's folder |
| `verify-shared` | In `~/.agents/skills` |
| `verify-off` | Turned off in Claude Code |
| `verify-trashed` | In Claude Code's trash, read by Grok Build. Safe repair `trash` |
| `verify-broken` | Dangling link in Codex. Repair `broken-links` |
| `linear` | MCP server on in Codex, off in Grok Build |
| `fixture-docs` | MCP server only in Codex |
| `fixture-keyed` | MCP server in Claude Code with an auth header |
| Instructions | `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, and `~/project`, a Git checkout |
| Other | `~/.cursor` and `~/.t3/userdata` folders. `gh` is signed out until `v github` |

Grok Build also reads Claude Code's skills, servers and instructions, so it shows more than its own folder holds.

## Navigation

The sidebar has five sections. Each section's tabs sit above the page. **Settings** is at the foot of the sidebar.

| Section | Key | Tabs |
| --- | --- | --- |
| Home | ⌘1 | none |
| Agents | ⌘2 | Overview, Skills, MCP servers, Instructions, Discover |
| Profiles | ⌘3 | Skill profiles, Server sets, Snapshots |
| Sync | ⌘4 | Between agents, GitHub, Machines, Compare, Library, Manage machines |
| Activity | ⌘5 | Problems, History, Monitoring |

## Driving conventions

- Start from the default fixture unless a file says otherwise. Reseed between features that write.
- Prefer the user's path, a click on a visible control, over `v go`. **Sync → Library** means the sidebar section, then the tab.
- Narrow a tab click with `--in '[data-section-tabs]'` and a sidebar click with `--in 'nav[aria-label=Sidebar]'` when a name repeats.
- A step marked `(native app)` needs `v launch-native`. `(needs SSH)` also needs a disposable host.
- Never point a write at a real home, repository or host.

## Proof and skip reporting

- Capture the action and the resulting state with `v proof <feature>/<name>`.
- For writes, record `v sums` before, after preview, after apply and after Undo.
- CLI proof includes the command, the checked output and the exit code.
- Report a step you could not reach with its route and the missing precondition. Another path does not prove it.

## Feature entry contract

Each file has an H1 title, one paragraph, and exactly these H2 sections in order: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify-nikothine`, `Gotchas`. Name user paths, accessible names, commands and observable results. Leave implementation out. `v check-map` checks the shape, the links and coverage of every tab.

## Features

### Start

- [Onboarding](./onboarding.md) scans on first run and offers a next step.
- [Home](./home.md) states the status, offers the next step and shows problems and agents.

### Agents

- [Agents](./agent-list.md) shows what each agent loads and compares two agents.
- [Skills](./skills.md) shows the list, table, map and maintenance review.
- [Skill page](./skill.md) switches, adds, syncs and deletes one skill.
- [MCP servers](./mcp.md) lists, switches, shares and checks servers.
- [Shared connectors](./gateway.md) pairs with your own gateway and adds its connectors to agents.
- [Instructions](./instructions.md) lists instruction files and tracks token budgets.
- [Discover](./discover.md) finds skills and MCP servers and adds them to several agents.

### Profiles

- [Profiles](./profiles.md) switches sets of skills together and shares them in a file.
- [Server sets](./server-sets.md) saves, applies and shares groups of MCP switches.
- [Snapshots](./setups.md) saves snapshots and applies combined skill, MCP and Library choices per machine.
- [Project setup](./project-setup.md) adds Claude Code instructions to one Git checkout.

### Sync

- [Sync](./sync.md) compares agents, copies between them and remembers deliberate differences.
- [GitHub sync](./github-sync.md) uploads, downloads, resolves conflicts and restores versions.
- [Compare](./compare.md) compares machines over SSH, transfers items and sets up a machine.
- [Library](./library.md) keeps master copies, assigns them to agents and reviews upstream updates.
- [Machines](./machines.md) switches machines, keeps the managed list and shows readings.

### Activity

- [Problems](./repair.md) previews, applies and undoes repairs, or asks an agent.
- [History](./activity.md) shows what changed and offers recovery and Undo.
- [Monitoring](./monitoring.md) checks in the background and runs one approved repair.

### App

- [Updates](./updates.md) updates nikothine from source, identifies builds and reviews installs and rollbacks.
- [Settings](./settings.md) holds appearance, agent updates, file protection and shared sources.
- [Search](./search.md) finds things and actions, with keyboard shortcuts.
- [Menu bar](./menu-bar.md) shows status and switches profiles.
- [CLI](./cli.md) reads, repairs and edits from the terminal.
