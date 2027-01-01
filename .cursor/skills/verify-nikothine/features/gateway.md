# Shared connectors

Shared connectors offers Zapier MCP or the owner's own nikothine gateway. With a gateway it pairs this machine, shows its connectors and what each agent may use, and adds or removes the `nikothine` MCP server in agents in one undoable change.

## Sub-features

- `gateway-choice` offers two equal ways on the disconnected screen: **Zapier MCP**, which opens the existing Zapier setup, and **Your own gateway**. Neither is chosen for someone new. A saved owner key or an existing Zapier setup opens that way.
- `gateway-deploy` shows two ways to host side by side. **Read the setup guide** opens `https://nicolas-webdev.github.io/nikothine/docs/gateway` and **Deploy to Vercel** opens the one-click deploy page for `apps/gateway`. Rust opens only these two exact addresses outside a gateway.
- `gateway-connect` pairs this machine with a code that the owner approves in the browser. There is no default address and the form starts empty. A missing `https://`, a trailing `/mcp` or another path, and a pasted `nikothine gateway connect <url>` command are accepted.
- `gateway-owner` keeps the optional owner key of a gateway and signs in to its dashboard with a one-time link. With a saved key, opening the dashboard, the pairing page and the approvals page signs in too. Gateways with only `GATEWAY_PASSWORD` have no owner key: their pages open plainly and `nikothine gateway login` points to the dashboard.
- `gateway-access` asks for access for one more agent, or restores revoked access, without pairing again.
- `gateway-status` shows this machine, connectors with their status, agents with profile and tool count, and waiting approvals.
- `gateway-install` previews, adds and undoes the bridge entry in several agents at once.
- `gateway-disconnect` revokes this machine at the gateway after confirmation and forgets it here.
- `gateway-uninstall` previews, removes and undoes the bridge entries, when disconnecting or later.
- `gateway-trouble` explains revoked access and an unreachable gateway.
- `gateway-cli` offers the same with `nikothine gateway deploy|connect|login|owner|status|add|install|uninstall|disconnect|serve`.

## How to get to it (user POV)

- Choose **Agents** in the sidebar, then the **Shared connectors** tab, or open `#/gateway`.
- Choose the **Shared connectors** row below the list in [MCP servers](./mcp.md).
- Search for "gateway" or "shared connectors".
- Run `nikothine gateway --help` in a terminal.

## Driving it with verify-nikothine

Preconditions:

- Default seed, browser launched. Record `v sums` first.
- `--state gateway…` uses a made-up gateway inside the page and writes nothing. The real path needs `GATEWAY_DEV_AUTOPAIR=1 pnpm --dir apps/gateway dev` on `http://127.0.0.1:4410`.

- **Open.** `v open '#/mcp' --reset`, then `v click link "Shared connectors" --in main`. Expect the choices **Zapier MCP** and **Your own gateway**.
- **Zapier.** `v click button "Zapier MCP"` shows **Shared connectors via Zapier** with a checkbox per agent and **Manage apps in Zapier**.
- **Own gateway.** `v click button "Your own gateway"`. Expect **Read the setup guide** beside **Deploy to Vercel**, and below them an empty address field with a disabled **Connect**.
- **Deploy.** `v cli -- gateway deploy` prints the guide for Docker and the `https://vercel.com/new/clone?…` link, each on a line of its own, and opens nothing. `--cloud` also opens the deploy link in the browser. On a fresh fixture `v cli -- gateway status` and `v cli -- gateway connect` both point to `nikothine gateway deploy`.
- **Refuse plain HTTP.** `v fill textbox "Gateway address" "http://example.com"`, `v click button "Connect"`. Expect `must start with https://`. `https://vercel.com/me/gateway` is refused as a page of Vercel.
- **Pair.** `v open '#/gateway' --state gateway`, `v click button "Your own gateway"`, `v fill textbox "Gateway address" "gateway.example.com/mcp"`, `v click button "Connect"`. Expect the code `KQTM-WXRB`, **Open browser** and **Cancel**. After about five seconds the connected view appears. `--state gateway-pairing` keeps the code on screen; `v click button "Cancel"` returns to the form.
- **Saved owner key.** `v open '#/gateway' --state gateway-owned`. Expect `gateway.example.com` with **Open dashboard** and **Connect to gateway.example.com**.
- **Connected.** `v open '#/gateway' --state gateway-connected`. Expect `MacBook Pro`, `2 approvals waiting`, eight connectors such as `GitHub` with `Connected`, and `Development · 101 tools`.
- **Add to agents.** `v open '#/gateway' --state gateway-mixed` shows `Linear` with `Needs sign-in` and `Sentry` with `Not working`. `v click button "Add to agents…"`. The preview lists `~/.codex/config.toml` and `~/.grok/config.toml`. `v click button "Add to 2 agents"` shows the change bar and both agents read `Added`. `v click button "Undo"` brings back `Not added`.
- **Access for one agent.** `v click button "Restore access for fx"` shows `Waiting for approval`. After about six seconds fx reads `Not added`. Installed agents without access offer **Request access**. `--state gateway-old` shows a 0.1 gateway without these buttons.
- **Disconnect.** `v click button "Disconnect this Mac…"`, then `v click button "Disconnect"`. The form returns with `Old entries in your agents`, where **Remove entries…** previews the removal.
- **Disconnect and remove.** `v open '#/gateway' --state gateway-mixed`, `v click button "Disconnect this Mac…"`, tick `Also remove the nikothine server from Claude Code`. The preview lists `~/.claude.json`. `v click button "Disconnect and remove"` shows the change bar, and `v click button "Undo"` brings back `Old entries in your agents`.
- **Trouble.** `--state gateway-revoked` shows `This Mac no longer has access` and **Connect again**. `--state gateway-unreachable` shows `The gateway is not answering` with **Try again** and **Forget on this Mac…**.
- **Real path.** With the dev gateway running: `v cli -- gateway connect http://127.0.0.1:4410 --no-open`, `v cli -- gateway status --json`. `v cli -- gateway install` leaves `v sums` unchanged; `v cli -- gateway install --apply` changes it and `v cli -- undo <id>` restores it. `echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}' | v cli -- gateway serve --agent codex` prints one JSON-RPC line. `v cli -- gateway disconnect` ends it and points to `nikothine gateway uninstall`, which previews the removal; `--apply` makes it. On a 0.2 gateway `v cli -- gateway add <agent> --no-open --no-wait` asks for access, and `gateway status` fetches it once approved.
- **Owner key, real path.** With a 1.0 dev gateway started with `GATEWAY_ADMIN_PASSWORD=<key>`: `printf %s "$key" | v cli -- gateway owner save http://127.0.0.1:4410`. A wrong key is refused. `v cli -- gateway login --no-open` prints a `…/signin#…` link. `v cli -- gateway connect --no-open` now needs no address. `v cli -- gateway owner forget` removes the key. In a terminal without a pipe, `owner save` asks for the key and does not show it.
- **No owner key, real path.** With a dev gateway started with `GATEWAY_PASSWORD=<password>` and no `GATEWAY_ADMIN_PASSWORD`: connected without a saved key, `v cli -- gateway login --no-open` prints the dashboard address and says to sign in with the gateway password. `owner save` with a value of 24 or more characters answers that the gateway has no owner key.
- **Over SSH (needs SSH).** The tab explains to run `nikothine gateway connect <url>` on that machine.
- **Proof.** `v proof gateway/pairing` and `v proof gateway/connected` write to `.ui-shots/verify/gateway/`.

## Gotchas

- Connectors, profiles and approvals are managed only in the gateway's dashboard.
- `nikothine gateway connect` without an address uses the current connection, then the only gateway with a saved owner key, then the gateway this machine was last connected to. Otherwise it fails, asks for an address and points to `nikothine gateway deploy`.
- Owner keys live in the login Keychain as generic passwords (service `nikothine-gateway-owner`, account = origin). On Linux, and whenever `HOME` is not the user's own home, they live in `owner-keys.json` (0600) beside `credentials.json`, so fixtures never touch the Keychain. `known.json` there remembers the last gateway and dashboard origins.
- On macOS each use of an owner key asks for Touch ID or the login password. Debug builds skip this for fixture homes only. Cancelling, a gateway older than 1.0 or one that no longer has an owner key opens the plain page instead. The window never receives the key or the sign-in link, and the browser preview always opens the plain page.
- Tokens live in `~/Library/Application Support/nikothine/gateway/credentials.json` (0600), on Linux in `~/.local/state/nikothine/gateway/credentials.json`. Agent settings hold only the command.
- A dashboard on another host is accepted only when the gateway named it as `dashboard_origin` at pairing.
- When a server names a dashboard on another host and an owner key is saved for that dashboard, the dashboard's gateway must list the server in `origins` of `POST /api/owner/link`. The list is kept in `known.json` and refreshed with every sign-in link. An unconfirmed server is refused before the code is shown, and its pages are not opened, not even without signing in.
- On Linux `nikothine gateway login` prints the link instead of opening it, because other users can read command arguments.
- Grok Build reads Claude Code's servers. It gets its own entry, or `nikothine` is turned off in Grok Build when only Claude Code is chosen. If another agent starts an entry directly, the bridge uses that agent's access.
- The entry runs `~/.cargo/bin/nikothine` or `~/.local/bin/nikothine` when that build knows `gateway`. Otherwise it runs the current command, or the app itself.
- Disconnecting leaves the entries in agent settings unless you choose to remove them. Removal touches only entries named `nikothine` that run `nikothine gateway serve --agent <id>`. `disconnect --local` forgets an unreachable gateway without revoking.
- Without a fixture home the browser preview can only read the status.
- `python3 crates/core/tests/mock/real_agents.py target/debug/nikothine [dev gateway URL]` proves the bridge with the real agents installed here, in a throwaway home and without calling a model. `GATEWAY_DEV_PORT` moves the dev gateway.
- Claude Code checks servers only in a trusted folder. Codex and Antigravity list servers without starting them, so the script uses `codex app-server` and `agy acp`. OpenCode 2.7's `mcp list --standalone` can answer before servers load.
