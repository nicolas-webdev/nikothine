# nikothine gateway

English · [日本語](README.ja.md)

The nikothine gateway is a private MCP gateway that you host yourself. You connect each service once, such as Notion, Linear or Gmail. Claude, ChatGPT, Grok Build and every coding agent on your machines then reach those services through one URL, each with its own permissions, approvals and activity history. It is free and open source under the [MIT license](LICENSE). There is no hosted gateway service.

This is the operator guide. For everyday use, see the [gateway guide](https://nicolas-webdev.github.io/nikothine/docs/gateway). The wire format is in [CONTRACT.md](CONTRACT.md).

If you would rather not host anything, [Zapier MCP](https://zapier.com/mcp) is a ready-made alternative. See [how to use Zapier with nikothine](https://nicolas-webdev.github.io/nikothine/docs/mcp-servers#zapier-mcp).

## Deploy

Run the gateway wherever you like: with Docker on your own server, directly with Node.js, or as a one-click cloud deploy. Either way you choose a password of at least 12 characters and the gateway creates its encryption key on first start.

### With Docker

Point a domain at your server and get the code:

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine/apps/gateway
```

Then:

```sh
cp .env.example .env    # set GATEWAY_DOMAIN and GATEWAY_PASSWORD
docker compose up -d
```

[compose.yaml](compose.yaml) runs the gateway behind Caddy, which obtains the HTTPS certificate. Data lives in the `gateway-data` volume. Optional settings such as `GATEWAY_SECRET` and `GATEWAY_ADMIN_PASSWORD` go in the same `.env` file; [.env.example](.env.example) lists them. For a second domain, set `GATEWAY_MCP_DOMAIN` there. To use your own reverse proxy, build the [Dockerfile](Dockerfile) and run it with the variables below. The container listens on port 8080 and keeps data in `/data`. Publish that port only to your proxy, for example `-p 127.0.0.1:8080:8080`.

### With Node.js

Needs Node.js 24 or later. Run this in the same folder.

```sh
npm install
npm run build:server
GATEWAY_ORIGIN=https://gateway.example.com GATEWAY_PASSWORD='four unrelated words here' HOST=127.0.0.1 GATEWAY_TRUST_PROXY=1 npm start
```

Put a reverse proxy with HTTPS on the same machine in front of it. `GET /healthz` answers `ok`. Caddy needs only `reverse_proxy 127.0.0.1:8080`. With nginx, pass these headers, or every visitor shares one address:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Host $host;
    proxy_read_timeout 120s;
}
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `GATEWAY_ORIGIN` | required | The public `https://` address. `http://` is accepted only for `localhost`. |
| `PORT`, `HOST` | `8080`, `127.0.0.1` | Where the server listens. The Docker image uses `0.0.0.0`. |
| `GATEWAY_DATA_DIR` | `./data` | Folder for `gateway.sqlite`. |
| `GATEWAY_TRUST_PROXY` | `0` | Number of reverse proxies in front of the server. Set `1` behind one proxy so rate limits see each visitor's address from `X-Forwarded-For`. Leave `0` when clients connect directly. |
| `GATEWAY_TRUSTED_PROXIES` | loopback | Addresses or ranges your proxy connects from, separated by commas. Forwarded headers from anywhere else are ignored. The Docker image defaults to private networks. |

`GATEWAY_PASSWORD`, `GATEWAY_ADMIN_PASSWORD`, `GATEWAY_SECRET` and `GATEWAY_MCP_ORIGIN` work as described below. Back up `gateway.sqlite` while the server is stopped, and protect the backup: unless you set `GATEWAY_SECRET`, it holds the encryption key along with the data.

### One-click cloud deploy

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway)

1. Open the link above and pick a team.
2. Accept the private Blob store.
3. Enter a password of at least 12 characters for `GATEWAY_PASSWORD`.
4. When the deployment is ready, open your new gateway and sign in with that password.

This copies the gateway folder into a repository of your own. Check the [costs and limits](#costs) of the free plan before relying on it.

## First steps

1. Pick a service and choose **Read only** or **Read & write**. You sign in at the provider and come back connected.
2. Under **Connect your tools**, copy the MCP URL `https://<your-gateway>/mcp` and follow the steps for Claude, ChatGPT, Grok Build or VS Code. Approve the app when it sends you back to the dashboard.
3. To connect every coding agent on a Mac or Linux computer at once, install [nikothine](https://nicolas-webdev.github.io/nikothine/docs/getting-started) and run `nikothine gateway connect https://<your-gateway>`.

Access you choose goes into one profile, which new apps and machines are offered by default. Nothing is granted without your choice.

## Configuration

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `GATEWAY_PASSWORD` | one of the two | The password you sign in with. 12 to 256 characters. |
| `GATEWAY_ADMIN_PASSWORD` | one of the two | An owner key of at least 24 random characters. Only this key can create one-time sign-in links for `nikothine gateway login`. |
| `GATEWAY_SECRET` | no | At least 32 random characters. Keys for encryption and signing are derived from it. Without it, the gateway generates one on first start and keeps it in its storage. |
| `BLOB_STORE_ID` or `BLOB_READ_WRITE_TOKEN` | on Vercel | Set by Vercel when you connect the Blob store. |
| `GATEWAY_ORIGIN` | off Vercel | Canonical `https://` origin. On Vercel it defaults to the project's production domain. |
| `GATEWAY_MCP_ORIGIN` | no | A second `https://` origin for MCP. Requires `GATEWAY_ORIGIN`. See [Two domains](#two-domains). |
| `GATEWAY_VERCEL_PROJECT`, `GATEWAY_VERCEL_TEAM` | no | Added to the `vercel connect` commands the dashboard shows. Normally read from Vercel automatically. |

If anything required is missing or weak, browsers see a page that names the variable and how to fix it. Programs get `503 not_configured`, and the log names the variable. On Vercel, environment changes apply after a redeploy.

On Vercel only Production serves. Preview and other deployments refuse every request and never open storage, even when the Blob store is attached to them. Keep the production URL reachable without Vercel Deployment Protection, because apps and machines can't pass a Vercel login. The gateway does its own authentication.

A generated `GATEWAY_SECRET` sits in the same private storage as the data it encrypts, so anyone who can read that storage can read your stored credentials. Set your own `GATEWAY_SECRET` before the first start if you want them apart. Once data exists, the gateway refuses to start if a `GATEWAY_SECRET` you used goes missing, or if you add one later. Changing it makes stored credentials unreadable.

## Sign in

The dashboard follows your browser language by default. Choose System, English or 日本語 in the **Language** menu on the sign-in screen or in the navigation. The choice is saved in this browser.

- **Password.** The value of `GATEWAY_PASSWORD`.
- **Known browsers.** After you sign in, the gateway remembers that browser for 180 days, also after you sign out. It can still sign in with the password while strangers have used up the shared limit on wrong guesses. This alone gives no access.
- **Passkey.** The dashboard suggests one after you sign in, and you can add one any time under **Account**. Passkeys belong to the domain you added them on, so settle on a custom domain first. A passkey also gets you in while password attempts are locked.
- **Extra password.** Optional, at least 12 characters, also under **Account**.
- **From nikothine.** With an owner key saved, choose **Open dashboard** in the app or run `nikothine gateway login`. The key buys a link that works once, for 60 seconds. `GATEWAY_PASSWORD` can't create these links.
- **Stricter separation from agents.** Once you have a passkey, you can remove a locally saved owner key with `nikothine gateway owner forget`.
- **Sign out everywhere** under **Account** ends every dashboard session. The **Sign out** button in the sidebar does the same.

Changing sign-in methods requires a sign-in within the last 15 minutes. Changing or removing a password, or removing a passkey, signs out your other browsers.

### Recovery

If too many wrong passwords locked sign-in, use a passkey or a browser you've signed in from before. On your own server you can lift the lockout without changing anything else:

```sh
docker compose exec gateway node server.mjs unlock   # Docker
npm run unlock                                       # Node.js, with the same GATEWAY_DATA_DIR
```

If you forgot your password or think someone else got into your dashboard, set a new `GATEWAY_PASSWORD` and redeploy (or restart the server). Adding, changing or removing `GATEWAY_PASSWORD` or `GATEWAY_ADMIN_PASSWORD`:

- signs out every browser,
- removes all passkeys and the extra password,
- forgets known browsers,
- clears the lockout from wrong guesses.

Connected services, profiles, paired machines and connected apps are kept. Review **Machines** and revoke anything you don't recognize. With the deploy script, `--rotate-owner-key` replaces the owner key.

## Two domains

Attach both domains to the project and set, for example, `GATEWAY_ORIGIN=https://gateway.example.com` and `GATEWAY_MCP_ORIGIN=https://mcp.example.com`.

- Links and sign-in callbacks use the dashboard domain. Pages on the MCP domain redirect to it.
- `/api` and `/mcp` keep working on every domain of the project, including the old `*.vercel.app` one, so paired machines aren't cut off. The dashboard still opens on those other domains.

## Connectors

### Sign in with OAuth

The gateway signs in to MCP servers itself, using standard MCP authorization. For most services in the catalog you only pick the service and sign in. The gateway finds the provider's authorization server, registers itself, and stores and refreshes the tokens.

- **Custom servers.** Enter the URL of any remote MCP server and the gateway detects whether it needs OAuth, an API key or nothing.
- **Your own OAuth client.** GitHub MCP, HubSpot, Asana and Slack MCP don't register apps automatically. Create an OAuth app with the provider, give it the redirect URL `https://<your-gateway>/oauth/callback`, and enter its client ID and secret. The same fields are under **Other ways to connect** for every service.
- **Approved apps only.** Some providers, such as Figma, Square and Canva, advertise automatic registration but may accept only apps they approved. If registration is refused, the dashboard says so and offers the alternatives. The catalog reflects public metadata checked in January 2027.
- **Scopes.** The gateway requests the scopes the server asks for. What agents may do is decided separately by your profiles.
- **Context7 and Hugging Face** work without an account. Signing in is optional.
- While you sign in again, calls that need approval wait. Finishing or cancelling the sign-in voids earlier approvals. An abandoned sign-in ends by itself after 15 minutes.
- Removing a connector deletes its tokens and asks the provider to revoke them where supported.

### Built-in connectors

For services without an open MCP server, the gateway provides its own tools over the REST API. GitHub and Slack take an API key. Gmail, Google Drive and Google Calendar use an OAuth client of your own.

#### Google write access

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), enable the Gmail, Drive or Calendar API and set up the OAuth consent screen.
2. Create an OAuth client of type **Web application** with the redirect URL `https://<your-gateway>/oauth/callback`.
3. In the dashboard, pick the service, enter the client ID and secret, and choose **Read only** or **Read & write**.

| Service | Read only | Read & write |
| --- | --- | --- |
| Gmail | `gmail.readonly` | `gmail.modify` |
| Google Drive | `drive.readonly` | `drive` |
| Google Calendar | `calendar.readonly` | `calendar.readonly`, `calendar.events` |

One client can serve all three. While the consent screen is in testing, add yourself as a test user. Google then ends access after 7 days; publish the app to avoid that. If you untick a permission on Google's screen, the tools that need it are hidden.

### Vercel Connect connectors

Optional, and only when the gateway runs on Vercel. Vercel Connect holds and refreshes OAuth tokens, so the gateway never stores them. Choose **Other ways to connect** on a service, then **Vercel Connect (advanced)**. You need the [Vercel CLI](https://vercel.com/docs/cli).

```sh
vercel connect discover --connection-method mcp          # services that support MCP
vercel connect create notion --connection-method mcp --name notion
vercel connect attach <connector-id> -e production --project <project>
vercel connect list                                      # shows the connector ID (uid)
```

For a service Vercel doesn't list, pass the MCP host instead, for example `vercel connect create mcp.linear.app --name linear`. `vercel connect create <service> --help` shows what a service supports.

Add `--scope <team>` if you belong to several Vercel teams. The dashboard fills in these commands for you.

- **User** (default for MCP servers): you sign in once from the dashboard. The gateway always uses the fixed subject id `owner`. A token obtained with `vercel connect token` belongs to a different subject and doesn't count.
- **App**: uses the connector's default installation, with no sign-in in the dashboard.
- **Scopes** are optional. Empty means the connector's defaults. When Vercel Connect refuses a request, the dashboard shows its reason.
- While a sign-in is under way, calls that need approval wait. Returning to the dashboard, or choosing **Finish sign-in**, ends it and voids earlier approvals. An abandoned sign-in ends by itself after 15 minutes.

Built-in connectors through Vercel Connect follow [Vercel Connect](https://vercel.com/docs/connect/concepts/tokens), checked January 2027.

| Service | `vercel connect create` | Acts as | Scopes |
| --- | --- | --- | --- |
| Gmail | `google-gmail --connection-method google-child` | User | `gmail.readonly`; with your own client `gmail.modify` |
| Google Drive | `google-drive --connection-method google-child` | User | `drive.readonly`; with your own client `drive` |
| Google Calendar | `google-calendar --connection-method google-child` | User | `calendar.readonly`; with your own client also `calendar.events` |
| GitHub | `github` | App (default) or user | None; the GitHub app's permissions apply |
| Slack | `slack --connection-method slack-app` | App (default) or user | App: the connector's defaults. User: channel, history, user and posting scopes |

Install the GitHub or Slack app while creating the connector. As an app, Slack only reads channels it was invited to. GitHub and Slack also accept an API key. The hosted MCP servers remain in the catalog as **GitHub MCP** and **Slack MCP**.

#### Google through Vercel Connect

Vercel's managed Google connectors (`google-child`) accept only their read-only scope, so that is the default and write tools are hidden. If a connector was saved with other scopes and Vercel refuses them, the gateway falls back to the read-only scope and marks the connector **Read only**.

For write access through Vercel Connect, use your own Google OAuth client:

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), enable the Gmail, Drive or Calendar API and create an OAuth client of type Web application with the redirect URL `https://connect.vercel.com/callback`. Add yourself as a test user if the consent screen is in testing.
2. Save `{"clientId": "…", "clientSecret": "…"}` to a private file and create the connector:

   ```sh
   vercel connect create google --connection-method oauth --name gmail --data @google-oauth.json
   vercel connect attach <connector-id> -e production --project <project>
   ```

3. In the dashboard, choose **Read and write (your own Google OAuth client)** under **Permissions to request** and enter that connector's ID. Custom scopes need your own client too.

## Apps without the CLI

Add `https://<your-gateway>/mcp` as a custom connector in Claude, ChatGPT, Grok Build or any MCP client that supports MCP authorization. The **Connect your tools** panel has the steps for each. The dashboard asks you to approve and pick a profile. Check the address it returns to: apps that register themselves choose their own name. Connected apps are listed under **Machines**, where you can change their profile, add overrides or revoke them. If a client struggles with **Search** mode, give it a profile set to **List all**.

## Permissions

- Everything is denied until granted. The seeded profiles (Development, Design, Business, Personal) start empty. Choosing **Read only** or **Read & write** while connecting a service grants that access in the one profile shown.
- Each connector in a profile gets **None**, **Read** or **Write**. Single tools can be set to always allow, allow with approval, or deny.
- A tool counts as read only when its server marks it `readOnlyHint`. All others are writes. A write is destructive when marked `destructiveHint`, or when unmarked and named like `delete_*`. You can correct any classification under **Connectors → Manage**. Unmarked tools with names like `list_*` are suggested as read-only there; nothing changes until you accept.
- Each agent on a machine has one profile and optional overrides. Overrides win. Setting an override to None also removes per-tool allowances inherited from the profile. Overrides belong to the profile they were made for: deleting that profile, clearing it or switching the agent to another one removes them.
- Approval rules: never, destructive tools, all writes, or every call. The most specific wins: agent override, then the connector inside the profile, then the connector's own rule, then the profile. A per-tool "always allow" skips approval.
- **Resource limits** on a grant map an argument to allowed values or globs (`*`, `?`), such as `repo` → `acme/*`. Every call to that connector must include the argument with an allowed value, even for tools set to always allow. Tools that don't declare the argument are hidden and blocked, and while a limit is active, arguments a tool doesn't declare are refused. In an override, a limit replaces the profile's values for the same argument.
  - Values matched by a glob can't contain `..` path segments, malformed `%` escapes, or `,` and `;` unless the glob has them. In URL globs the host and path are matched separately.
  - Built-in connectors apply a limit to everything it implies. Gmail: `to`, `cc` or `bcc` covers all recipients, and `add` or `remove` covers all label changes. Drive: `folder_id` also confines file tools to files directly in that folder, including moves. Calendar: `calendar_id` covers free/busy lookups, and `attendees` covers people already invited to an event being changed or deleted. GitHub: `base` and `head` also apply when merging. Fields that only carry new content, like a title, can't be limited.
- **Search** mode (default) exposes `list_connectors`, `search_tools`, `get_tool` and `call_tool`. **List all** mode exposes each tool as `connector__tool`. Both use the same enforcement code.

## Costs

Running the gateway with Docker or Node.js has no per-request cost. On Vercel, these prices and limits apply, as published and checked in January 2027:

- [Vercel Blob](https://vercel.com/docs/vercel-blob/usage-and-pricing): **Hobby includes only 10,000 simple operations (reads) and 2,000 advanced operations (writes) a month, and blocks Blob for 30 days when exceeded.** On Pro, reads cost $0.40 and writes $5 per million. For regular use, run it on your own server or on a paid plan.
- [Vercel Connect](https://vercel.com/docs/connect/pricing), only if you use it: $3 per 1,000 token requests on Pro; 500 per month included on Hobby.
- Vercel Functions usage is billed as usual.

On Vercel the gateway saves operations like this:

- Each instance reuses control state for up to 3 seconds when authenticating agents and machines. Dashboard requests and all writes use fresh state.
- Activity is written in batches. The first call after a quiet spell is written at once; later calls on that instance are held for up to 30 seconds or 25 entries. Entries held by an instance that stops abruptly are lost, and other instances show them late.
- Tool lists stay in memory for 10 minutes and are refreshed from the provider once a day. The pending-approval count shown to machines can be 15 seconds old.
- The dashboard stops refreshing by itself after 3 idle minutes.

Measured with three connectors:

| Work | Reads before | Reads now | Writes before | Writes now |
| --- | --- | --- | --- | --- |
| 21 tool calls, one per second | 42 | 8 | 21 | 2 |
| 10 tool calls, 45 seconds apart | 30 | 20 | 10 | 10 |
| Dashboard load | 6 | 2 | 0 | 0 |

Each OAuth token refresh costs two more writes per connector, typically once an hour of use.

## Security model

- **Tokens.** Machine and agent tokens are 256 random bits with an HMAC tag, so forged tokens and pairing requests are refused before storage is read. Only SHA-256 hashes are stored. Tokens are created when the machine collects them and delivered once. Self-hosted, each request re-reads control state. On Vercel another instance may reuse it for up to 3 seconds, so revocation applies within that time. Calls released by an approval always re-check fresh state. A call already running finishes.
- **OAuth.** Authorization code with PKCE S256, audience-bound access tokens for 1 hour, and rotating refresh tokens for 30 days. Reusing a spent refresh token or code revokes the grant. Registrations are signed rather than stored. Client metadata documents are fetched only for a signed-in owner, through the same outbound protections. The consent page loads without the session cookie, which cross-site navigations omit, and then checks the session from the page.
- **Separation.** Machine tokens can read status and revoke themselves. Agent tokens can only use `/mcp`. Neither can administer or approve.
- **Upstream credentials.** API keys, OAuth tokens, client secrets and connector URLs are encrypted with AES-256-GCM and bound to their connector. They are never returned by the API, and a credential echoed by an upstream is redacted.
- **Upstream OAuth.** Discovery follows RFC 9728 and RFC 8414 or OpenID Connect. The advertised resource must match the server and the issuer must match its metadata. Sign-in uses PKCE S256 and the resource indicator (RFC 8707). The `state` value works once, lasts 15 minutes and is bound to the dashboard session that started it. `iss` (RFC 9207) is checked whenever present and required when the provider advertises it. Only one instance refreshes a token at a time. Stored tokens are discarded only when the provider says the grant or client is invalid; other failures are retried later. A client secret you entered is sent only to the issuer it was first used with.
- **Outbound requests.** HTTPS only. Private, loopback, link-local and other reserved ranges are blocked, resolved addresses are checked and pinned for the connection, and redirects are never followed, except a few on the same origin while reading OAuth metadata. Each agent token gets its own upstream session.
- **Hidden tools.** A tool an agent may not use looks exactly like one that doesn't exist.
- **Approvals.** Bound to the agent token, connector and its current credentials, tool and a keyed hash of the canonical arguments. Single use, valid 10 minutes, consumed with compare-and-swap before the call runs. Arguments are stored encrypted only while pending.
- **Activity.** Time, machine, agent, connector, tool, outcome and duration. No arguments or results.
- **Dashboard.** Signed `HttpOnly; Secure; SameSite=Strict` session for 7 days. Signing out ends all sessions. Changes require a matching `Origin` and a CSRF token. Strict CSP, no framing.
- **Sign-in links.** Only the owner key can mint one, never `GATEWAY_PASSWORD`. The ticket holds 256 random bits, travels in the URL fragment so servers and referrers never see it, and is removed from browser history as soon as the page loads. Only its hash is stored. It lasts 60 seconds, is bound to one origin and is consumed with compare-and-swap. It can continue only to known dashboard pages.
- **Passkeys.** WebAuthn with ES256 or RS256 (2048 bits or more). User presence and user verification are required. The gateway checks the challenge, origin, relying party and signature, and refuses a sign counter that doesn't increase. Challenges are signed, last 5 minutes and work once. Attestation isn't requested.
- **Personal password.** Hashed with scrypt (N=2^16, r=8, p=2) and a random salt, after an HMAC keyed from `GATEWAY_SECRET`. With a generated `GATEWAY_SECRET` that key is in the same storage, so scrypt alone protects it there. `GATEWAY_PASSWORD` itself is never stored; the fingerprint that ties sessions to it is derived with scrypt too.
- **Concurrent edits.** Dashboard edits carry a revision. An edit from an out-of-date tab is refused and the page reloads.
- **Rate limits.** 8 wrong passwords or owner keys per IP per 15 minutes, counted per instance. With `GATEWAY_PASSWORD` or a personal password, guesses are also counted durably before they are checked: 5 per IP (IPv6 /48) and 20 overall per 15 minutes, and 60 a day. Someone guessing can exhaust that budget and pause password sign-in from new browsers. A known browser carries a signed cookie tied to the configured password and has its own budget of 5 guesses per 15 minutes and 20 a day. Passkeys and the owner key keep working. See [Recovery](#recovery). 10 pairing starts per IP (IPv6 /64) and 60 overall per 10 minutes, and 300 a day. Once an instance sees a limit reached it refuses further starts without touching storage. OAuth registrations are limited to 10 per IP and 60 overall per 10 minutes per instance. Polling and MCP calls have per-instance limits.
- **Firewall.** On Vercel: The first refused pairing start on each instance and replayed revoked tokens still read storage. Add a rate-limit rule in [Vercel WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting), for example 20 requests per minute per IP on `/api/pair/start`, `/api/owner/link`, `/api/admin/login`, `/api/admin/passkey/*` and `/oauth/register`, and a looser one on `/mcp`.

## Limits

- Tools only. MCP resources, prompts, sampling, elicitation and server notifications aren't forwarded. `outputSchema` is dropped.
- Speaks MCP 2024-11-05 through 2025-11-25. Newer clients fall back to that. Upstreams must support Streamable HTTP with `initialize`; legacy SSE-only servers don't work.
- On MCP servers, resource limits only check the arguments you name. If the same tool reaches other data through another argument, limit that one too. Classification trusts the upstream's annotations.
- A machine adds or restores an agent by asking with `nikothine gateway add <agent>`; you approve it under **Approvals**. Machine tokens have no refresh tokens.
- Built-in connectors cover common actions only. They read text, not PDFs or attachments.
- Anyone can start a pairing, so compare the code before approving. A flood of pairing requests can delay new pairings but doesn't affect paired machines.
- Expired approval arguments are erased the next time approvals are read or written.
- Activity is best effort: if recording fails, the call still succeeds.
- Upstream servers must be reachable on the public internet over HTTPS, also when self-hosting.
- Upstream calls time out after 50 s. Responses are capped at 3 MB and requests at 1 MB. Gated calls accept up to 16 KB of arguments.
- 50 connectors, 500 tools per connector, 30 profiles, 50 machines, 30 OAuth apps, 10 pending approvals per agent, 500 activity entries, 10 passkeys.

## Troubleshooting

- **"Finish setting up your gateway".** Follow the page. Usually `GATEWAY_PASSWORD` is shorter than 12 characters, the Blob store is missing, or the project wasn't redeployed.
- **"This is a preview deployment".** Open the production address.
- **"Too many wrong passwords".** Use a passkey or a browser you've signed in from before, wait, or see [Recovery](#recovery).
- **A service refuses to register the gateway.** The provider may allow only approved apps. Use an API key or your own OAuth client if it offers one.
- **Read only shows no tools.** The server doesn't mark tools as read-only. Open **Manage** on the connector and mark the right ones.
- **Machines can't connect, or you see a Vercel login.** Turn off Deployment Protection for the production domain.
- **Self-hosted sign-in says cross-origin requests aren't allowed.** Open exactly the address in `GATEWAY_ORIGIN`.
- **The deploy script reports an unknown option.** Update the Vercel CLI with `npm i -g vercel@latest`.
- **The build fails.** Run `vercel inspect <deployment> --logs --scope <team>`.
- **Everything stopped after heavy use on Hobby.** Vercel Blob may have hit its monthly limit. See [Costs](#costs).
- **A connector needs sign-in.** Choose **Sign in** next to it under **Connectors**.

More answers are in [troubleshooting](https://nicolas-webdev.github.io/nikothine/docs/troubleshooting). Report bugs in [GitHub issues](https://github.com/nicolas-webdev/nikothine/issues) and security problems through [private vulnerability reporting](https://github.com/nicolas-webdev/nikothine/security/advisories/new).

### Check a deployment

`scripts/live-check.mjs` exercises a deployed gateway end to end: sign-in, upstream OAuth discovery, pairing through the CLI, concurrent calls, resource limits, adding an agent later, approvals, revocation, and the OAuth flow for apps. It reads your password or owner key from stdin.

```sh
node scripts/live-check.mjs https://gateway.example.com https://gateway.example.com "$(command -v nikothine)" < password.txt
```

The second argument is the MCP origin if you use two domains. Leave out the CLI path to skip the checks that pair a machine. The script adds a temporary DeepWiki connector, profile, machine and OAuth app named `live-check-…` and removes them afterwards. It runs the CLI in a throwaway home. Its calls stay in **Activity**, and it signs out at the end, which ends all your dashboard sessions.

## Deploy with the script

The script is an alternative to the one-click deploy on Vercel. It generates `GATEWAY_SECRET` and an owner key, so `nikothine gateway login` works. You need Node.js 24 or later and a current [Vercel CLI](https://vercel.com/docs/cli): `npm i -g vercel@latest`.

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
node apps/gateway/scripts/deploy.mjs
```

The script asks which Vercel team and project to use, then:

1. Creates the project with its root directory set to `apps/gateway`.
2. Creates a private Vercel Blob store and connects it to Production.
3. Generates `GATEWAY_SECRET` and `GATEWAY_ADMIN_PASSWORD` (your owner key) and sets them as sensitive Production variables. Values go to the Vercel CLI on standard input, never on the command line.
4. Uploads only the files the gateway needs, deploys to Production and waits until the gateway answers.
5. On macOS, hands the owner key to `nikothine gateway owner save`, which keeps it in your Keychain. Elsewhere, or if that isn't possible, it shows the key once. Save it in a password manager.
6. Opens the dashboard with a one-time sign-in link on macOS. On Linux it prints the link instead, so the link never appears in a process list.

The script writes nothing into your checkout. Add `--dry-run` to preview the steps.

| Flag | Effect |
| --- | --- |
| `--team <slug>`, `--project <name>` | Choose the Vercel team and project. The default project is `nikothine-gateway`. |
| `--yes` | Run without questions. Required outside a terminal. |
| `--region <id>` | Region of a new Blob store, such as `fra1`. Default `iad1`. |
| `--origin <url>` | Use this address for the gateway instead of the one Vercel reports. |
| `--no-open`, `--print-link` | Skip the sign-in link, or print it instead of opening it. |
| `--owner-key-file <path>` | Write a new owner key to a new private file. |
| `--rotate-owner-key` | Replace the owner key. See [Recovery](#recovery). |

For automation, set `VERCEL_TOKEN` and run `node apps/gateway/scripts/deploy.mjs --yes --team <slug> --no-open --owner-key-file <path>`.

### Update

```sh
git pull
node apps/gateway/scripts/deploy.mjs
```

Choose the same project. The script reuses the project, storage and secrets and deploys the new code. It never replaces an existing `GATEWAY_SECRET`. On a project made with the Deploy Button it keeps your password and adds no secrets. To go back, use Instant Rollback in the Vercel project.

### Deploy by hand

1. Import the repository into Vercel. For the full nikothine repository, set **Root Directory** to `apps/gateway`. `vercel.json` sets the framework to Other and the build command to `npm run vercel-build`, which checks types and builds. The tests run in CI.
2. Attach a **private** Vercel Blob store to the project for Production (Storage → Create → Blob → Private).
3. Add `GATEWAY_PASSWORD` for Production.
4. Deploy and open the production URL.

## Remove a gateway

Run `nikothine gateway disconnect` (and `nikothine gateway owner forget` if you saved a key) on each machine, revoke access at the services you connected, then delete the Vercel project and its Blob store, or the container and its volume.

## Development

Run these in this folder. `pnpm` works too.

```sh
npm install
npm run dev                          # http://127.0.0.1:4410, prints a password and a sign-in link
GATEWAY_DEV_AUTOPAIR=1 npm run dev   # pairings approved for all agents
GATEWAY_DEV_DEMO=1 npm run dev       # demo data for screenshots
GATEWAY_DEV_DEMO=new npm run dev     # an empty gateway with simulated services
GATEWAY_DEV_PORT=4500 npm run dev    # another port
npm run check
npm test
npm run build
npm run build:server
```

The dev server keeps state in memory and includes a mock connector `sample` (`list_files`, `read_file`, `write_file`, `delete_file`, `echo`; `hello.txt` exists). `delete_file` needs approval. Vercel Connect is off in dev unless `VERCEL_OIDC_TOKEN` is set. To try passkeys, open `http://localhost:<port>`, because browsers don't allow them on IP addresses.

`GATEWAY_DEV_DEMO=1` loads sample connectors, profiles, machines, a pending approval and activity, and contacts no outside service. Signing in to a service returns at once. `GATEWAY_DEV_DEMO=new` starts empty, to try the first-run flow. Set `GATEWAY_PASSWORD` to try password sign-in. Only the dev server contains this code, and it refuses to start in demo mode on Vercel or with `NODE_ENV=production`. `GATEWAY_DEV_PORT` falls back to `PORT`.

`npm run build` writes a [Build Output API v3](https://vercel.com/docs/build-output-api) bundle to `.vercel/output`. One Node.js function serves every path, including nested routes and `/.well-known/*`. `npm run build:server` writes the standalone server to `dist/server/index.mjs`. The dashboard is bundled into both.

This folder builds on its own. After changing a dependency, update both `pnpm-lock.yaml` here (run `pnpm install --lockfile-only --ignore-workspace`) and the one at the repository root.
