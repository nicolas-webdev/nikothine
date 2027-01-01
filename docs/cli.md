# Command-line reference

Every command and option of the `nikothine` command-line tool, taken from its built-in help.

## Basics

```sh
nikothine <command> [options]
nikothine <command> --help
nikothine --version
```

Install it with the [installer](getting-started.md#install). `--version` prints the version, commit and build date.

- Commands with `--apply` only show a preview without it. `--apply` works out the change again when it runs.
- `on`, `off`, `undo <id>`, `profile save`, `profile delete` and `update` act immediately.
- Where `--json` prints a preview, it cannot be combined with `--apply`.
- Changes respect [file protection](guide.md#settings) and appear in the app's history.
- Exit status is 0 on success, 1 on an error and 2 on invalid usage, unless noted.

### Agent names

| Name | Agent |
| --- | --- |
| `claude` | Claude Code |
| `codex` | Codex |
| `grok` | Grok Build |
| `opencode` | OpenCode |
| `agy` | Antigravity |
| `fx` | fx |

## All commands

| Command | Description |
| --- | --- |
| [`scan`](#nikothine-scan) | List agents, skills and whether each agent loads each skill |
| [`show`](#nikothine-show) | Show one skill in every agent, with the reason for each problem |
| [`usage`](#nikothine-usage) | Count how often each skill was used, from the logs of the agents |
| [`instructions`](#nikothine-instructions) | List the instruction files each agent reads, such as AGENTS.md |
| [`status`](#nikothine-status) | Show CPU, memory and home disk use |
| [`verify`](#nikothine-verify) | Compare the scan with what each agent says it loads |
| [`on`](#nikothine-on) | Turn a skill on in one agent |
| [`off`](#nikothine-off) | Turn a skill off in one agent |
| [`add`](#nikothine-add) | Give an agent a skill that another agent has |
| [`delete`](#nikothine-delete) | Delete one folder or link of a skill. A folder goes to the Trash |
| [`sync`](#nikothine-sync) | Make every copy of a skill the same, and keep it that way |
| [`fix`](#nikothine-fix) | Find problems with a known repair, and show or make the repair |
| [`undo`](#nikothine-undo) | Take back a change. Without a name it lists the changes |
| [`profiles`](#nikothine-profiles) | List your profiles, which are sets of skills with a name |
| [`profile`](#nikothine-profile) | Show, save or delete a profile, or turn its skills on or off |
| [`export`](#nikothine-export) | Write profiles to one file that you can share |
| [`import`](#nikothine-import) | Take profiles from a file that someone shared |
| [`gateway`](#nikothine-gateway) | Share connectors between agents through your own gateway |
| [`data`](#nikothine-data) | Back up or restore what the desktop app remembers |
| [`update`](#nikothine-update) | Update nikothine on this machine, or copy this Mac's build to other machines over SSH |

## Inspect

### nikothine scan

List agents, skills and whether each agent loads each skill.

```sh
nikothine scan [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print everything as JSON. |

Read-only. The only programs it starts are the agents' own version checks. It warns when a variable such as `CODEX_HOME` [moves an agent's folder](troubleshooting.md#an-agents-folder-was-moved).

### nikothine show

Show one skill in every agent, with the reason for each problem.

```sh
nikothine show <SKILL>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |

### nikothine usage

Count how often each skill was used, from the logs of the agents.

```sh
nikothine usage [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print everything as JSON. |

See [usage counts](skills.md#usage-counts) for how each agent is counted.

### nikothine instructions

List the instruction files each agent reads, such as AGENTS.md.

```sh
nikothine instructions [OPTIONS] [FOLDER]
```

| Argument or option | Description |
| --- | --- |
| `[FOLDER]` | Also read the files of this project folder. |
| `--json` | Print everything as JSON. |

The output lists paths, sizes and findings, never the text of the files.

### nikothine status

Show CPU, memory and home disk use.

```sh
nikothine status [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print the readings as JSON, under `resources`. |

### nikothine verify

Compare the scan with what each agent says it loads.

Exits with 1 when a difference has no explanation, and with 2 when an agent did not answer.

```sh
nikothine verify [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print everything as JSON. |

Runs each agent's own inspection command. OpenCode answers only while its server is running.

## Change skills

### nikothine on

Turn a skill on in one agent.

```sh
nikothine on <SKILL> <AGENT>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |
| `<AGENT>` | The agent. See [agent names](#agent-names). |

Acts immediately. Reverse it with `nikothine undo <id>`.

### nikothine off

Turn a skill off in one agent.

```sh
nikothine off <SKILL> <AGENT>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |
| `<AGENT>` | The agent. See [agent names](#agent-names). |

Acts immediately. Reverse it with `nikothine undo <id>`.

### nikothine add

Give an agent a skill that another agent has.

Without `--apply` this only shows what would change. A link keeps one folder for both agents.

```sh
nikothine add [OPTIONS] <SKILL> <AGENT>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |
| `<AGENT>` | The agent. See [agent names](#agent-names). |
| `--copy` | Make a separate copy instead of a link. |
| `--move` | Take the skill away from its old place. |
| `--from <FROM>` | The skill folder to take, when there are several. |
| `--apply` | Make the change. |
| `--json` | Print the preview as JSON. |

`--copy` and `--move` cannot be combined.

### nikothine delete

Delete one folder or link of a skill. A folder goes to the Trash.

Without `--apply` this only shows what would change.

```sh
nikothine delete [OPTIONS] <SKILL> <PATH>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |
| `<PATH>` | The place, as `nikothine show` prints it. |
| `--apply` | Make the change. |
| `--json` | Print the preview as JSON. |

On Linux the Trash is `~/.local/share/Trash`.

### nikothine sync

Make every copy of a skill the same, and keep it that way.

The other copies become links to one folder. Without `--apply` this only shows what would change.

```sh
nikothine sync [OPTIONS] <SKILL>
```

| Argument or option | Description |
| --- | --- |
| `<SKILL>` | The name of the skill. |
| `--from <FROM>` | The copy that wins, as `nikothine show` prints it. Without it, the newest one. |
| `--apply` | Make the change. |
| `--json` | Print the preview as JSON. |

This syncs copies on one machine. [GitHub sync](sync.md#sync-macs-through-github) is available in the app only.

## Repair and undo

### nikothine fix

Find problems with a known repair, and show or make the repair.

Without `--apply` this only shows what would change.

```sh
nikothine fix [OPTIONS] [ID]
```

| Argument or option | Description |
| --- | --- |
| `[ID]` | The name of one repair, as `nikothine fix` lists it. |
| `--apply` | Make the change. Without a name, this makes every repair marked as safe. |
| `--json` | Print everything as JSON. |

See [repair](repair.md).

### nikothine undo

Take back a change. Without a name it lists the changes.

```sh
nikothine undo [OPTIONS] [ID]
```

| Argument or option | Description |
| --- | --- |
| `[ID]` | The change to undo, as `nikothine undo` lists it. |
| `--json` | Print the changes as JSON. |

`undo <id>` acts immediately and refuses if a file was edited since.

## Profiles

### nikothine profiles

List your profiles, which are sets of skills with a name.

```sh
nikothine profiles [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print everything as JSON. |

### nikothine profile

Show, save or delete a profile, or turn its skills on or off.

```sh
nikothine profile <COMMAND>
```

| Subcommand | Description |
| --- | --- |
| [`show`](#nikothine-profile-show) | List the skills of a profile |
| [`save`](#nikothine-profile-save) | Make a profile, or replace the one with this name |
| [`delete`](#nikothine-profile-delete) | Delete a profile. Its skills stay as they are |
| [`on`](#nikothine-profile-on) | Turn its skills on |
| [`off`](#nikothine-profile-off) | Turn its skills off |
| [`only`](#nikothine-profile-only) | Turn its skills on and all others off |

### nikothine profile show

List the skills of a profile.

```sh
nikothine profile show <NAME>
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |

### nikothine profile save

Make a profile, or replace the one with this name.

```sh
nikothine profile save [OPTIONS] <NAME> <SKILLS>...
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |
| `<SKILLS>...` | The skills in the profile. |
| `--about <ABOUT>` | What it is for. Without this, a profile that exists keeps its text. |

Acts immediately and replaces an existing profile of that name.

### nikothine profile delete

Delete a profile. Its skills stay as they are.

```sh
nikothine profile delete <NAME>
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |

Acts immediately and cannot be undone.

### nikothine profile on

Turn its skills on.

Without `--apply` this only shows what would change.

```sh
nikothine profile on [OPTIONS] <NAME> <AGENTS>...
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |
| `<AGENTS>...` | One or more agents. See [agent names](#agent-names). |
| `--apply` | Make the change. |
| `--json` | Print the result as JSON. |

### nikothine profile off

Turn its skills off.

Without `--apply` this only shows what would change.

```sh
nikothine profile off [OPTIONS] <NAME> <AGENTS>...
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |
| `<AGENTS>...` | One or more agents. See [agent names](#agent-names). |
| `--apply` | Make the change. |
| `--json` | Print the result as JSON. |

### nikothine profile only

Turn its skills on and all others off.

Without `--apply` this only shows what would change.

```sh
nikothine profile only [OPTIONS] <NAME> <AGENTS>...
```

| Argument or option | Description |
| --- | --- |
| `<NAME>` | The name of the profile. |
| `<AGENTS>...` | One or more agents. See [agent names](#agent-names). |
| `--apply` | Make the change. |
| `--json` | Print the result as JSON. |

Refuses an agent that would be left with none of the profile's skills on.

### nikothine export

Write profiles to one file that you can share.

```sh
nikothine export [OPTIONS] [NAMES]...
```

| Argument or option | Description |
| --- | --- |
| `[NAMES]...` | The profiles. Without a name, all of them. |
| `--files` | Also put the files of your own skills in it. |
| `-o, --output <OUTPUT>` | Where to write. Without this it goes to the terminal. |

### nikothine import

Take profiles from a file that someone shared.

Without `--apply` this only shows what would change.

```sh
nikothine import [OPTIONS] <FILE>
```

| Argument or option | Description |
| --- | --- |
| `<FILE>` | The file to read. |
| `--files` | Also take the skills in it that this machine does not have. |
| `--apply` | Make the change. |
| `--json` | Print the result as JSON. |

Replaces profiles of the same name. Attached server sets are ignored; import those in the app.

## Gateway

### nikothine gateway

Share connectors between agents through your own gateway.

```sh
nikothine gateway <COMMAND>
```

| Subcommand | Description |
| --- | --- |
| [`deploy`](#nikothine-gateway-deploy) | Show how to host your own gateway |
| [`connect`](#nikothine-gateway-connect) | Connect this machine to your gateway. You approve it in the browser |
| [`login`](#nikothine-gateway-login) | Open the dashboard of your gateway, signed in when an owner key is saved |
| [`owner`](#nikothine-gateway-owner) | Keep or remove the owner key that signs you in to the dashboard |
| [`status`](#nikothine-gateway-status) | Show the connectors and what each agent may use |
| [`add`](#nikothine-gateway-add) | Ask for access for one more agent, or again for one that lost it |
| [`disconnect`](#nikothine-gateway-disconnect) | Revoke this machine's access at the gateway and forget it here |
| [`install`](#nikothine-gateway-install) | Add the shared connectors to agents as the MCP server `nikothine` |
| [`uninstall`](#nikothine-gateway-uninstall) | Remove the MCP server `nikothine` from agents |
| [`serve`](#nikothine-gateway-serve) | Serve the shared connectors over stdio. Agents start this themselves |

See the [gateway guide](gateway.md).

### nikothine gateway deploy

Show how to host your own gateway.

Prints the guide for Docker or your own server and the link for a one-click deploy on Vercel. Then connect with `nikothine gateway connect <url>`.

```sh
nikothine gateway deploy [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--cloud` | Also open the one-click deploy page in the browser. |

See [set up a gateway](gateway.md#set-up-a-gateway).

### nikothine gateway connect

Connect this machine to your gateway. You approve it in the browser.

```sh
nikothine gateway connect [OPTIONS] [URL]
```

| Argument or option | Description |
| --- | --- |
| `[URL]` | The address of your own gateway, such as https://gateway.example.com. `https://` can be left out, and a path such as /mcp is ignored. The address itself can be left out when this machine was connected before or holds the owner key of one gateway. |
| `--name <MACHINE>` | What the dashboard calls this machine. Without this, its host name. |
| `--no-open` | Do not open the browser. |

### nikothine gateway login

Open the dashboard of your gateway, signed in when an owner key is saved.

Without a saved owner key you sign in there with your gateway password. With one, on a Mac you confirm with Touch ID or your password, and on Linux this prints the link.

```sh
nikothine gateway login [OPTIONS] [URL]
```

| Argument or option | Description |
| --- | --- |
| `[URL]` | The gateway. Without this, the connected one or the only one with a saved key. |
| `--no-open` | Print the link instead of opening the browser. |

### nikothine gateway owner

Keep or remove the owner key that signs you in to the dashboard.

Optional. Gateways set up with GATEWAY_PASSWORD need no owner key.

```sh
nikothine gateway owner <COMMAND>
```

| Subcommand | Description |
| --- | --- |
| [`save`](#nikothine-gateway-owner-save) | Save the owner key (GATEWAY_ADMIN_PASSWORD) of one gateway |
| [`forget`](#nikothine-gateway-owner-forget) | Remove a saved owner key from this machine |

### nikothine gateway owner save

Save the owner key (GATEWAY_ADMIN_PASSWORD) of one gateway.

The key is read from standard input, never from an argument. On a Mac it goes into the login Keychain, elsewhere into a file that only you can read. A gateway that has only GATEWAY_PASSWORD needs no key.

```sh
nikothine gateway owner save <URL>
```

| Argument or option | Description |
| --- | --- |
| `<URL>` | The address of the gateway. The key is sent only there. |

In a terminal the key is typed or pasted without being shown. You can also pipe it: `nikothine gateway owner save <url> < key.txt`.

### nikothine gateway owner forget

Remove a saved owner key from this machine.

```sh
nikothine gateway owner forget [URL]
```

| Argument or option | Description |
| --- | --- |
| `[URL]` | The gateway. Without this, the only one with a saved key. |

The key itself stays valid at the gateway.

### nikothine gateway status

Show the connectors and what each agent may use.

```sh
nikothine gateway status [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--json` | Print everything as JSON. |

Exits with 1 when access was revoked or the gateway cannot be reached.

### nikothine gateway add

Ask for access for one more agent, or again for one that lost it.

You approve it in the dashboard. This machine stays connected.

```sh
nikothine gateway add [OPTIONS] <AGENT>
```

| Argument or option | Description |
| --- | --- |
| `<AGENT>` | The agent. See [agent names](#agent-names). |
| `--no-open` | Do not open the browser. |
| `--no-wait` | Ask and return. `nikothine gateway status` picks up the access later. |

Alias: `nikothine gateway restore`.

### nikothine gateway disconnect

Revoke this machine's access at the gateway and forget it here.

The entries in agents stay. `nikothine gateway uninstall` removes them.

```sh
nikothine gateway disconnect [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `--local` | Only forget the access here, for a gateway that is gone. |

### nikothine gateway install

Add the shared connectors to agents as the MCP server `nikothine`.

Without `--apply` this only shows what would change.

```sh
nikothine gateway install [OPTIONS] [AGENTS]...
```

| Argument or option | Description |
| --- | --- |
| `[AGENTS]...` | The agents. Without a name, every installed agent that has access. See [agent names](#agent-names). |
| `--apply` | Make the change. |
| `--json` | Print the preview as JSON. |

### nikothine gateway uninstall

Remove the MCP server `nikothine` from agents.

Without `--apply` this only shows what would change. Other servers of that name stay.

```sh
nikothine gateway uninstall [OPTIONS] [AGENTS]...
```

| Argument or option | Description |
| --- | --- |
| `[AGENTS]...` | The agents. Without a name, every agent that has it. See [agent names](#agent-names). |
| `--apply` | Make the change. |
| `--json` | Print the preview as JSON. |

### nikothine gateway serve

Serve the shared connectors over stdio. Agents start this themselves.

```sh
nikothine gateway serve --agent <AGENT>
```

| Argument or option | Description |
| --- | --- |
| `--agent <AGENT>` | The agent. See [agent names](#agent-names). |

## App data and updates

### nikothine data

Back up or restore what the desktop app remembers.

```sh
nikothine data <COMMAND>
```

| Subcommand | Description |
| --- | --- |
| [`show`](#nikothine-data-show) | Show where the app keeps its data and how many entries it holds |
| [`export`](#nikothine-data-export) | Write the app's data to a backup file |
| [`import`](#nikothine-data-import) | Take the app's data from a backup |

The data is in `~/Library/Application Support/nikothine` on macOS and `~/.local/share/nikothine` on Linux. See [app data](app-data.md).

### nikothine data show

Show where the app keeps its data and how many entries it holds.

```sh
nikothine data show
```

### nikothine data export

Write the app's data to a backup file.

```sh
nikothine data export [OPTIONS]
```

| Argument or option | Description |
| --- | --- |
| `-o, --output <OUTPUT>` | A new file. Without this it goes to the terminal. |

Never overwrites an existing file.

### nikothine data import

Take the app's data from a backup.

Adds entries that this machine does not have. Without `--apply` this only shows what would change.

```sh
nikothine data import [OPTIONS] <FILE>
```

| Argument or option | Description |
| --- | --- |
| `<FILE>` | The file to read. |
| `--replace` | Make the data exactly like the backup. The previous data is kept beside it. |
| `--apply` | Make the change. |
| `--json` | Print the result as JSON. |

### nikothine update

Update nikothine on this machine, or copy this Mac's build to other machines over SSH.

```sh
nikothine update [OPTIONS] [HOSTS]...
```

| Argument or option | Description |
| --- | --- |
| `[HOSTS]...` | SSH aliases, hosts or user@host. Leave out to update this machine. |
| `-p, --port <PORT>` | Port, when every host uses the same one. |
| `--check` | Only check whether this machine has an update. |
| `--force` | Replace a guarded build on this machine, or reinstall an update you rolled back from. |
| `--rollback` | Swap the app, CLI and Linux helpers on this machine with their backups. |
| `--yes` | Roll back without asking. |
| `--restart` | Quit and reopen nikothine on this Mac when its app changed. |
| `--json` | Print everything as JSON. |

Downloaded builds install signed releases. Builds from source build the latest `main`. With hosts, the update is installed immediately. `--check`, `--force`, `--rollback` and `--restart` apply only to this machine. See [updates](updates.md).
