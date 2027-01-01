# Changelog

Notable changes to nikothine. The app, the command-line tool and the gateway share one version.

English · [日本語](CHANGELOG.ja.md)

## [Unreleased]

## [1.1.1] - 2027-01-01

This is the first downloadable version with Japanese support. Version 1.1.0 was tagged but never published.

### Added

- Use the macOS app in Japanese. Choose Follow macOS, English or 日本語 at first launch or in Settings → Appearance. The choice stays on this Mac.
- Menus, notifications, search, change previews and repair explanations follow the display language. Agent settings, commands and file contents stay as they are.
- The gateway dashboard, [website](https://nicolas-webdev.github.io/nikothine/ja/), [documentation](https://nicolas-webdev.github.io/nikothine/ja/docs) and GitHub README are available in Japanese.

### Fixed

- Confirming or canceling text conversion with a Japanese input method no longer saves a profile early or clears a search.
- The machine inspector’s close button stays accessible when you scroll in a small window.
- Deploying the gateway to Vercel no longer fails on repository files that Vercel leaves out of the upload.

## [1.0.0] - 2027-01-01

The first public release of nikothine, free and open source under the MIT license.

### See your setup

- Shows the skills, MCP servers and instruction files that Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx load, and why something is off or limited.
- Read-only inspection of Gemini CLI and GitHub Copilot CLI.
- Usage counts per skill, instruction token estimates and maintenance suggestions.
- Search across screens, skills, servers and problems with ⌘K.

### Change it safely

- Find skills and MCP servers, review them and add them to several agents at once.
- Turn skills on or off per agent, and copy, move or delete them.
- Repair broken links, drifting copies and other known problems, or ask an agent to propose a fix.
- Changes are previewed before they apply and can be undone from History.
- File protection keeps chosen files out of reach. Model choices and update channels stay with each agent.

### Profiles and sync

- Skill profiles, MCP server sets and snapshots of a whole setup.
- Sync between agents, through a private GitHub repository, or directly between machines over SSH.
- Compare machines, set up a new one from an existing one and keep master copies in Library.
- Background monitoring and a menu bar item with quick profile switching.

### Shared connectors

- Connect your apps once and use them from every agent, either with Zapier MCP or with a gateway you host yourself.
- Run the gateway with Docker or Node.js, or deploy it in one click. The only setting is a password.
- Sign in to popular MCP services directly from the gateway dashboard, or add any remote MCP server.
- Built-in connectors for GitHub, Slack, Gmail, Google Drive and Google Calendar.
- Per-agent permissions, resource limits, approvals, activity history and instant revocation.
- Apps without nikothine connect through one MCP address with OAuth.

### Install and update

- Downloads for macOS 13 or later on Apple silicon and Intel Macs, and a command-line tool for macOS and Linux.
- `install.sh` installs everything in one step.
- Updates come from signed releases and can be rolled back.
- Full documentation at [nicolas-webdev.github.io/nikothine/docs](https://nicolas-webdev.github.io/nikothine/docs).
