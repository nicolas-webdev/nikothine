<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
  <img src="assets/brand/logo.svg" alt="nikothine" width="320">
</picture>

**One home for every coding agent's setup**

English · [日本語](README.ja.md)

[![Latest release](https://img.shields.io/github/v/release/nicolas-webdev/nikothine?color=1a7a51&label=release)](https://github.com/nicolas-webdev/nikothine/releases/latest)
![macOS 13+ on Apple silicon or Intel](https://img.shields.io/badge/macOS-13%2B-17191a)
![Linux CLI](https://img.shields.io/badge/Linux-CLI-17191a)
[![CI](https://github.com/nicolas-webdev/nikothine/actions/workflows/ci.yml/badge.svg)](https://github.com/nicolas-webdev/nikothine/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-website-1a7a51)](https://nicolas-webdev.github.io/nikothine/docs)
[![License: MIT](https://img.shields.io/badge/license-MIT-17191a)](LICENSE)

[Website](https://nicolas-webdev.github.io/nikothine) · [Download](https://github.com/nicolas-webdev/nikothine/releases/latest) · [Docs](https://nicolas-webdev.github.io/nikothine/docs) · [Changelog](CHANGELOG.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/home-dark.png">
  <img src="assets/screenshots/home.png" alt="The Home screen of nikothine, showing status and a card for each agent">
</picture>

See, fix and sync the skills, MCP servers and instructions of Claude Code, Codex, Grok Build, OpenCode and more, on every machine you use. nikothine is free and open source.

## Install

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh
```

This installs the app and the `nikothine` command on macOS 13 or later with Apple silicon or Intel, and the command on Linux (arm64 and x64). You can also download the disk image for [Apple silicon](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.dmg) or [Intel](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.dmg). The [setup guide](docs/getting-started.md) covers manual installs, first launch and building from source.

## Why nikothine

Each coding agent keeps its own skills, servers and rules, in its own folders and formats. Copies drift, links break, and it is hard to tell what any one agent actually loads.

- **See what really loads.** nikothine follows each agent's own loading rules and gives a reason when something is off or limited.
- **Change with confidence.** See what an edit will do before it happens, and undo it later.
- **Stay local.** No account and no telemetry. [See what leaves your machine](docs/privacy.md).

## Features

### Know your skills and servers

Every skill in every agent, where each copy came from and how often it is used. Turn skills on or off, share them between agents and clean up duplicates. [Skills](docs/skills.md) · [MCP servers](docs/mcp-servers.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/skills-dark.png">
  <img src="assets/screenshots/skills.png" alt="The Skills screen listing skills across agents">
</picture>

### Fix what is broken

Find broken links, drifting copies and instructions an agent never reads. Apply a reviewed repair, or ask one of your agents to propose one. [Repair](docs/repair.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/repair-dark.png">
  <img src="assets/screenshots/repair.png" alt="A problem in nikothine with its suggested repair">
</picture>

### Add tools once

Search skills.sh and the official MCP registry, review the contents and install into several agents in one step. [Discover](docs/skills.md#find-and-install-a-skill)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/discover-dark.png">
  <img src="assets/screenshots/discover.png" alt="The Discover screen for finding new skills">
</picture>

### Switch setups with profiles

Group skills and MCP servers for a kind of work, switch between groups and share them as a file. [Profiles](docs/profiles.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/profiles-dark.png">
  <img src="assets/screenshots/profiles.png" alt="The Profiles screen">
</picture>

### Keep agents and machines in sync

Line up agents on one Mac, sync Macs through a private GitHub repository, or manage other machines over SSH. [Sync](docs/sync.md) · [Machines](docs/machines.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/sync-dark.png">
  <img src="assets/screenshots/sync.png" alt="GitHub sync in nikothine, listing the changes to upload and download between this Mac and GitHub">
</picture>

## Supported agents

| Agent | Inspect setup | Switch skills | Add MCP servers | Switch MCP servers |
| --- | :---: | :---: | :---: | :---: |
| Claude Code | ✓ | ✓ | ✓ | |
| Codex | ✓ | ✓ | ✓ | ✓ |
| Grok Build | ✓ | ✓ | ✓ | ✓ |
| OpenCode | ✓ | ✓ | ✓ | ✓ |
| Antigravity | ✓ | ✓ | ✓ | |
| fx | ✓ | | ✓ | |

Gemini CLI and GitHub Copilot CLI are available for read-only inspection. [Details and exceptions](docs/guide.md#supported-agents)

## Command line

```sh
nikothine scan                          # what each agent loads
nikothine fix                           # problems with a known repair
nikothine add my-skill codex --apply    # share a skill with another agent
nikothine profile only Focus claude     # preview switching to a profile
nikothine undo                          # list changes you can take back
```

[Full reference](docs/cli.md)

## Shared connectors

Connect your apps once and use them from every agent. There are two ways to do it, both optional and both under **Agents → Shared connectors** in the app.

- **[Zapier MCP](docs/mcp-servers.md#zapier-mcp)** is ready-made and needs no hosting. nikothine adds it to the agents you choose.
- **A [self-hosted gateway](docs/gateway.md)** runs on your own server with Docker or Node.js, or through a one-click cloud deploy. It gives each agent its own permissions and approvals.

For the gateway, choose a password, sign in and connect your services. Then paste `<your gateway>/mcp` into Claude, ChatGPT, Grok Build or any MCP client, or run `nikothine gateway connect <url>`. [Docker and Node.js setup](docs/gateway.md#on-your-own-server), or the one-click deploy:

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dashboard-dark.png">
  <img src="assets/screenshots/dashboard.png" alt="The gateway dashboard">
</picture>

## Documentation

| Start | Your setup | Across machines | Reference |
| --- | --- | --- | --- |
| [Getting started](docs/getting-started.md) | [Skills](docs/skills.md) | [Sync](docs/sync.md) | [Command line](docs/cli.md) |
| [Guide](docs/guide.md) | [MCP servers](docs/mcp-servers.md) | [Machines](docs/machines.md) | [Updates](docs/updates.md) |
| [FAQ](docs/faq.md) | [Profiles](docs/profiles.md) | [Gateway](docs/gateway.md) | [Privacy](docs/privacy.md) |
| [Troubleshooting](docs/troubleshooting.md) | [Repair](docs/repair.md) | | |

## Contributing

Bug reports, ideas and pull requests are welcome. Read the [contributing guide](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). For help, see [support](SUPPORT.md). Report vulnerabilities privately as described in the [security policy](SECURITY.md).

If nikothine is useful to you, [star it on GitHub](https://github.com/nicolas-webdev/nikothine).

## License

nikothine is free and open source under the [MIT license](LICENSE).

## Trademarks

nikothine is an independent project. It is not affiliated with or endorsed by the makers of the agents and services it works with. Their names and logos are trademarks of their respective owners. See [third-party notices](THIRD_PARTY_NOTICES.md).
