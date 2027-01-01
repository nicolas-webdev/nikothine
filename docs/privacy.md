# Privacy

nikothine has no account and sends no telemetry. This page lists everything that leaves your machine, where it goes and when.

Scanning, repairs, usage counts, profiles and the safety check all run locally. The app window itself cannot reach the network, and its logos are bundled.

## At a glance

| Destination | When | What is sent |
| --- | --- | --- |
| GitHub releases | Automatically, at launch and every four hours | A request for the latest release and your nikothine version |
| skills.sh | When you search for skills | Your search words |
| MCP registry | When you search for servers | Your search words |
| GitHub | When you open a skill or check Library sources | The repository and path you asked for |
| Your GitHub repository | After you turn on GitHub sync | The data you chose to sync |
| An MCP server | When you choose **Test connection** | A handshake and that server's token |
| Your agent's provider | When you ask an agent for help | The problem and related file text |
| Your SSH machines | When you connect, or while monitoring is on | Requests and the items you copy |
| Vercel | When you choose the one-click gateway deploy | Your browser opens its deploy page |
| Your gateway | After you connect one | Pairing details and your agents' tool calls |

Like any web request, each of these also reveals your IP address to the receiving service.

## Update checks

The only connection nikothine makes without being asked is the update check. The app checks when it starts and every four hours while it runs. The CLI checks only when you run `nikothine update`.

- **Downloaded builds** fetch `release.json` and its signature from `github.com/nicolas-webdev/nikothine`, which redirects to GitHub's download hosts (`*.githubusercontent.com`). The request carries the header `User-Agent: nikothine/<version>` and no identifier or account.
- Installing an update downloads files from the same place. So does installing or updating nikothine on another machine when this Mac lacks the build for it, such as a Linux helper or the app for a Mac with a different chip.
- **Builds from source** use `git` to ask the repository they were built from for the latest commit. Updating clones it and downloads build dependencies.
- `install.sh` comes from the same GitHub releases and downloads the release files from there.

Updates are installed only when you confirm. See [updates](updates.md).

## Discover

- Searching for skills, or picking a topic, sends the words to `skills.sh`.
- Searching for servers sends the words to `registry.modelcontextprotocol.io`.
- These requests carry no account or cookies. The starting lists in Discover are bundled with the app.
- Pasted server addresses, commands and MCP JSON are read locally and are not sent anywhere.

## Reading from GitHub

Opening a repository or skill in Discover, reviewing an install link, importing into the Library and choosing **Check for updates** for Library sources all read from GitHub. The request names the repository, commit and files.

If `gh` is installed and signed in, nikothine reads through it, so GitHub sees the request as coming from your account. Otherwise it reads anonymously from `api.github.com` and `raw.githubusercontent.com`.

## GitHub sync

Nothing is sent until you turn sync on. After that the app checks your private `nikothine-settings` repository after each scan, which happens about every five minutes while it runs. All requests go through `gh`.

The file `nikothine.json` holds:

| Data | Included | Contents |
| --- | --- | --- |
| Profiles | Always | Name, description and skill names |
| Ignored problems | Always | The kind of problem, its severity, and the agents and skills involved |
| Your skills | Optional, on by default | Every file in each skill and which files are executable |
| Personal instructions | Optional, off by default | Path relative to your home folder and full text |
| MCP list | Optional, off by default | Server names, agents and on or off, under a random ID for this Mac |

Commit messages name up to three changed items. Some changes upload automatically, as described in [sync](sync.md#what-syncs-automatically).

Files that look like they contain credentials are left out. That detection is based on patterns and can miss secrets. MCP addresses, commands and keys are never uploaded. Turning sync off leaves the repository and its history on GitHub.

Uploading a server set writes its name, server names, agents, switch states and target fingerprints to `server-sets.json`, only when you ask.

## Shared rules and skills

Listing files or viewing history reads the repository you named. **Create pull request** creates a branch, commits your edited file and opens a pull request there.

## MCP connection test

Only when you choose **Test connection**, nikothine contacts the built-in address of Figma, Linear, Notion or Zapier. It sends an MCP handshake without credentials and, if the server asks for them, again with the bearer token from the environment variable that server is configured to use. No tools are called. Scanning never contacts your MCP servers.

## Asking an agent

When you ask Claude Code, Codex or Grok Build for a proposal, nikothine starts that agent and the agent sends this to its model provider:

- A description of the problem, with affected skills, agents, file paths and line numbers.
- Which common package managers are installed.
- The text of the affected skill and instruction files: up to about 24 KB of a file you can edit and 6 KB of a managed one, around 160 KB in total.

This text is not filtered for secrets. Codex runs in a read-only sandbox and can still read other files. Grok Build saves the session in its own history.

**Fix with** hands the agent a prompt with the problem description, paths and line numbers but no file text. In that session the agent can read whatever your own settings allow.

## Other machines

Traffic goes directly between your machines over SSH.

- While connected, the other machine sends scan results, usage counts, previews, readings and any file you open to this Mac. Configured MCP addresses and command arguments are not sent.
- A comparison exchanges names, paths and fingerprints. File contents move only for items you preview or copy.
- With monitoring on, this Mac checks each managed machine every five minutes.
- Installing or updating nikothine on a machine copies the program there.

## Gateway

The one-click deploy option, in the app or through `nikothine gateway deploy --cloud`, opens a fixed Vercel address in your browser. The address holds nothing about you or your machine.

Nothing goes to a gateway until you connect one or save an owner key. Requests go only to your gateway's address and carry `User-Agent: nikothine/<version>`.

| When | What is sent |
| --- | --- |
| Connecting | The machine's name (its host name unless you choose one) and whether it runs macOS or Linux |
| Viewing status | The machine token. The app asks while **Shared connectors** is open |
| Requesting access | The agent's ID |
| An agent uses a tool | The tool call and its arguments, which the gateway forwards to the service |
| Signing in, saving an owner key, or opening the pairing or approvals page with a saved key | The owner key |

The gateway keeps an activity log of the latest 500 calls with time, machine, agent, connector, tool, outcome and duration, without arguments or results. Arguments of a call waiting for approval are stored encrypted until it is resolved. OAuth tokens, client secrets and API keys for connected services are stored encrypted in your gateway's storage. Unless you set `GATEWAY_SECRET`, the encryption key is kept in that same storage. For connectors set up through the optional Vercel Connect, Vercel holds the tokens. When you connect a service, the gateway asks that service and its sign-in provider how to sign in, registers itself there as "nikothine gateway" with its own callback address, and later renews access. Removing the service asks the provider to revoke that access where supported. Whoever hosts the gateway processes this traffic.

If you use [Zapier MCP](mcp-servers.md#zapier-mcp), nikothine only writes its public address into your agents' settings. Your agents then talk to Zapier directly, and Zapier handles consent and tool requests.

## Shell startup files

To notice that an agent's folder was moved, nikothine checks variables such as `CODEX_HOME` in its environment and looks for assignments to them in common shell startup files, such as `~/.zshrc`, `~/.bashrc` and `~/.config/fish/config.fish`. It runs nothing from these files and keeps none of their text. Only the name of the variable is shown.

## Programs nikothine starts

A scan runs each installed agent with `--version`. `nikothine verify` runs agents' own inspection commands. Commands you start with **Run in Terminal** run as you. What those programs send is up to them. Links such as documentation or **Manage apps in Zapier** open in your browser only when clicked.

## Files you share

Exported profiles, server sets and app data backups are written only where you put them. Review them before sharing. An install link contains a repository, a folder and a commit.

## What stays on your machine

nikothine keeps its data in `~/Library/Application Support/nikothine` on macOS and `~/.local/share/nikothine` on Linux. Gateway tokens on Linux live in `~/.local/state/nikothine/gateway/`.

- **Usage counts:** skill, agent, project folder, session ID and time. No prompts or other log content.
- **Undo history:** original copies of changed files, readable only by your user. These can include secrets that were in a settings file.
- **App data:** snapshots, server sets, machines and history. See [app data](app-data.md).
- **Gateway tokens:** in a private file. An owner key, if you saved one, is in the macOS Keychain.

To remove this data, quit nikothine and delete the folder. On Linux also delete `~/.local/state/nikothine`. Run `nikothine gateway owner forget` first if you saved an owner key.

## Website

The nikothine website is hosted on GitHub Pages. It has no analytics and loads no files from other sites, so only GitHub sees your visit, under the [GitHub privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). Search runs in your browser. If you pick a light or dark theme, your browser remembers that choice locally.
