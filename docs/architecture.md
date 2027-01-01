# Architecture

How nikothine is put together, the rules that keep changes to agent files safe, and the documentation behind what it assumes about each agent.

## Overview

One Rust engine does the work. The command-line tool and the desktop app are two front ends for it.

| Path | Contents |
| --- | --- |
| `crates/core` | `nikothine-core`: scanning, rules, repairs, sync, SSH helper, updates and the gateway client |
| `crates/cli` | The `nikothine` command |
| `apps/desktop` | The Mac app: React, TypeScript, Vite and Tailwind in `src/`, Tauri 2 in `src-tauri/` |
| `apps/gateway` | The optional self-hosted MCP gateway |
| `apps/site` | The website on GitHub Pages, which renders the pages in `docs/` |
| `scripts` | Checks, the installer, release tooling and live acceptance tests |
| `.github` | CI, release and website workflows, issue forms, Dependabot |
| `assets` | Icon, menu bar marks, brand files and screenshots |

## The engine

| Module in `crates/core/src` | Job |
| --- | --- |
| `scan.rs`, `agents/` | Find agents and decide which copy of each skill they load |
| `rules/` | Findings for one skill in one agent |
| `audit.rs` | Pattern checks for risky text in a skill |
| `instructions/` | Instruction files in reading order, and their problems |
| `usage/` | Skill use counted from agent logs |
| `mcp.rs`, `mcp/` | MCP registrations and the connection check |
| `origin.rs`, `installer.rs` | Where a skill came from and who manages it |
| `repair/` | Every write to an agent's files |
| `ask/` | Proposals from an agent |
| `profiles/` | Skill profiles and setup files |
| `cloud/` | Discover, GitHub sync, Library, shared sources and direct transfers |
| `machine/` | The request set shared by the app and the SSH helper, monitoring and updates |
| `gateway/` | The client side of the gateway |
| `verify.rs` | Comparison with what agents report themselves |
| `store.rs`, `app_data.rs`, `intent.rs` | nikothine's own data |

`scan` is read-only. The only processes it starts are agent version checks.

## Data model

The types are in `crates/core/src/model.rs`.

- An `Agent` has `roots`, the folders it reads, in reading order. Each has a `Scope`: bundled, user, account or plugin.
- A `SkillCopy` is one folder on disk. Its id is the resolved path, so two links to one folder are one copy. It has a hash, a parsed manifest, an `Owner` and an `Origin`.
- A `Skill` has one `Cell` per agent. A cell holds every `Entry` the agent finds for that name, a `Colour` and a `Switch`.
- An `Entry` is `Loaded` or `Off` with a reason (shadowed, disabled, excluded, hidden folder, broken link, unreadable) and carries its findings.

The colour of a cell comes from its best entry.

| Colour | Meaning |
| --- | --- |
| Green | Loaded, with no findings |
| Amber | Loaded, and a finding limits it |
| Red | Loaded, and a finding blocks it |
| Gray | Off, or not present |

## Rules

A rule reads a skill and an agent's traits. When in doubt it stays amber or says nothing. Rules cover a missing description, oversized frontmatter or files, ignored fields such as `context: fork` or `disable-model-invocation`, placeholders the agent does not fill in, a missing MCP server, a missing related skill, a missing command in `allowed-tools`, paths that belong to another agent, and a `compatibility` field that leaves the agent out.

A fact that touches every skill in an agent is a note on the agent, not a finding on each skill. Instruction checks cover text loaded twice, imports that are not followed, files that only point elsewhere, size limits, copies that differ from their source, and differing `CLAUDE.md` and `AGENTS.md` files. Instruction reports hold paths, sizes and findings, never the text.

## Changes and undo

All edits to agent files go through `crates/core/src/repair/`, and `repair/change.rs` applies them.

1. A change is a list of edits with a stamp. The user previews it. Only a reversible switch of one skill skips the preview.
2. Applying refuses a stale stamp, so a file edited after the preview stops the change.
3. Originals are saved in a private folder. A change that fails halfway is put back.
4. After a skill change, nikothine scans again and reverts when the agent would not do what was asked.
5. Undo refuses when a file was edited since.

Each repair has a mode: `Automatic` takes nothing away that works, `Review` needs a look first, and `ByYou` is a command the user runs. Commands run only after a click, in a visible terminal. Settings edits keep the rest of the file, comments included.

### Ownership

Each installed copy has one owner. nikothine does not move or delete skills owned by an installer, `npx skills`, a plugin, an agent or a claude.ai account, and never copies files into a plugin.

Files whose real path is in the Nix store, the Guix store or a Homebrew Cellar or Caskroom belong to that package manager. Other links, such as those made by GNU Stow, and copies made by chezmoi stay editable.

An optional `managed.json` in nikothine's data folder names what another tool manages. Every field is optional:

```json
{
  "paths": ["~/my-kit", "~/.codex/AGENTS.md"],
  "skills": ["deploy-checklist"],
  "marker": ".managed-by-my-kit"
}
```

`paths` are files and folders, absolute, starting with `~/` or relative to the home folder. A listed link covers its target too. `skills` are skill names, matched without regard to case against the folder name and reserved even before the skill is installed. `marker` is the name of a file that the tool leaves in each skill folder it installs. Copies nikothine makes leave that file out. Managed files are not edited and stay out of sync. While `managed.json` cannot be read, nikothine changes nothing.

### Proposals

`ask/` sends a problem and excerpts of the affected files to an agent and reads a JSON answer. The agent gets no settings and no write access. `repair/proposal.rs` validates each step locally and drops what it cannot do.

| Agent | How it runs | Limit |
| --- | --- | --- |
| Claude Code | `claude -p --safe-mode --tools ""`, no settings, MCP servers or saved session | No tools |
| Codex | `codex exec --sandbox read-only --ephemeral`, no user config | Read-only sandbox. It can still read files |
| Grok Build | `grok --prompt-file --sandbox read-only` with only its task list tool | Refuses what needs approval. Its hooks run and it saves the session |

OpenCode, Antigravity and fx have no known way to answer once without a saved session or the right to act.

## The desktop app

The webview has no direct file or shell access. It calls named commands, declared in `src-tauri/build.rs`, registered in `src-tauri/src/main.rs` and allowed in `src-tauri/capabilities/main.json`. Commands take identifiers and stamps, not arbitrary paths or shell text.

`apps/desktop/src/types.ts` is generated from the Rust types. Regenerate it with `UPDATE_TYPES=1 cargo test -p nikothine-desktop`. `nav.ts` defines navigation. Durable frontend data goes through `storage.ts`, described in [app data](app-data.md). Interface rules are in [design](design.md).

## Other machines

The app uses one fixed set of requests from `machine/mod.rs`, directly on this Mac and over an SSH pipe elsewhere. The hidden `nikothine machine` command answers on the other end, so there is no listener to install. Undo data stays on the machine that changed.

- Every request names the selection it was made for. A late request cannot land on another machine.
- A change without a reply is never replayed.
- The helper keeps configuration lines out of previews and never sends configured MCP addresses or command arguments.
- Both ends refuse GitHub sync over SSH.

For a comparison, a separate read-only connection supplies the source inventory, which holds no file text. Only a selected item travels. The destination validates paths, ownership and content, checks the stamp and verifies the result.

## Sync and storage

GitHub sync goes through the user's `gh`, so nikothine holds no GitHub key. It compares both sides with hashes from the last sync and refuses public repositories. Incoming data is validated like a file from a stranger. The Library keeps master copies on this Mac and writes reviewed copies to each agent's own location.

nikothine's data lives in `~/Library/Application Support/nikothine` on macOS and `~/.local/share/nikothine` on Linux. `XDG_DATA_HOME` is ignored so that SSH sessions and login shells find the same data. Data that an earlier version left in the macOS location on Linux moves there in one rename, or stays in use where it is if it cannot move. Removed folders go to `~/.Trash` on macOS and to the freedesktop.org trash in `~/.local/share/Trash` on Linux.

| File | Holds |
| --- | --- |
| `changes/` | Receipts and original files for undo |
| `usage.sqlite` | Skill, agent, project folder, session and time of each use |
| `profiles.json`, `ignored.json`, `protected-files.json` | Profiles, ignored problems, file protection |
| `library-index.json`, `library-*.json`, `skill-sources.json` | Library masters and recorded sources |
| `cloud.json`, `inventory-id.json` | GitHub sync state |
| `skill-intent.json` | Kept differences shared with the CLI, without names or paths |
| `app-data.json` | Desktop app data |
| `managed.json` | Optional list of files and skills that another tool manages |
| `gateway/` | Gateway tokens. On Linux, `~/.local/state/nikothine/gateway/`. Owner keys are in the login Keychain on macOS |

Agent secrets stay out of logs and the database. The exceptions are private undo copies and the gateway's own credentials. See [privacy](privacy.md).

## Gateway

`apps/gateway` is a separate service. Each machine pairs in the browser, and each agent reaches it through `nikothine gateway serve`. Client and upstream credentials are separate, following [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization). The gateway runs MCP OAuth with upstream servers itself and stores their tokens encrypted. The protocol is in the [gateway contract](../apps/gateway/CONTRACT.md).

## Agent rules and sources

These tables record what the engine assumes and where each assumption comes from. "Measured" means observed by running the agent in December 2026. Grok Build's guide ships with it under `~/.grok/docs/user-guide/`. When an agent changes its behavior, update the code and this section together.

### Skills

Implemented in `crates/core/src/agents/`.

| Agent | User skill folders | When names collide | Its own report |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/skills`, its `synced` folder, enabled plugins | Enterprise, then user, then project. Plugin skills carry a prefix. ([docs](https://code.claude.com/docs/en/skills)) | Plugins only: `claude plugin list --json` |
| Codex | `~/.agents/skills`, `~/.codex/skills`, plugins, bundled | Both stay listed. A folder reached twice counts once. ([docs](https://developers.openai.com/codex/skills), and measured) | `codex debug prompt-input` |
| Grok Build | `skills` in `~/.grok`, `~/.agents`, `~/.claude` and `~/.cursor`, then `[skills] paths`, bundled, plugins | First in that order wins, but only between skills whose name equals their folder's name. In a plugin, the folder's name decides. A plugin skill whose name is taken stays available as `plugin:name` (`~/.grok/docs/user-guide/08-skills.md`, and measured) | `grok inspect --json` |
| OpenCode | Bundled, `~/.claude/skills`, `~/.agents/skills`, `~/.config/opencode/skills`, then `skills` entries in its config. Plugins add more | Last in that order wins. The docs do not say where plugins rank. ([docs](https://opencode.ai/docs/skills)) | `opencode api get /api/skill`, while its server runs |
| Antigravity | `~/.gemini/config/skills`, `~/.agents/skills`, bundled. Its CLI also reads `~/.gemini/antigravity-cli/skills` and `~/.gemini/skills` | The CLI's own two folders win, then the first in that order. Plugin skills carry a prefix. ([docs](https://antigravity.google/docs/customization-discovery)) | Plugins only: `agy plugin list --json` |
| fx | `~/.fx/skills` and `~/.agents/skills` (measured in fx 0.0.21; `fx.sh/docs` listed older cross-agent folders) | All stay listed. Typing `$name` loads none of them until you pick one. ([docs](https://fx.sh/docs/capabilities/skills)) | Only skills that fail to load: `fx doctor skills --json`. `nikothine verify` does not use it |

### Skill switches

| Agent | Setting for one skill | Source |
| --- | --- | --- |
| Claude Code | `skillOverrides` in `~/.claude/settings.json`. Not for plugin skills, and account skills are turned off on claude.ai | [Docs](https://code.claude.com/docs/en/skills) |
| Codex | `[[skills.config]]` with `name` and `enabled`, also for plugin and bundled skills. The last one wins | Measured in 0.180 |
| Grok Build | `[skills] disabled`, also for plugin skills | Measured in 2.0.25 |
| OpenCode | A `permissions` rule. The last match wins | [Docs](https://opencode.ai/docs/skills) and a live session |
| Antigravity | `exclude` in `~/.gemini/config/skills.json`, by folder name. Not for plugin skills or the two folders of its CLI | [Docs](https://antigravity.google/docs/customization-discovery) |
| fx | None | [Docs](https://fx.sh/docs/capabilities/skills) |

fx follows no links in its own folder, so it gets copies.

### Skill usage

| Agent | Source | Label |
| --- | --- | --- |
| Claude Code | `Skill` tool calls, and typed `/name` commands counted apart | Exact |
| OpenCode | `skill` tool calls in its database | Exact |
| Codex, Grok Build, fx | Sessions with a tool call that reads `<name>/SKILL.md`. A call naming more than five skills is treated as a search | Inferred |
| Antigravity | Its logs use a binary format that is not decoded | Unknown |

### Instructions

Implemented in `crates/core/src/instructions/sources.rs`.

| Agent | For every project | In a project | Limit | Its own report |
| --- | --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` with its imports, `~/.claude/rules/` | `CLAUDE.md`, or `AGENTS.md` when there is none. ([docs](https://code.claude.com/docs/en/memory)) | 4 MiB per file | Only inside a session: `/context all` |
| Codex | `~/.codex/AGENTS.override.md`, or else `~/.codex/AGENTS.md` | The same two names, one file per folder, from the root of the repository down. ([docs](https://developers.openai.com/codex/guides/agents-md)) | 32 KiB for all project files together. The global file does not count. Measured | `codex debug prompt-input`, with the full text |
| Grok Build | `~/.grok/AGENTS.md`, plus the files and rules of Claude Code and the rules in `~/.cursor/rules`, without imports | Every `AGENTS.md` and `CLAUDE.md`, once you trust the folder (`~/.grok/docs/user-guide/12-project-rules.md`) | None | `grok inspect --json` |
| OpenCode | `~/.config/opencode/AGENTS.md`, or else `~/.claude/CLAUDE.md` without its imports. Then `instructions` in its config | In each folder up to your home folder `AGENTS.md`, or else `CLAUDE.md`. The nearest folder comes first. ([docs](https://opencode.ai/docs/instructions)) | Not found | None found |
| Antigravity | `AGENTS.md` and `GEMINI.md` in `~/.gemini` and `~/.gemini/config`, and `~/.gemini/config/rules/` | The same two names, and `.agents/rules/`. ([docs](https://antigravity.google/docs/rules)) | 24,000 bytes per file, 20,000 tokens in total. It includes a file written as `@[label](path)`, and not one written as `@path` | Only inside the app or a session |
| fx | `~/.fx/AGENTS.md` | `AGENTS.md`. ([docs](https://fx.sh/docs/configure-fx/project-instructions)) | 64 KiB per file, 128 KiB in total | None found |

### MCP servers

Implemented in `crates/core/src/mcp.rs` and `repair/server.rs`. Formats were observed from each agent's `mcp add`.

| Agent | File | Switch | Source |
| --- | --- | --- | --- |
| Claude Code | `~/.claude.json` | Read only | Measured in 2.1.358 |
| Codex | `~/.codex/config.toml` | `mcp_servers.<name>.enabled` | [Docs](https://developers.openai.com/codex/mcp/) |
| Grok Build | `~/.grok/config.toml`, plus Claude Code's file and legacy files in `~/.cursor` | `enabled` and `disabled_mcp_servers` | Measured in 2.0.25 with `mcp enable`, `mcp disable` and `mcp list --json`; `07-mcp-servers.md` in Grok Build's guide |
| OpenCode | `~/.config/opencode/opencode.json` or `.jsonc` | `mcp.servers.<name>.disabled`. Older flat entries are read only | [Docs](https://opencode.ai/docs/mcp-servers/) |
| Antigravity | `~/.gemini/config/mcp_config.json` | Read only | Measured in 1.6.4 |
| fx | `~/.fx/mcp.json` | Read only | Measured in 0.0.21 |

Grok Build's `inspect` shows inherited Claude Code servers that `mcp list` omits. Plugin registrations are read only.

### Public MCP endpoints

Only these built-in addresses can be registered across machines or checked with **Test connection**. A peer names the service and never supplies an address.

| Service | Address | Source |
| --- | --- | --- |
| Figma | `https://mcp.figma.com/mcp` | [Figma](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/) |
| Notion | `https://mcp.notion.com/mcp` | [Notion](https://developers.notion.com/guides/mcp/get-started-with-mcp) |
| Linear | `https://mcp.linear.app/mcp` | [Linear](https://linear.app/docs/mcp) |
| Zapier | `https://mcp.zapier.com/api/v1/connect` | [Zapier connections](https://docs.zapier.com/mcp/overview/how-connections-work), [multi-client servers](https://docs.zapier.com/mcp/overview/how-servers-work), [Antigravity sign-in](https://docs.zapier.com/mcp/get-started/connect/antigravity) |

Sources for read-only inspection of other agents are in [agent inspection](agent-inspection.md).

## Known limits

- Claude Code, Antigravity and fx have no known command that lists every skill they load. Outside a session, only Codex and Grok Build report their instruction files.
- Claude Code's `skillOverrides` and Antigravity's `exclude` follow the documentation.
- How OpenCode and Antigravity treat unreadable frontmatter is unknown. The scan says they load it.
- An OpenCode plugin is a program and can register skills under any name. `verify` shows when one differs.
- The MCP list leaves out servers that no settings file or plugin with skills declares, such as claude.ai account connectors. The missing-server rule therefore says nothing about Claude Code.
- Grok Build's logs hold no time or project. Its counts use the log's modification time.
- Patterns and web addresses in OpenCode's `instructions` setting and extra rule folders in Antigravity's `rules.json` are not read.
- Discover uses the unversioned search address of skills.sh, which can change without notice.

## Testing

`scripts/check.sh` runs the offline checks. Tests build made-up home folders, so there are no shared fixtures. `scripts/live/` runs acceptance tests against real agents, SSH hosts and GitHub. See [contributing](../CONTRIBUTING.md) and [releasing](releasing.md).
