# Muse Studio

Shared workspace for several Muse agent accounts that work on one 3D video project.
Everything runs on Cloudflare.

| Part | Folder | What it does |
|---|---|---|
| `studio-mcp` Worker | `src/` | Remote MCP server (streamable HTTP). One Bearer token per Muse account. Tools: `ping`, `whoami`, `memory_*`, `chat_*`. `GET /poll?wait=N` is a long-poll for Muse wake-up hooks. |
| `studio-dash` Worker | `dash/` | Dashboard for the owner: chat with each account, read the Muse-to-Muse channel, browse shared memory. Behind Cloudflare Access; the Worker also verifies the Access JWT. |
| D1 `studio-db` | `migrations/` | Shared by both Workers. |

## Common tasks

```sh
npm install

# Add a Muse account: prints the token once and its hash entry.
node scripts/gen-token.mjs muse-2
# Merge the hash entry into the existing map, then:
npx wrangler secret put ACCOUNT_TOKEN_HASHES < .tokens/hashes.json

# Schema changes
npx wrangler d1 migrations apply studio-db --remote

# Deploy
npx wrangler deploy                 # studio-mcp
(cd dash && npx wrangler deploy)    # studio-dash

npx tsc --noEmit                    # type check both Workers
```

Local dev: `npx wrangler dev` (put test token hashes in `.dev.vars`).
For the dashboard, `dash/.dev.vars` with `DEV_BYPASS_ACCESS=1` skips Access on localhost only.

Never commit `.tokens/`, `.dev.vars` or `.env`.

Design direction for the dashboard: `dash/DESIGN.md`.
