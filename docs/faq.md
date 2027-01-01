# Frequently asked questions

Short answers about what nikothine does, what it changes and where it runs.

## What is nikothine?

A free and open source Mac app and command-line tool that shows the skills, MCP servers and instructions each of your coding agents loads. You can repair problems, add tools to several agents at once and keep machines in sync.

## Which agents are supported?

Claude Code, Codex, Grok Build, OpenCode, Antigravity and fx. Gemini CLI and GitHub Copilot CLI can be inspected read-only. See [supported agents](guide.md#supported-agents) for what works in each.

## Does it run on Windows, Linux or Intel Macs?

The desktop app runs on macOS 13 or later, on Apple silicon or Intel. Linux on arm64 and x64 gets the command-line tool and can be managed from a Mac over SSH. There is no Windows build.

## Do I need an account?

No. nikothine has no account and no telemetry. Optional features use accounts you already have, such as GitHub for sync.

## What data leaves my machine?

By default, only an update check to GitHub. Other connections happen when you use a feature that needs them. [Privacy](privacy.md) lists each one.

## Will nikothine change my files without asking?

No. Scanning only reads, and changes are previewed first. Turning a single skill on or off applies at once and can be reversed. After you turn on GitHub sync, some low-risk changes [sync automatically](sync.md#what-syncs-automatically).

## Can I undo a change?

Yes. Use **Undo** right after the change, or later in **Activity → History**. Commands run in Terminal and work an agent does in its own session cannot be undone by nikothine.

## Why can't I edit or delete some skills?

They belong to a plugin, an installer, an agent or your claude.ai account. Their owner would overwrite local edits, so nikothine leaves them alone and tells you where to change them.

## Why does an agent have skills I never installed for it?

Several agents read shared folders such as `~/.agents/skills`, and Grok Build and OpenCode also read Claude Code's skills. The agent's page lists every folder it reads.

## Does nikothine store my API keys?

No. It shows the names of keys an MCP server needs, never their values, and does not copy them. The optional gateway keeps app credentials in your own deployment.

## Is the safety check a guarantee?

No. It looks for known risky patterns. Read a skill before you trust it.

## Do I need the gateway?

No. Shared connectors are optional. You can use the ready-made [Zapier MCP](mcp-servers.md#zapier-mcp), which needs no hosting, or host the [gateway](gateway.md) yourself with Docker, on your own server or through a one-click cloud deploy. nikothine runs no hosted gateway.

## How do I move my setup to a new Mac?

Use [GitHub sync](sync.md#sync-macs-through-github) for profiles and your own skills, or [copy directly over SSH](machines.md#set-up-a-machine). Sign in to your agents and services on the new Mac yourself.

## Does it manage project-level skills or hooks?

Not generally. nikothine manages your user-level setup. You can view a project's instructions and add [Claude Code instructions to one checkout](profiles.md#project-setup). Hooks, subagents and model providers are out of scope.

## Does it work offline?

Yes, for everything on your machine. Discover, GitHub sync, updates and the gateway need a connection.

## Why does macOS warn me when I open it?

The Mac build is not notarized by Apple. See [first launch](getting-started.md#first-launch-from-a-manual-download), or use the install script, which avoids the warning.

## How do updates work?

Downloaded builds update from signed GitHub releases and can be rolled back. See [updates](updates.md).

## Is nikothine free?

Yes. nikothine is free and open source under the [MIT license](../LICENSE). You can use, change and share it, including for commercial work, as long as you keep the license notice. The source is on [GitHub](https://github.com/nicolas-webdev/nikothine).

## How do I get help or report a bug?

Start with [troubleshooting](troubleshooting.md), then [open an issue](https://github.com/nicolas-webdev/nikothine/issues/new/choose).
