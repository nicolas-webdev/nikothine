# MCP servers

See every MCP server your agents have configured, add a server to several agents at once, switch supported servers on or off, and share connected apps.

![The MCP servers screen](../assets/screenshots/mcp.png)

## See your servers

Open **Agents → MCP servers**. Each server has one row and each agent a column: in color when the server is on, faded when it is off, and a dash when it is not configured. Expand a row to see the settings file, the source and the available actions for each agent.

Environment variables and headers are listed by name only. Their values are never shown.

**On** reflects the settings file. It does not prove that the server is reachable. Servers that no settings file or plugin declares, such as connectors in your claude.ai account, do not appear.

## Add a server

1. Choose **Add a server**, or **Connect an MCP server** on Home.
2. Search the [official MCP registry](https://registry.modelcontextprotocol.io), pick a popular server, or paste a server URL, a start command, an `mcp add` command or MCP JSON.
3. Check the full address or command and choose the agents.
4. Review the changes and confirm. One **Undo** removes it everywhere.

Adding servers works on this Mac only. If a server needs an API key or other values, nikothine does not add it. Copy the prepared setup instead and fill in the key in each agent.

## Add an existing server to other agents

Expand the server and choose **Add to other agents**. Check the preview and confirm. Where an agent has its own command, **Or use the agent's own command** shows it so you can copy it or run it in Terminal.

Grok Build also reads Claude Code's servers. Adding a server to both writes one entry.

## Turn a server on or off

Expand the server, flip the switch for an agent and confirm in the preview. Start a new agent session afterwards.

| Agent | Switching |
| --- | --- |
| Codex | Yes |
| Grok Build | Yes, for entries in its own settings |
| OpenCode | Yes, for entries in the current `mcp.servers` format |
| Claude Code, Antigravity, fx | Read only |

Servers that come from plugins are always read only. To switch several servers together, save a [server set](profiles.md#server-sets).

## Share a server's setup

**Copy setup** copies the server's MCP JSON. It is offered only for a plain address or a package without extra values, because other arguments could contain a password.

## Test a connection

**Test connection** checks whether a server accepts its token. It is available for an enabled Figma, Linear, Notion or Zapier server in Codex or Claude Code whose bearer token comes from an environment variable. Everywhere else the row says **Check unavailable** and why. Sign-ins that an agent manages itself cannot be checked, and local server commands are never started.

## Share connected apps

There are two ways to sign in to your apps once and use them from every agent. Both are optional.

| | Zapier MCP | Self-hosted gateway |
| --- | --- | --- |
| Hosting | None. Zapier runs it | You run it with Docker, on your own server or through a one-click cloud deploy |
| Access | Every client on a server gets all of its enabled actions | Separate permissions and approvals for each agent |
| Cost | Zapier's usage and billing terms | Free software. Hosting costs depend on where you run it |

### Zapier MCP

Zapier MCP is the ready-made option.

1. Open **Agents → Shared connectors** and choose **Zapier MCP**, or expand **Shared connectors via Zapier** below the list in **MCP servers**.
2. Select the agents, preview the setup, check the files and choose **Add Zapier**. Grok Build may read Claude Code's entry.
3. In each agent, approve Zapier with the same account. Use **Run in Terminal** where offered, or sign in from the agent's MCP settings. Repeat on each computer.
4. Choose **Manage apps in Zapier**. Connect your apps and check which actions are enabled on your [default server](https://docs.zapier.com/mcp/overview/how-servers-work). If you have more than one server, check the **Clients** list.

Every client on a Zapier server gets all of its enabled actions, including write actions. Zapier handles consent and processes tool requests, and its [usage and billing terms](https://docs.zapier.com/mcp/overview/usage) apply.

**Registered** means the public address is in the settings. To confirm access, ask two agents to find the same test file. **Undo** restores the settings but does not revoke access. Disconnect the client or app in Zapier for that.

### Self-hosted gateway

The gateway keeps the sign-ins to services such as Notion, Linear and Sentry in a place you control. You decide what each agent may read or change, and you can require approval for risky calls. See [set up a gateway](gateway.md#set-up-a-gateway).

## On other machines

Over SSH, addresses, commands and sharing stay hidden. Zapier setup still works from **MCP servers**. To compare servers between machines, see [Compare](machines.md#compare-two-machines).
