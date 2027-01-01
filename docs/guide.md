# Guide

A tour of the nikothine app: where things are, which agents it supports, how changes and undo work, and the everyday tools such as instructions, search and settings.

## Find your way

The sidebar has five sections. The tabs of the open section sit above the page, and **Settings** is at the bottom.

| Section | Tabs | Read more |
| --- | --- | --- |
| **Home** | Status, the next step and your agents | [Getting started](getting-started.md#open-the-app) |
| **Agents** | Overview, Skills, MCP servers, Shared connectors, Instructions, Discover | [Skills](skills.md), [MCP servers](mcp-servers.md), [Gateway](gateway.md) |
| **Profiles** | Skill profiles, Server sets, Snapshots | [Profiles](profiles.md) |
| **Sync** | Between agents, GitHub, Machines, Compare, Library, Manage machines | [Sync](sync.md), [Machines](machines.md) |
| **Activity** | Problems, History, Monitoring | [Repair](repair.md) |

**Activity** shows the number of open problems and **Sync** the number of GitHub items waiting for you. The machine name at the top of the sidebar switches to [another machine](machines.md).

## Supported agents

| Agent | Skills on or off | MCP servers on or off | Skill usage | Repair proposals |
| --- | --- | --- | --- | --- |
| Claude Code | Yes, except plugin and claude.ai skills | No | Exact | Yes |
| Codex | Yes | Yes | Inferred | Yes |
| Grok Build | Yes | Yes | Inferred | Yes |
| OpenCode | Yes | Yes, in the current settings format | Exact | No |
| Antigravity | Yes, except plugin skills and its CLI-only folders | No | Unknown | No |
| fx | No, fx has no switch | No | Inferred | No |

For all six, nikothine reads skills, MCP servers and instructions, and can add skills and MCP servers. For Gemini CLI and GitHub Copilot CLI, the app offers read-only inspection of their settings files and selected model. Other agents it notices are listed as unsupported.

Some agents read each other's folders. Grok Build and OpenCode also read Claude Code's skills, and Grok Build reads Claude Code's MCP servers, so a change for one agent can affect another. Previews tell you when that happens.

## How changes work

- Scanning only reads.
- Before a change, nikothine shows which files it will edit. If a file changes after the preview, the change stops.
- Turning a single skill on or off applies at once. One more click reverses it.
- Right after a change, **Undo** appears at the bottom of the window. Later you find it in [**Activity → History**](repair.md#undo-a-change).
- Files owned by a plugin, an installer, an agent or your claude.ai account are left to their owner.
- Commands run only when you click, in a Terminal window you can see. nikothine cannot undo those.
- Start a new agent session to pick up changes.

## Inspect your agents

**Agents → Overview** lists each agent with its version, loaded skills, MCP servers, instruction size and open problems. Open an agent to see its problems, its folders in reading order and what your other agents could give it.

**Compare loaded setups** puts two agents side by side. Choose a project to include its instructions and settings. Gemini CLI and GitHub Copilot CLI are listed on the same page under **Other local agents**. Details are in [agent inspection](agent-inspection.md).

If you use T3 Code or Orca, search for either name to see how that app uses the agents underneath. A data folder alone does not prove the app is installed. Custom config folders and app-specific overrides stay in the app that owns them.

## Review instructions

**Agents → Instructions** shows the files each agent reads before you type, such as `AGENTS.md` and `CLAUDE.md`, in reading order.

- Switch between **By agent** and **By file**. Shared, imported, linked and disabled files are marked.
- In **By agent**, open a file to read or copy its text.
- Choose **Choose a project…** to include one project's files.
- Choose **Set budget** for an agent to get a warning when its instructions grow past a number of tokens. A budget only warns.

Token counts are estimates of about one token per four bytes. This screen does not edit files. To give several agents the same rules, use [shared instructions in the Library](sync.md#library). For one checkout, use [Project setup](profiles.md#project-setup).

In a terminal, run `nikothine instructions` or `nikothine instructions ~/code/project`.

## Search and shortcuts

Press ⌘K to find screens, skills, servers, problems, agents and actions. The last rows search [Discover](skills.md#find-and-install-a-skill) for the same words.

| Keys | Action |
| --- | --- |
| ⌘K | Search or run an action |
| ⌘1 to ⌘5 | Home, Agents, Profiles, Sync, Activity |
| ⌘[ and ⌘] | Back and forward |
| ⌘R | Read every agent folder again |
| ⌘B | Show or hide the sidebar |
| ⌘, | Open Settings |
| `?` | List all shortcuts |
| Esc | Close a dialog or clear the search |

## Menu bar

The menu bar icon shows the state of the selected machine and the number of open problems. A dot means nothing is wrong, a triangle that something is limited and a square that something is blocked. The count refreshes every five minutes and when you return to the window.

From the menu you can open problems, read again, [switch skill profiles](profiles.md#switch-from-the-menu-bar) and check for updates. Closing the window keeps nikothine running. Choose **Quit nikothine** or press ⌘Q to stop it. The **Help** menu links to these docs and to issue reporting.

## Settings

| Section | What it does |
| --- | --- |
| **App updates** | Update or roll back nikothine. See [updates](updates.md) |
| **Appearance** | Follow macOS, Light or Dark |
| **Display language** | Under **Settings → Appearance**. Choose Follow macOS, English or 日本語. This preference stays on this Mac |
| **Command-line tools** | Shows each agent's version and prepares its update command. Grok Build and fx can also switch release channels. Commands run in Terminal and cannot be undone |
| **File protection** | Under **Command-line tools**. Pick settings and instruction files that nikothine must never write. Undo and the agents themselves still can |
| **Sync with GitHub** | Opens [GitHub sync](sync.md#sync-macs-through-github) |
| **Shared rules and skills** | [Propose a change](sync.md#propose-a-change-to-shared-rules) to a team repository |
| **About** | Version, and links to the website, docs, changelog, issue reporting and the license |

Agent model choices, sign-ins and update channels remain under each agent's control.

## Back up app data

Snapshots, server sets, Library assignments, machines, kept differences, history, token budgets and monitoring settings are stored in `~/Library/Application Support/nikothine/app-data.json`.

```sh
nikothine data export -o ~/nikothine-backup.json
nikothine data import ~/nikothine-backup.json           # preview
nikothine data import ~/nikothine-backup.json --apply
```

Profiles, Library master copies and undo history are separate files in the same folder. To back up everything, quit nikothine and copy that folder. Keep backups private. See [app data](app-data.md) for details.
