# Gateway

The optional nikothine gateway lets you connect services such as Notion, Linear and Sentry once and use them from every agent on every machine, with separate permissions for each. You host it yourself.

It is one of two ways to share connectors. The other is [Zapier MCP](mcp-servers.md#zapier-mcp), which is ready-made and needs no hosting. See [how the two compare](mcp-servers.md#share-connected-apps). Both are optional, and nikothine runs no hosted gateway service.

## Set up a gateway

**Agents → Shared connectors → Your own gateway** in the app and `nikothine gateway deploy` both show the two ways to host it. Add `--cloud` to open the one-click deploy page in your browser.

### 1. Choose where it runs and set a password

Either way you choose a password of at least 12 characters, called `GATEWAY_PASSWORD`.

#### On your own server

With Docker, point a domain at your server, open ports 80 and 443, and run:

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine/apps/gateway
cp .env.example .env    # set GATEWAY_DOMAIN and GATEWAY_PASSWORD
docker compose up -d
```

This starts the gateway behind Caddy, which takes care of HTTPS. To update later, run `git pull` and `docker compose up -d --build` in that folder. You can also run it with Node.js 24 or later behind your own HTTPS proxy. The [operator guide](../apps/gateway/README.md#deploy) covers both, including backups.

#### With a one-click deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway)

Pick your team, accept the private Blob store and enter your password. There is nothing else to configure. The gateway code is copied into a repository of your own. Vercel Hobby limits apply; see [costs](#costs).

### 2. Sign in

Open the address of your gateway and sign in with that password. Connectors, permissions and approvals are all managed in this dashboard.

The gateway follows the browser language by default. Choose System, English or 日本語 under **Language** on the sign-in screen or in the dashboard. The choice is saved in this browser.

![The gateway dashboard](../assets/screenshots/dashboard.png)

The dashboard suggests adding a passkey after you sign in. Under **Account** you can add more and sign out everywhere. A passkey, or a browser you have signed in from before, still works when too many wrong passwords have locked sign-in. On your own server, `docker compose exec gateway node server.mjs unlock` lifts that lock. If you forget the password, set a new `GATEWAY_PASSWORD` and restart or redeploy. With Docker, run `docker compose up -d` again. See [recovery](../apps/gateway/README.md#recovery).

### 3. Connect services

Pick a service and choose **Read only** or **Read & write**, or **Decide later** to grant nothing yet. You sign in at the service and come back connected. For most services in the catalog the gateway handles the standard MCP sign-in (OAuth) itself, so you need no command line and no keys.

- **Other servers.** Enter the public `https://` address of any remote MCP server. The gateway detects whether it needs a sign-in, an API key or nothing.
- **Services that need more.** Some, such as GitHub, Slack, HubSpot and Asana, need an API key or an OAuth app of your own, and a few accept only apps they have approved. The dashboard shows the alternatives, also under **Other ways to connect**. See [connectors](../apps/gateway/README.md#connectors).

#### Google

Gmail, Google Drive and Google Calendar need one of these:

- **Your own Google OAuth client**, created in Google Cloud. It works wherever you host and allows write access. While your Google app is in testing, Google ends access after 7 days. See [Google setup](../apps/gateway/README.md#google-write-access).
- **Vercel Connect**, which is read-only and available only when the gateway runs on Vercel. See [Google through Vercel Connect](../apps/gateway/README.md#google-through-vercel-connect).

### 4. Connect your agents

Choose either way, or use both.

**Paste the address into an app.** Add `<your gateway>/mcp` as a custom connector or remote MCP server in Claude, ChatGPT, Grok Build or any MCP client that supports MCP sign-in:

```text
https://gateway.example.com/mcp
```

**Connect your tools** in the dashboard has the address and the steps. Apps on the web, such as Claude and ChatGPT, need a gateway that is reachable from the internet. Approve the app when it sends you back. Check the address it returns to, because apps choose their own name. Connected apps appear under **Machines**.

**Or connect this computer with nikothine.** Run `nikothine gateway connect <url>`, then `nikothine gateway install --apply`. Each coding agent on the machine gets its own access. See [connect a machine](#connect-a-machine) for the steps in the app.

## Decide what agents may do

Access is denied until you grant it. The choice you make while connecting a service goes into one profile, which new apps and machines are offered by default. Under **Profiles** in the dashboard, give each profile **None**, **Read** or **Write** for each connector. These gateway profiles are separate from [skill profiles](profiles.md).

- Allow, deny or require approval for single tools.
- Require approval for destructive tools, all writes or every call.
- Limit a grant to certain resources, for example repositories matching `acme/*`.
- Override a profile for one agent under **Machines**.

Tools an agent may not use are hidden from it. The [permissions reference](../apps/gateway/README.md#permissions) has the details.

## Connect a machine

![Shared connectors in the app](../assets/screenshots/gateway.png)

1. Open **Agents → Shared connectors** and choose **Your own gateway**.
2. Enter your gateway's address and choose **Connect**. `https://` is optional and a trailing `/mcp` is ignored.
3. In the browser, check that the code matches, choose the agents and their profiles, and approve.
4. Back in the app, choose **Add to agents…**, review and confirm.
5. Start a new agent session.

Each chosen agent gets an MCP server named `nikothine` with only its own access. Grok Build gets its own entry instead of borrowing Claude Code's. **Open dashboard** or `nikothine gateway login` takes you back to the dashboard.

Connect each machine on that machine itself. On a Linux machine or over SSH, use the terminal:

```sh
nikothine gateway connect https://gateway.example.com
nikothine gateway install --apply
nikothine gateway status
```

### Add or restore one agent

Choose **Request access** or **Restore access** beside the agent, or run `nikothine gateway add codex`. Approve it on the dashboard's **Approvals** page. The machine stays connected.

## Approve a call

When a call needs approval, the agent is told to ask you. Open **Approvals** in the dashboard, check the details and approve. Then have the agent retry the same call. An approval covers one call with exactly those arguments and lasts 10 minutes.

## See activity

**Activity** in the dashboard lists recent tool calls with the machine, agent, connector, tool and outcome. Arguments and results are not recorded. On Vercel, entries can appear up to 30 seconds late.

## Disconnect

Choose **Disconnect this Mac…** and optionally remove the `nikothine` server from your agents. This revokes the machine's access.

```sh
nikothine gateway uninstall --apply
nikothine gateway disconnect
```

If the gateway is gone for good, `nikothine gateway disconnect --local` forgets it on this machine only. You can also revoke any machine or app under **Machines** in the dashboard.

## Costs

The gateway is free and open source. On your own server it has no per-request cost. On Vercel, the limits of your plan apply. The free Hobby plan includes 2,000 storage writes a month, and Vercel blocks storage for 30 days when a limit is exceeded. For regular use, host it yourself or choose a paid plan. See [costs](../apps/gateway/README.md#costs).

## Advanced options

### Sign in with an owner key

Most gateways need only your password. Instead, or in addition, you can set an owner key of at least 24 random characters in `GATEWAY_ADMIN_PASSWORD`. With Docker, put it in the same `.env` file. Adding a key later signs out every browser and removes passkeys. The [deploy script](../apps/gateway/README.md#deploy-with-the-script) creates one and, on a Mac, saves it in your Keychain.

With a saved key, `nikothine gateway login` opens the dashboard already signed in. On a Mac you confirm with Touch ID or your Mac password. The sign-in link works once and expires after a minute.

To save an existing key on another machine:

```sh
nikothine gateway owner save https://gateway.example.com
```

The key is read from standard input, checked with that gateway and stored in the macOS Keychain, or in a private file on Linux. It is sent only to that address. `nikothine gateway owner forget` removes it from this machine. The key itself stays valid at the gateway.

> [!IMPORTANT]
> The owner key gives full control of the gateway. Save it only on machines you trust. The Touch ID check stops an agent from signing in through nikothine's own commands, but other programs running as your user can still read the stored key. Only confirm prompts you started yourself.

### Vercel Connect

For gateways on Vercel, Vercel Connect can hold the tokens of a service instead. It needs the Vercel CLI. See [Vercel Connect connectors](../apps/gateway/README.md#vercel-connect-connectors).

## Where credentials live

Agent settings hold only a command, `nikothine gateway serve --agent <id>`. This machine's tokens are in a private file in `~/Library/Application Support/nikothine/gateway/`, or `~/.local/state/nikothine/gateway/` on Linux. They cannot approve calls or change settings. Credentials for your services stay with the gateway. See [privacy](privacy.md#gateway).

## Limits

The gateway forwards tools only, not MCP resources or prompts. Built-in connectors cover common actions and read text, not PDFs or attachments. Connected servers must be reachable on the public internet over HTTPS, even when you host the gateway yourself. See [all limits](../apps/gateway/README.md#limits).
