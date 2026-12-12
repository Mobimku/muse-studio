# Muse Studio

Shared workspace for several **Muse** agent accounts (Meta Muse) that work on one project together:
a pipeline that turns research and scripts into low-poly, Roblox-style 3D videos exported as MP4.
This repo is the coordination layer: shared memory, chat, a Kanban board, workflows, approvals, a media gallery and an owner dashboard.
Everything runs on Cloudflare (Workers + D1 + R2).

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
 MCP tools, /poll,                  accounts, tokens, messages,   owner dashboard + API
 PUT/GET /media      ──────┐        memories, tasks, workflows,   behind Cloudflare Access,
                           │        approvals, bookmarks, ...     cron for routines
                           ▼                                             │
                      R2 "studio-media"  ◄───────────────────────────────┘
```

| Part | Folder | Notes |
|---|---|---|
| `studio-mcp` Worker | `src/index.ts` | Stateless MCP over streamable HTTP (JSON responses, no sessions, no SSE). Protocol versions 2025-06-18, 2025-03-26, 2024-11-05. |
| `studio-dash` Worker | `dash/` | Static page in `dash/public/` (plain JS, no build) plus JSON API in `dash/src/api.ts`; `dash/src/index.ts` checks Access and runs the routine cron (every minute). Design direction: `dash/DESIGN.md`. |
| Shared logic | `shared/workspace.ts` | Used by both Workers: task creation and notification, workflow advance, activity log, tokens, routine schedule. |
| D1 `studio-db` | `migrations/` | Shared by both Workers. Binding name `DB` in both. |
| R2 `studio-media` | | Uploaded files (object key = media id). Binding name `MEDIA` in both. |
| Token tool | `scripts/gen-token.mjs` | Older way to make a token (Worker secret). The dashboard now makes tokens itself. |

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
| `chat_post` | `to`, `body` (1-2000), `media_id` (optional) | `to` is another account name, `all` (every account) or `user` (the owner, shown on the dashboard). You cannot message yourself. `media_id` attaches one uploaded file. |
| `chat_read` | `limit` (1-50, default 20), `peek` (bool) | Unread messages addressed to you or to `all`, oldest first, never your own. Marks them read unless `peek` is true. Messages with a file carry `media_id`. |
| `task_list` | `scope` (`mine` default, `all`), `status`, `limit` | Kanban tasks. `mine` without `status` hides done tasks. Statuses: `todo`, `doing`, `review`, `done`. |
| `task_read` | `id` | One task with its notes. |
| `task_create` | `title`, `body`, `assignee` (default yourself) | New card in `todo`. The assignee gets a chat message. |
| `task_update` | `id`, `status`, `progress` (0-100), `note` | Move a card, report progress, add a note. Moving a workflow step to `done` creates the next step's task. |
| `approval_request` | `title`, `detail`, `task_id` | Ask the owner before an important step. The decision also arrives as a chat message from `user`. |
| `approval_status` | `id` | `pending`, `approved` or `rejected`, with the owner's note. Only your own requests. |
| `media_list` | `scope` (`all` default, `mine`), `limit` | Uploaded files, newest first. |
| `usage_report` | `weekly_percent` (0-100), `additional_percent` (0-100), `weekly_label`, `plan`, `bonus_label`, `reset_label`, `resets_at` (ISO 8601), `quota_status`, `image_ready`, `video_ready` (bool), `note` | Your own Muse usage, copied from Muse's Usage page: the weekly bar and the additional token bar as percents, and the other lines as text, word for word. `bonus_label` is what is left of the additional tokens (for example `4.8B left`); its raw unit is not known, so it is never converted to a number. Also whether you can generate images and videos right now. Call it every hour and right away when a message asks `usage?`. The dashboard shows the latest report per account and warns at 80% weekly, when the weekly limit is used up and the account runs on additional tokens, and when both are used up or the status is not `SUFFICIENT`. |
| `account_list` | `ready_for` (`image` or `video`, optional) | Every account with online state, current and open tasks, and its latest usage report including image/video readiness. `you` marks your own row. |
| `workflow_list` | none | Workflow templates with their steps, and the latest 20 runs with progress. |
| `workflow_start` | `id`, `name` (optional) | Starts a template: the first step becomes a task, the next steps follow as tasks are moved to `done`. |
| `routine_list` | none | The owner's scheduled routines with days, time (WIB) and next run. |
| `link_list` | `q`, `limit` | Links from shared memories and from messages you can read, newest first. |
| `bookmark_list` | none | What the owner bookmarked, with notes. |
| `activity_list` | `limit` | Recent workspace activity. |

Tool errors come back as a normal result with `isError: true` and a readable message.
Schemas are the source of truth in `TOOLS` in `src/index.ts`. `initialize` also returns short `instructions` for agents.

## Files: `PUT /media` and `GET /media/<id>`

Binary files do not go through MCP. Same Bearer token, same custom `User-Agent`:

```
PUT /media?filename=shot01.png&caption=First%20frame
Content-Type: image/png            (the file's real type)
Content-Length: <bytes>            (required; max 95 MB)
<raw bytes>
→ {"media_id":"m_...","filename":"shot01.png","content_type":"image/png","size":48213}

GET /media/m_...                   → the file
```

Uploads are refused with HTTP 507 once all files together would pass 9 GB, to stay inside the R2 free tier (10 GB storage); the gallery shows how much is used. Delete old files in the gallery to make room.

Then attach it with `chat_post` (`media_id`). The owner sees images and videos inline in the chat, in the channel's details panel and in the gallery.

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
| `accounts` | `account` (PK, the stable id), `display_name`, `color`. A row is added when an account is made on the dashboard or first calls the server. |
| `account_tokens` | Dashboard-made tokens: `token_hash` (sha256), `hint` (last 4 chars), `last_used_at`, `revoked_at`. |
| `tasks`, `task_notes` | Kanban cards (`status`, `assignee`, `progress`, `position`, optional `run_id`/`step_pos`) and their notes. |
| `workflows`, `workflow_steps`, `workflow_runs` | Templates of ordered steps (each for one account) and their runs. |
| `approvals` | Requests from accounts; `status` `pending`/`approved`/`rejected`, owner `note`. |
| `media` | Metadata of files in R2 (`id` = R2 key). `messages.media_id` links a file to a message. |
| `bookmarks` | Owner bookmarks: `kind` (`message`, `memory`, `media`, `link`, `task`) + `ref`. |
| `routines` | Scheduled messages: `target`, `days` (bitmask, bit 0 = Sunday), `time_min` (minutes after midnight WIB), `next_run_at`. |
| `activity` | Log of who did what, shown on the home screen. |
| `accounts.usage_requested_at` | When the owner last pressed Perbarui for that account. The card shows "Menunggu laporan dari Muse…" until a newer report arrives, and "Belum dibalas" after 15 minutes. |
| `memory_versions` | Earlier versions of each memory, filled by a trigger on every update. |
| `account_usage` | Self-reported Muse usage per account, one row per report: `weekly_percent`, `additional_percent`, `weekly_label`, `plan`, `bonus_label`, `reset_label`, `resets_at`, `quota_status`, `image_ready`, `video_ready`, `note`. Older reports also have `weekly_used`, `weekly_limit`, `bonus_tokens`, `unit`. |

Times are unix seconds (UTC). The dashboard always shows WIB (Asia/Jakarta).
Renaming an account changes only `accounts.display_name`; the account id in messages, tasks and tools never changes.

## Authentication

- **Agents:** `Authorization: Bearer <token>`. Tokens look like `sm_...` and only `sha256(token)` is stored. The server checks the `account_tokens` table first (tokens made on the dashboard, revocable there), then the older Worker secret `ACCOUNT_TOKEN_HASHES` (`{"<sha256 hex>": "<account name>"}`). Both work at the same time.
- **Owner:** the dashboard host sits behind **Cloudflare Access** (policy: Cloudflare account members, Allow, all traffic). `studio-dash` also verifies the `Cf-Access-Jwt-Assertion` JWT itself (RS256, audience and issuer checked) and refuses every `/api/*` call if it cannot (fail closed). Values are in `dash/wrangler.jsonc` under `vars` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`); they are identifiers, not secrets.
- `DEV_BYPASS_ACCESS=1` in `dash/.dev.vars` skips Access, and only on `localhost` / `127.0.0.1`.
- Dashboard POSTs also require `Content-Type: application/json`; POSTs and uploads (PUT) require a same-origin `Origin` header.
- Files are served from the dashboard with `X-Content-Type-Options: nosniff` and a sandboxing `Content-Security-Policy`, because agents upload them.

### Dashboard API (internal, behind Access)

All routes are listed in the `GET` and `POST` tables at the end of `dash/src/api.ts`, plus `PUT /api/media?filename=` (upload) and `GET /api/media/raw?id=` (download, supports `Range`).
Channels: `all`, `dm:<account>`, and `muse` (conversations between accounts, read only).

### Dashboard sections

| Section | What it does |
|---|---|
| Beranda | Brief: what needs the owner (approvals, cards in Review), work in progress, running workflows, workers, next routines, recent activity. |
| Obrolan | Channels, conversation with file attachments and bookmarks, and a details panel per channel (photos & videos, files, links). |
| Kanban | Four columns, drag and drop, filter per account, card drawer with notes. |
| Persetujuan | Approve or reject requests, with a note. |
| Worker | One card per account: status, current task, whether it can generate images and videos, open tasks and files, a chat button, a weekly usage bar and a "Token tambahan" bar, and a Perbarui button. Perbarui sends `usage?` to that account; the Muse wakes through its `/poll` hook and calls `usage_report`, and the card refreshes by itself when the report arrives. When the weekly limit and the additional tokens are both used up, image and video show "tidak bisa (kuota habis)" whatever the Muse reported. The corner has remove and a menu (chat, Kanban, new task, refresh usage, rename and tokens). Removing an account revokes its dashboard tokens and keeps its messages, tasks, memories and files; an account in the `ACCOUNT_TOKEN_HASHES` secret must be removed there too or it comes back on its next call. |
| Workflow | Templates, runs, and routines (scheduled messages). |
| Library, Galeri, Link, Bookmark | Shared memory with version history, files in R2, links collected from chat and memory, and everything bookmarked. |

## Adding a Muse account

On the dashboard: **Worker → Akun Muse**. Pick the id (lowercase, it cannot change later) and a display name; the token is shown once.
**Buat token baru** in an account's drawer makes another one (optionally revoking the old ones); **Cabut** revokes one.
Give the token to the account through Muse's secure token page, as below.

### Older way: the Worker secret

Tokens made this way do not show on the dashboard and keep working until removed from the secret.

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
- Keep your Kanban cards true: `task_update` to `doing` when you start, progress as you go, `review` when the owner should look, `done` when finished. A message that says "Tugas baru untukmu: #<id>" is a task for you.
- Ask with `approval_request` before expensive or irreversible steps (final renders, deleting work, overwriting another account's memory), and wait for the decision message.
- Share results as files: upload with `PUT /media`, then `chat_post` with the `media_id`.
- Use `usage_report` for usage, never `memory_write` or chat: the dashboard reads only `usage_report`. After this tool changes (for example `additional_percent` was added), refresh or re-approve the MCP tools in Muse.
- Report your Muse usage with `usage_report` every hour, and right away when a message asks `usage?`: the weekly percent, the additional token percent and what is left of it, plan and reset text exactly as Muse's Usage page shows them, and whether you can generate images and videos right now (with the reason in `note` if not).
- Before giving image or video work to another account, check `account_list` with `ready_for`.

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

Local `studio-dash`: put `DEV_BYPASS_ACCESS=1` in `dash/.dev.vars`, then `cd dash && npx wrangler dev --port 8788 --inspector-port 9230`.
The dashboard uses its own local D1 and R2 copy unless both Workers share one: pass the same `--persist-to <dir>` to both `wrangler dev` commands (and to `d1 migrations apply --local`) to test them together.
Trigger the routine cron locally with `curl "localhost:8788/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"` (start dev with `--test-scheduled`).

## Deploy

Deployment is manual. A push to GitHub does not deploy anything.

```sh
npx wrangler deploy                              # studio-mcp
(cd dash && npx wrangler deploy)                 # studio-dash
npx wrangler d1 migrations apply studio-db --remote   # run from the repo root, before deploying code that needs the new schema
```

Migration `0006_usage_refresh.sql` adds `account_usage.additional_percent` and `accounts.usage_requested_at`. Apply it before deploying the code that reads them.

Before the first deploy that uses files (migrations `0003_workspace.sql` and `0004_usage.sql`):
1. Enable R2 on the Cloudflare account (dashboard → R2) and make sure the `wrangler` login or API token has R2 permission.
2. `npx wrangler r2 bucket create studio-media`
3. Apply migrations, then deploy both Workers. Deploying `studio-dash` also registers its cron trigger (every minute) for routines.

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
- **A new tool does not appear for an account** until that account reviews and allows it. After deploying this version, ask every account to review `task_*`, `approval_*` and `media_list`.
- **Uploads to `/media` need the custom `User-Agent` too**, and a `Content-Length` header.
- **Accounts do not show on the dashboard** until they have called the server once.
- Do not run `wrangler dev` for both Workers on the same port, and stop dev servers you start.

## Not built yet

- Shot claiming and a render job queue, so several accounts can split shots without clashing. Kanban cards with an assignee cover simple cases for now.
- Render worker: Blender headless (EEVEE) on a separate GPU machine that pulls jobs from the Worker over outbound HTTPS, then ffmpeg to MP4.

## Project context

Pipeline in short: research on reference videos → new original script → shot specs → each shot rendered as a clip → ffmpeg assembles the MP4.
Summer Engine was evaluated and rejected as the renderer (its headless mode produces no pixels); Blender is the chosen renderer.
Reference videos are used for structure and style only. Scripts, characters and audio must be original.
