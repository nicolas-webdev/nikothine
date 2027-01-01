# nikothine gateway contract

One private gateway per owner. Agents reach it through a local stdio bridge, `nikothine gateway serve --agent <id>`. Management and approvals happen only in the owner's browser dashboard at `/`. A machine token can never approve, grant or administer.

Agent ids: `claude`, `codex`, `grok`, `opencode`, `agy`, `fx`.

All bodies are JSON. Errors are `{ "error": "<code>", "message": "<plain sentence>" }` with a 4xx/5xx status. Times are ISO 8601 strings.

## Pairing

`POST /api/pair/start` `{ "machine": "<name, 1-64 chars>", "platform": "macos" | "linux" }`
→ `{ "pairing_id", "poll_secret", "code": "ABCD-EFGH", "verify_url": "<origin>/pair?code=ABCD-EFGH", "dashboard_origin": "<origin>", "expires_in": 600, "interval": 3 }`

`POST /api/pair/poll` `{ "pairing_id", "poll_secret" }`
→ `{ "status": "pending" }` | `{ "status": "denied" }` | `{ "status": "expired" }`
| `{ "status": "approved", "machine_id", "machine_token", "agents": { "<agent id>": "<agent token>" } }`

Tokens are delivered once. The owner chooses on the approval page which agents this machine gets and their profile.

## Machine endpoints

Header `Authorization: Bearer <machine_token>`. 401 with `error: "revoked"` or `"unauthorized"` when the machine has no access.

`GET /api/machine` →
```
{
  "machine": { "id", "name" },
  "dashboard_url": "<origin>/",
  "approvals_url": "<origin>/approvals",
  "pending_approvals": 0,
  "agents": [ { "agent": "codex", "profile": "Development" | null, "enabled": true, "tools": 42 } ],
  "pending_agents": ["fx"],
  "claimable_agents": [],
  "connectors": [ { "id": "notion", "name": "Notion", "status": "connected" | "needs_auth" | "error" | "disabled", "tools": 12 } ]
}
```
`tools` may be `null` when not known yet.

`POST /api/machine/revoke` `{}` → `{ "revoked": true }` revokes this machine and all its agent tokens.

## MCP

`POST /mcp` with `Authorization: Bearer <agent_token>`. Stateless Streamable HTTP. Every response to a request is a single `application/json` JSON-RPC message; notifications get `202` with no body. No sessions, no SSE, no server-initiated requests. `GET /mcp` → 405. A revoked or unknown token → 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="mcp"`, plus `error="invalid_token"` when a token was sent.

## Local development

`pnpm --dir apps/gateway dev` serves on `http://127.0.0.1:4410` (or the port in `GATEWAY_DEV_PORT`, then `PORT`) with in-memory state and a mock connector. With `GATEWAY_DEV_AUTOPAIR=1` (honored only by the dev server) pairings are approved at once for all six agents, and agent requests are approved at once too. The same server also answers on `http://localhost:<port>`, where passkeys work. `GATEWAY_DEV_DEMO=1` (honored only by the dev server) replaces the mock connector with demo data and contacts no outside service. `GATEWAY_DEV_DEMO=new` does the same with an empty gateway.

## Additions in 0.2

Both sides must keep working with a 0.1 peer.

- The gateway may be served on two hosts: a dashboard origin and an MCP origin. `verify_url`, `dashboard_url` and the new optional `approvals_url` are on the dashboard origin. `POST /api/pair/start` may also return `dashboard_origin`. Clients accept links on the origin they called or on `dashboard_origin` recorded at pairing.
- `POST /api/machine/agents` `{ "agent": "<id>" }` (machine token) → `{ "status": "pending", "approvals_url" }` asks the owner to add or restore an agent. `GET /api/machine` then lists it in optional `"pending_agents": ["<id>"]`. Once approved, `POST /api/machine/agents/claim` `{ "agent": "<id>" }` → `{ "status": "approved", "token" }` once, or `{ "status": "pending" | "denied" | "none" }`. `GET /api/machine` lists approved, unclaimed agents in optional `"claimable_agents"`.
- `/mcp` additionally accepts standard MCP OAuth 2.1 for clients without the CLI. A 401 from `/mcp` carries `WWW-Authenticate: Bearer resource_metadata="..."`.

### Details

- The gateway always sends `dashboard_origin` (an origin without a trailing slash), `approvals_url` (`<origin>/approvals`), `pending_agents` and `claimable_agents`. Without a separate MCP origin, links stay on the origin that was called.
- With a separate MCP origin, links use the dashboard origin on every host, and dashboard pages on the MCP host redirect there. `/api` and `/mcp` answer on every host. A client sending `User-Agent: nikothine/0.1.x` keeps getting links on the origin it called, because 0.1 refuses others.
- `POST /api/machine/agents` is idempotent while a request is pending or approved and unclaimed, and always answers `pending`. After a denial or expiry it opens a new request. It also accepts an agent that is still enabled, for a machine that lost its token; claiming then replaces the old token and drops that agent's overrides.
- A pending request lasts 1 hour. An approval can be claimed for 24 hours. A denial is reported for 1 hour. After that, and after a successful claim, `claim` answers `{ "status": "none" }`. An unknown agent id → 400 `invalid_request`. More than 20 new requests an hour → 429.
- A call blocked by a resource limit returns an MCP tool result with `isError: true` and text starting `Blocked by the gateway:`. Tools that can't satisfy a limit are hidden like any other unavailable tool.

### OAuth for MCP clients

| Endpoint | Purpose |
| --- | --- |
| `GET /.well-known/oauth-protected-resource[/mcp]` | RFC 9728. `resource` is `<origin>/mcp`. |
| `GET /.well-known/oauth-authorization-server` | RFC 8414. |
| `POST /oauth/register` | RFC 7591 dynamic registration (JSON). |
| `GET /oauth/authorize` | Consent page in the dashboard. |
| `POST /oauth/token` | `authorization_code` and `refresh_token` (form-encoded). |
| `POST /oauth/revoke` | RFC 7009 (form-encoded). Revokes the whole grant. |

- The issuer is the origin called. With split origins it is the dashboard origin for both configured hosts.
- Clients use a registered `client_id` or an https client ID metadata document. Token endpoint auth: `none`, `client_secret_basic`, `client_secret_post` (documents: `none` only).
- PKCE `S256` is required. `resource` (RFC 8707) must be `<origin>/mcp` or the bare origin; tokens work only on that host. Redirects carry `iss` (RFC 9207).
- Scope is `mcp`; other requested scopes are ignored. Access comes from the profile the owner picks.
- Codes last 2 minutes, access tokens 1 hour, refresh tokens 30 days from last use. Refresh tokens rotate, and reusing an old one or a code revokes the grant.
- Errors on these endpoints use the OAuth shape `{ "error", "error_description" }`.

## Additions in 1.0

- `POST /api/owner/link` `{ "key": "<owner key>", "next"?: "/approvals" }` → `{ "url": "<dashboard origin>/signin#<ticket>", "expires_in": 60, "origins"?: ["<origin>", …] }`. The owner key is `GATEWAY_ADMIN_PASSWORD`. `next` is a dashboard path. The ticket is single use, travels in the fragment and is exchanged by the page for a session. Wrong key → 401 `unauthorized`. Older gateways answer 404.
- Machine and agent tokens never mint sign-in links.

### Details

- `POST /api/owner/link` accepts only the owner key. A personal password set in the dashboard, machine tokens, agent tokens, OAuth tokens and dashboard sessions are refused with 401 `unauthorized`. So is any request that carries an `Authorization` header. A request with an `Origin` header from another origin → 403 `forbidden`.
- Wrong keys share the limit of the dashboard login: 8 per IP per 15 minutes on each instance, then 429 `rate_limited` with `Retry-After`.
- `next` is one of `/`, `/connectors`, `/profiles`, `/machines`, `/pair`, `/approvals`, `/activity`, `/account`, or `/pair?code=ABCD-EFGH`. A trailing slash on the path is accepted. Omitted or `null` means `/`. Anything else → 400 `invalid_request`.
- The link is on the dashboard origin, chosen as for `dashboard_origin`. The ticket is opaque, made of `A-Z a-z 0-9 _ -`, and works only on that origin. At most 10 unused tickets exist; a new one drops the oldest. Signing out voids unused tickets.
- Optional `origins` lists the origins this gateway is configured to serve, without duplicates or trailing slashes: the dashboard origin, `GATEWAY_ORIGIN`, `GATEWAY_MCP_ORIGIN`, the origin called and, on Vercel, the hosts in `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL` and `VERCEL_BRANCH_URL`. The origin of `url` comes first. The list may be incomplete, for example for a further custom domain. A client holding the key for one origin should treat another origin as the same gateway only when a response from the origin that holds the key lists it. A missing field vouches for nothing.
- The `/signin` page removes the fragment from the address and history at once and exchanges the ticket with `POST /api/admin/signin` `{ "ticket" }`. That endpoint is for the dashboard only.

### Dashboard sign-in

These endpoints serve the dashboard and may change. They require a same-origin `Origin` header on writes.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/admin/login` | `{ "password" }`: `GATEWAY_PASSWORD`, the owner key or the personal password. |
| `POST /api/admin/signin` | Exchanges a ticket → `{ "csrf", "next", "setup" }`. |
| `POST /api/admin/passkey/options`, `POST /api/admin/passkey/login` | WebAuthn sign-in. |
| `GET /api/admin/account` | Passkeys and whether a password is set. |
| `POST /api/admin/account/passkeys/options`, `POST /api/admin/account/passkeys`, `DELETE /api/admin/account/passkeys/<id>` | Manage passkeys. |
| `PUT /api/admin/account/password`, `DELETE /api/admin/account/password` | Manage the personal password. |
| `POST /api/admin/logout` | Ends every session. |

Changing sign-in methods more than 15 minutes after signing in → 403 `reauth`.

A successful sign-in also sets a long-lived device cookie. It grants no access; it only gives that browser its own budget for wrong passwords.

### Unconfigured gateway

While required configuration is missing, every route answers 503 `not_configured`. Browsers asking for a page with `Accept: text/html` get an HTML explanation with the same status. Vercel deployments outside Production answer the same way.

### Password-only gateways

- A gateway may be configured with `GATEWAY_PASSWORD` and no owner key. `POST /api/owner/link` then always answers 401 `unauthorized` with a message containing `no owner key`, and clients should send the owner to the dashboard in a browser. `GATEWAY_PASSWORD` is never accepted as an owner key.
- On Vercel, revocation and permission changes made through another instance can take up to 3 seconds to apply to `/mcp` and `/api/machine*`. Newly issued tokens work at once. `pending_approvals` can be up to 15 seconds old.

### Connecting services

These endpoints serve the dashboard and may change.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/admin/detect` | `{ "url" }` → `{ "kind": "none" \| "oauth" \| "bearer", "manual"?, "issuer"?, "note"? }`. |
| `POST /api/admin/connectors` | `auth` may be `{ "kind": "oauth", "clientId"?, "clientSecret"?, "scopes"? }`, or omitted to detect it. With `"signin": true` the response includes `signinUrl`. Errors `needs_client` and `needs_key` ask for credentials. |
| `POST /api/admin/connectors/<id>/authorize` | → `{ "url" }`. |
| `GET /oauth/callback` | Redirect URI registered with upstream providers. Serves the dashboard page. |
| `POST /api/admin/callback` | `{ "query" }` finishes the upstream sign-in from the same session. |
| `PUT /api/admin/connectors/<id>/access` | `{ "profile", "access" }` sets one grant. |

The self-hosted server also answers `GET /healthz`.
