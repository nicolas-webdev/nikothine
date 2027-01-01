# Agent inspection

How the read-only comparison in **Agents → Overview** works, which settings it reads for each agent, and where its limits are.

## Opening the comparison

Open **Agents → Compare loaded setups** in the desktop app. With one agent it is called **Loaded setup**. Choose a project root to add project instructions and settings. Returning to personal settings or refreshing the scan clears the selection.

The project picker supplies the folder directly to Rust. The command checks that the selected session is local, launches no agents and saves no preferences. The code is in `apps/desktop/src/agent-inspection.tsx` and `apps/desktop/src-tauri/src/agent_inspection.rs`.

## Reading the comparison

- Skills and MCP entries come from the current machine scan.
- Matching skills have the same call name, file content and automatic invocation setting.
- Matching server entries have the same name, server identity and enabled state.
- Unknown states stay visible. Disabled or shadowed entries are excluded.
- Instruction files use the existing instruction reader, including inherited and imported files. Content, on-demand status and reading order all affect the comparison, so a changed order can mark several files as different.

## Settings

The inspector uses standard paths. It checks the chosen directory for project settings without walking its ancestors. The instruction reader still uses each agent's own inheritance rules.

Launch arguments, trust, managed policy, live sessions, environment variables and custom config roots can change the outcome. The inspector skips symlinks, unreadable settings and files over 1 MiB. It displays only recognized model identifiers, known Claude update channels and source paths. No command expands environment variables or opens a provider's configured custom directory.

| Agent | What is read |
| --- | --- |
| Claude Code | [Settings](https://code.claude.com/docs/en/settings) layer personal, project and project-local JSON. The [update channel](https://code.claude.com/docs/en/setup) is independent of the model |
| Codex | The model from the standard TOML file and selected profile when present ([configuration](https://developers.openai.com/codex/config-basic/)). [Instruction precedence](https://developers.openai.com/codex/guides/agents-md/) is calculated separately |
| OpenCode | Global and project JSON or JSONC ([config](https://opencode.ai/docs/config/)) |
| Grok Build | The user-level `models.default` setting. Project config does not set it ([reference](https://docs.grok.com/build/settings/reference)) |
| GitHub Copilot CLI | Its `settings.json` ([reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)). Inspection only |
| Gemini CLI | Its `settings.json` ([reference](https://geminicli.com/docs/reference/configuration/)). Inspection only |

A folder alone is evidence of local data, not proof of installation.

## Provider folders

- **T3 Code.** [Codex](https://t3.codes/docs/providers-codex) and [Claude](https://t3.codes/docs/providers-claude) instances may specify separate config folders. The reader checks explicit `config.homePath` values in the [`providerInstances` map](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/settings.ts) in `~/.t3/userdata/settings.json`. It ignores account homes and environment overrides.
- **Orca.** Only the [Codex managed home](https://github.com/stablyai/orca/blob/main/src/main/codex-accounts/managed-homes/codex-managed-home-path.ts) and [Claude profile](https://github.com/stablyai/orca/blob/main/src/main/claude-accounts/profiles/claude-profile-paths.ts) layouts with marker files are listed. Marker contents and credentials are never read.

These locations can belong to inactive accounts.

The sources for how managed agents load skills, instructions and MCP servers are in [architecture](architecture.md#agent-rules-and-sources).
