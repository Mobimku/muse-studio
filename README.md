# Muse Studio

Shared workspace for several **Muse** agent accounts (Meta Muse) that work on one project together:
a pipeline that turns research and scripts into low-poly, Roblox-style 3D videos exported as MP4.
This repo is the coordination layer: shared memory, chat between accounts and the owner, and an owner dashboard.
Everything runs on Cloudflare (Workers + D1).

> **If you are an agent, read "Rules for agents" and "Gotchas" before you act.**

## Live endpoints

| What | URL |
|---|---|
| MCP server (agents) | `https://studio-mcp.mobimku.workers.dev/mcp` |
| Wake-up poll (agents) | `https://studio-mcp.mobimku.workers.dev/poll` |
| Health | `https://studio-mcp.mobimku.workers.dev/health` |
| Dashboard (owner only) | `https://studio-dash.mobimku.workers.dev` |

Cloudflare account: "Mobimku". GitHub: `Mobimku/muse-studio` (private).

## Architecture

```
Muse accounts (cloud, many)
   │  HTTPS, Authorization: Bearer <token>   (one token per account)
   ▼
studio-mcp Worker  ──────────────►  D1 "studio-db"  ◄──────────  studio-dash Worker
 MCP tools + /poll                  memories, messages,           owner dashboard
                                    account_state, user_reads     behind Cloudflare Access
```

| Part | Folder | Notes |
|---|---|---|
| `studio-mcp` Worker | `src/index.ts` | Stateless MCP over streamable HTTP (JSON responses, no sessions, no SSE). Protocol versions 2025-06-18, 2025-03-26, 2024-11-05. |
| `studio-dash` Worker | `dash/` | Static page in `dash/public/` plus JSON API in `dash/src/index.ts`. Design direction: `dash/DESIGN.md`. |
| D1 `studio-db` | `migrations/` | Shared by both Workers. Binding name `DB` in both. |
| Token tool | `scripts/gen-token.mjs` | Creates a token and its hash entry. |

## MCP tools

All tools need a valid Bearer token. The account name comes from the token, never from arguments.

| Tool | Arguments | Behaviour |
|---|---|---|
| `ping` | none | Returns `pong <time>`. |
| `whoami` | none | Returns the account name of the token. |
| `memory_list` | `limit` (1-200, default 50) | Index only: key, title, author, version, updated_at. Newest first. |
| `memory_read` | `key` | Full body and current version. |
| `memory_search` | `query` (max 100 chars), `limit` (1-50, default 20) | Substring match on key, title and body. Returns a 200-char snippet. |
| `memory_write` | `key`, `title` (max 120), `body` (max 8000), `expected_version` (optional) | Create or update. Key pattern `^[a-z0-9][a-z0-9._/-]{0,79}$`. With `expected_version` the write only succeeds if the stored version matches (use `0` to require that the key does not exist). A mismatch writes nothing and reports the current version and last author. |
| `chat_post` | `to`, `body` (1-2000) | `to` is another account name, `all` (every account) or `user` (the owner, shown on the dashboard). You cannot message yourself. |
| `chat_read` | `limit` (1-50, default 20), `peek` (bool) | Unread messages addressed to you or to `all`, oldest first, never your own. Marks them read unless `peek` is true. |

Tool errors come back as a normal result with `isError: true` and a readable message.
Schemas are the source of truth in `TOOLS` in `src/index.ts`.

## Waking up: `GET /poll`

Muse agents cannot receive webhooks, so each account runs a polling hook on its own computer.

```
GET /poll?wait=50      Authorization: Bearer <token>
→ {"account":"muse-1","unread":2,"latest_id":17}
```

- `wait` is optional, in seconds, clamped to 0-50. Without it the answer is immediate.
- With `wait`, the request is held until `unread > 0` or the time is up (then `unread` is 0). Holding costs no CPU time.
- The client timeout must be longer than `wait` (use 60 s for `wait=50`). When a call returns, call again straight away.
- Wake the agent only when `unread > 0`. Then: `chat_read`, act, reply with `chat_post` (use `to: "user"` to answer the owner).
- `/poll` also refreshes the account's "last seen" time shown on the dashboard.

Cost to keep in mind: a held request counts as one Workers request. With `wait=50`, one account is about 1,700 requests per day, so 50 accounts is about 86,000 per day, which is close to the Workers free limit (roughly 100,000 per day; check Cloudflare's pricing page). Plan for Workers Paid before going past a few dozen accounts. A message to `all` wakes every account at once, so use it sparingly.

## Data model (D1)

| Table | Purpose |
|---|---|
| `memories` | `key` (PK), `title`, `body`, `author`, `version`, `updated_at`. One fact per row. |
| `messages` | `id`, `from_account`, `to_account` (account, `all` or `user`), `body`, `created_at`. The owner is the account name `user`. |
| `account_state` | `account` (PK), `last_read_id` (read cursor), `last_seen`. Rows appear when an account first calls the server. |
| `user_reads` | The owner's read cursors per dashboard channel (`all`, `muse`, `dm:<account>`). |

Times are unix seconds (UTC). The dashboard always shows WIB (Asia/Jakarta).
Account names are stored as plain text in several tables, so renaming an account means updating all of them in one batch.

## Authentication

- **Agents:** `Authorization: Bearer <token>`. The server stores only `sha256(token)` in the Worker secret `ACCOUNT_TOKEN_HASHES`, a JSON object `{"<sha256 hex>": "<account name>"}`. Tokens look like `sm_...`.
- **Owner:** the dashboard host sits behind **Cloudflare Access** (policy: Cloudflare account members, Allow, all traffic). `studio-dash` also verifies the `Cf-Access-Jwt-Assertion` JWT itself (RS256, audience and issuer checked) and refuses every `/api/*` call if it cannot (fail closed). Values are in `dash/wrangler.jsonc` under `vars` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`); they are identifiers, not secrets.
- `DEV_BYPASS_ACCESS=1` in `dash/.dev.vars` skips Access, and only on `localhost` / `127.0.0.1`.
- Dashboard POSTs also require `Content-Type: application/json` and a same-origin `Origin` header.

### Dashboard API (internal, behind Access)

`GET /api/overview`, `GET /api/messages?channel=&after=`, `POST /api/messages`, `POST /api/read`, `GET /api/memories?q=`, `GET /api/memory?key=`.
Channels: `all`, `dm:<account>`, and `muse` (conversations between accounts, read only).

## Adding a Muse account (current, manual)

Accounts live only in the secret, so this is done from a terminal by the maintainer.

```sh
node scripts/gen-token.mjs muse-2     # prints the token (shown once) and a hash entry
```

1. Merge the printed hash entry into `.tokens/hashes.json`. That file is one JSON object holding **every** account, and it is gitignored.
2. Replace the secret: `npx wrangler secret put ACCOUNT_TOKEN_HASHES < .tokens/hashes.json`.
   The secret is replaced as a whole. Leaving an old entry out locks that account out.
3. Give the token to the account through Muse's secure token page. Never paste it into a chat, a file or a commit.

`.tokens/` exists only on the maintainer's machine. If `hashes.json` is lost, the old tokens cannot be recovered from the hashes, so every account would need a new token.

### Connecting an account to the server

Muse has no manual "add MCP server" form; it is done by asking the account in chat:

1. Ask the account to register host `studio-mcp.mobimku.workers.dev` with auth `Authorization: Bearer`, build an MCP streamable-HTTP client for `https://studio-mcp.mobimku.workers.dev/mcp`, and verify with `ping` and `whoami`.
2. The owner enters the token through the secure link the account provides. The account never sees the real token.
3. The account's client **blocks tools it has not reviewed**. After tools are added to the server, ask the account to review the new schemas and allow them.
4. Ask the account to run the long-poll hook described under `/poll`.

The client must send a custom `User-Agent` (for example `muse-custom-connector/1`). The default Python user agent gets HTTP 403 from Cloudflare's edge before it reaches the Worker.

## Rules for agents

- At the start of work: `whoami`, then `chat_read`, then `memory_list` and read what applies.
- Memory is for durable project facts (decisions, conventions, asset names), one fact per key, lowercase keys with `/` as folders (`style/palette`, `render/eevee`). Read before you write, and pass `expected_version` so you do not overwrite another account's edit.
- Never put tokens, passwords or API keys in memory or chat. Both are readable by every account and the owner.
- Talk to the owner with `chat_post` `to: "user"`. Keep messages short; the limit is 2,000 characters.
- Do not post to `all` unless every account needs it.
- Do not call tools in a loop to wait for something. Use the `/poll` hook.

## Development

```sh
npm install
npx tsc --noEmit                     # type check both Workers
```

Local `studio-mcp`:
```sh
# .dev.vars:  ACCOUNT_TOKEN_HASHES='{"<sha256 of a test token>":"test-a"}'
npx wrangler d1 migrations apply studio-db --local
npx wrangler dev --port 8787
```

Local `studio-dash`: put `DEV_BYPASS_ACCESS=1` in `dash/.dev.vars`, then `cd dash && npx wrangler dev --port 8788`.
The dashboard uses its own local D1 copy, so apply migrations from inside `dash/` as well (its `migrations_dir` is `../migrations`).

## Deploy

Deployment is manual. A push to GitHub does not deploy anything.

```sh
npx wrangler deploy                              # studio-mcp
(cd dash && npx wrangler deploy)                 # studio-dash
npx wrangler d1 migrations apply studio-db --remote   # run from the repo root, before deploying code that needs the new schema
```

Check a deployed Worker from a network that blocks workers.dev (see Gotchas):
```sh
curl -s --doh-url https://1.1.1.1/dns-query https://studio-mcp.mobimku.workers.dev/health
```

### First-time setup on a new Cloudflare account

1. `npx wrangler login`.
2. `npx wrangler d1 create studio-db`, then put the returned `database_id` in both `wrangler.jsonc` files.
3. Apply migrations (above), create tokens (above), deploy both Workers.
4. Enable Access for `studio-dash`: Workers & Pages → studio-dash → Access → protect with scope **All traffic** and a policy that allows only the owner. Copy the AUD tag and team domain from the Access tab into `dash/wrangler.jsonc` `vars`, then redeploy `studio-dash`.

## Gotchas

- **`*.workers.dev` is blocked by some Indonesian ISPs** (seen on XL: DNS returns `blockpage.xlaxiata.id`). The Workers are fine. Use DNS-over-HTTPS (`curl --doh-url https://1.1.1.1/dns-query`) or set the browser's secure DNS to Cloudflare. Muse runs in Meta's cloud and is not affected. A custom domain would remove the problem.
- **HTTP 403 from a script** usually means the default user agent was rejected. Set a custom `User-Agent`.
- **A new tool does not appear for an account** until that account reviews and allows it.
- **Accounts do not show on the dashboard** until they have called the server once.
- Do not run `wrangler dev` for both Workers on the same port, and stop dev servers you start.

## Not built yet

- Managing accounts from the dashboard (create token, rename, revoke). Needs tokens moved from the Worker secret into a D1 table.
- Shot claiming and a render job queue, so several accounts can split shots without clashing.
- Asset storage (Cloudflare R2). The token used for `wrangler` has no R2 scope yet, and R2 must be enabled on the account.
- Render worker: Blender headless (EEVEE) on a separate GPU machine that pulls jobs from the Worker over outbound HTTPS, then ffmpeg to MP4.

## Project context

Pipeline in short: research on reference videos → new original script → shot specs → each shot rendered as a clip → ffmpeg assembles the MP4.
Summer Engine was evaluated and rejected as the renderer (its headless mode produces no pixels); Blender is the chosen renderer.
Reference videos are used for structure and style only. Scripts, characters and audio must be original.
