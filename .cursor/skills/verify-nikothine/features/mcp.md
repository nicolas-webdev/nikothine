# MCP servers

MCP servers lists each registered server once, shows where it is on or off, switches supported entries, adds servers to more agents, and explains how to check access.

## Sub-features

- `mcp-list` lists servers with their address and state per agent, and filters and sorts them.
- `mcp-switch` turns one Codex, Grok Build or OpenCode entry on or off after a preview.
- `mcp-share` adds a server to other agents, copies its setup, or shows the agent's own command.
- `mcp-check` tests access to a supported server or explains why no check is offered.
- `mcp-zapier` adds the shared Zapier server to several agents in one change.
- `mcp-keys` names the keys a server needs without showing or asking for values.

## How to get to it (user POV)

- Choose **Agents** in the sidebar, then the **MCP servers** tab, or open `#/mcp`. `#/mcp/<agent>` filters to one agent.
- Choose the **MCP servers** tile on an [agent page](./agent-list.md).
- The **Shared connectors** row below the list opens [Shared connectors](./gateway.md).
- Expand a server row. **Shared connectors** and **Shared connectors via Zapier** sit below the list.
- **Add a server** opens [Discover](./discover.md). **Server sets** opens [Server sets](./server-sets.md) under Profiles.

## Driving it with verify-nikothine

Preconditions:

- Default seed, browser launched. Record `v sums` first.
- Single switches, real connection checks, Finder and Terminal need the native app on a disposable home.
- The connection check step needs one hand edit to the fixture.

- **Open.** `v open '#/mcp'`. Expect `3 servers shown`, with `fixture-docs`, `fixture-keyed` (badge `Needs your key`) and `linear`.
- **Filter and sort.** `v select combobox "Sort servers" "Most agents first"` puts `fixture-docs` last. `v click button "Off somewhere"` leaves `1 server shown`; `v click button "All"` restores it. `v fill searchbox "Filter servers" "zzz"` shows `No matching servers`; `v click button "Show all servers"`.
- **One agent.** `v select combobox "Agent" "Grok Build (2)"`. The route is `#/mcp/grok`, rows open by themselves, and `fixture-keyed` is `Read only` from `The settings of another app`. `v go '#/mcp'`.
- **Expand.** `v click disclosure "fixture-docs"`. Expect `~/.codex/config.toml`, `On`, and `Check unavailable` with a reason. `v click button "config.toml"` shows `Finder opens only from the app`; (native app) it reveals the file.
- **Switch (native app).** Flip `fixture-docs in Codex`, check the preview, choose **Turn off**, then **Undo**. In the browser the switch is disabled with the hint `Switches work in the app`; use [Server sets](./server-sets.md) to drive the same change.
- **Copy setup.** `v click button "Copy setup"` turns into `Copied`. `v click disclosure "Or use the agent"` shows `claude mcp add --scope user --transport http fixture-docs https://mcp.example.com/mcp` with **Copy** and **Run in Terminal** (native app).
- **Add to other agents.** `v click button "Add to other agents"`. Codex reads `Has it`, and the preview edits `~/.claude.json` only, noting that Grok Build gets it from Claude Code. `v sums` is unchanged. `v click button "Add to 2 agents"`; `v sums` changes. `v click button "Undo"`; `v sums` matches again.
- **Keys.** `v click disclosure "fixture-keyed"`. Expect `It needs your own key: Authorization`, `Set up access separately in each agent on each machine.` and no **Copy setup**.
- **Zapier.** `v click disclosure "Shared connectors via Zapier"`, then `v click checkbox "Add Zapier to Codex"` and the same for `Claude Code` and `Grok Build`. `v click button "Preview for 3 agents"` lists `~/.claude.json` and `~/.codex/config.toml`; `v sums` is unchanged. `v click button "Add Zapier"`; expect `Registered` and `Sign in to Zapier in Codex’s MCP settings`. (native app) A sign-in command such as `codex mcp login zapier` appears instead. `v click button "Undo"`; `v sums` matches.
- **Connection check.** Add `bearer_token_env_var = "FIXTURE_TOKEN"` under the `linear` URL in `~/.codex/config.toml` by hand. `v open '#/mcp/codex'` shows `Registered · Not tested`. `v click button "Test linear connection in Codex"` always ends in `Unknown` in the browser. (native app, needs a live token) It reports `Working`, `Token missing`, `Server unreachable` or another explained result.
- **Empty.** `v seed --minimal`, `v open '#/mcp'`. Expect `No MCP servers yet`.
- **Proof.** `v proof mcp/add-preview` and `v proof mcp/zapier-preview` write to `.ui-shots/verify/mcp/`.

## Gotchas

- `On` only reflects settings. It does not prove that the server answers.
- Claude Code, plugin and older flat OpenCode entries are `Read only`. Grok Build also reads Claude Code's servers, so adding to both writes one entry.
- Checks cover only an enabled Figma, Linear, Notion or Zapier entry in Codex or Claude Code whose bearer token comes from an environment variable. Local commands are never started. A server in another agent says `Only Codex and Claude Code support this check.` even while it is off.
- A setup that may hold a key cannot be copied or added.
- (needs SSH) Addresses, commands and sharing stay hidden. Zapier setup still works with a current helper.
- The Show and Sort choices persist across reloads. Do not choose **Manage apps in Zapier** in a test; it opens the live site.
