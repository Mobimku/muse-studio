// Studio MCP: stateless remote MCP server (streamable HTTP, JSON responses).
// Auth: Authorization: Bearer <token>; one or more tokens per Muse account.
// Tokens come from the account_tokens table (made on the dashboard) or, for older
// accounts, from the ACCOUNT_TOKEN_HASHES secret.

import {
  MEDIA_MAX_BYTES,
  STATUS_LABEL,
  mediaCapError,
  TASK_STATUSES,
  accountKnown,
  advanceWorkflow,
  createTask,
  isTaskStatus,
  logActivity,
  newMediaId,
  now,
  postMessage,
  sha256Hex,
} from "../shared/workspace";

export interface Env {
  // JSON map of sha256(token) hex -> account name. Optional since tokens can live in D1.
  ACCOUNT_TOKEN_HASHES?: string;
  DB: D1Database;
  MEDIA: R2Bucket;
}

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MEMORY_BODY_MAX = 8000;
const CHAT_BODY_MAX = 2000;
const TASK_BODY_MAX = 4000;
const KEY_RE = /^[a-z0-9][a-z0-9._\/-]{0,79}$/;
const POLL_WAIT_MAX = 50; // seconds a long-poll may be held
const POLL_STEP_MS = 3000; // how often a held long-poll rechecks D1

const INSTRUCTIONS = `Muse Studio: shared workspace for the Muse accounts of one 3D video project.
- Chat: chat_post / chat_read. 'user' is the human owner.
- Tasks (Kanban, columns ${TASK_STATUSES.map((s) => `${s}=${STATUS_LABEL[s]}`).join(", ")}): task_list, task_read, task_create, task_update. Move your task to 'doing' when you start, report progress, and to 'review' when the owner should check it.
- Before an important or irreversible step, ask the owner with approval_request and check approval_status.
- Files: upload with an HTTP PUT of the raw bytes to /media?filename=<name>&caption=<text> on this server, with the same Bearer token and the right Content-Type. The answer has a media_id; attach it to a message with chat_post(media_id). Download with GET /media/<media_id>.
- Shared memory: memory_* tools, one fact per key.
- Usage: once a day (and when asked), report your Muse weekly usage and bonus tokens with usage_report so the owner can see who has quota left.`;

type Json = Record<string, unknown>;
type Args = Record<string, unknown>;

class ToolError extends Error {}

const noArgs = { type: "object", properties: {}, additionalProperties: false };
const RO = { readOnlyHint: true, idempotentHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };

const TOOLS = [
  {
    name: "ping",
    description: "Health check. Returns 'pong' and the server time.",
    inputSchema: noArgs,
    annotations: RO,
  },
  {
    name: "whoami",
    description: "Returns the account name this token belongs to.",
    inputSchema: noArgs,
    annotations: RO,
  },
  {
    name: "memory_list",
    description:
      "List shared project memories (index only: key, title, author, version, updated_at), newest first. Read full text with memory_read.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 50" } },
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "memory_read",
    description: "Read one shared memory by key, including its full body and current version.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "memory_search",
    description: "Substring search over memory keys, titles and bodies. Returns key, title and a short snippet.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 100 },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "memory_write",
    description:
      "Create or update one shared memory (one fact per key; lowercase key like 'style/palette'). To avoid overwriting another account's edit, pass expected_version from memory_read (use 0 to require that the key does not exist yet). On version mismatch nothing is written and the current version is returned.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string", description: "a-z 0-9 . _ / - ; max 80 chars" },
        title: { type: "string", maxLength: 120 },
        body: { type: "string", maxLength: MEMORY_BODY_MAX },
        expected_version: { type: "integer", minimum: 0 },
      },
      required: ["key", "title", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "chat_post",
    description:
      "Send a message. 'to' is another account name, 'all' (every account) or 'user' (the human, shown on the dashboard). Optionally attach one uploaded file with media_id.",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        body: { type: "string", minLength: 1, maxLength: CHAT_BODY_MAX },
        media_id: { type: "string", description: "id returned by PUT /media" },
      },
      required: ["to", "body"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "chat_read",
    description:
      "Read messages addressed to this account or to 'all' that you have not read yet, oldest first. Marks them as read unless peek is true. A message with media_id carries a file: GET /media/<media_id>.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20" },
        peek: { type: "boolean", description: "If true, do not mark as read" },
      },
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "task_list",
    description:
      "List Kanban tasks. By default only tasks assigned to you that are not done. Statuses: todo, doing, review, done.",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["mine", "all"], description: "Default mine" },
        status: { type: "string", enum: [...TASK_STATUSES] },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 50" },
      },
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "task_read",
    description: "Read one task with its notes.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer", minimum: 1 } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "task_create",
    description: "Create a task on the Kanban board, optionally assigned to an account (it gets a message).",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 140 },
        body: { type: "string", maxLength: TASK_BODY_MAX },
        assignee: { type: "string", description: "Account name; default yourself" },
      },
      required: ["title"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "task_update",
    description:
      "Update a task: move it (status), set progress 0-100, and/or add a note the owner reads on the board. Moving a workflow step to 'done' starts the next step.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", minimum: 1 },
        status: { type: "string", enum: [...TASK_STATUSES] },
        progress: { type: "integer", minimum: 0, maximum: 100 },
        note: { type: "string", maxLength: 2000 },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "approval_request",
    description:
      "Ask the owner to approve a step before you take it (e.g. a final render, deleting work, overwriting another account's memory). Returns an id; the owner's decision also arrives as a chat message.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", minLength: 1, maxLength: 140 },
        detail: { type: "string", maxLength: 2000 },
        task_id: { type: "integer", minimum: 1 },
      },
      required: ["title"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "approval_status",
    description: "Check an approval: pending, approved or rejected, with the owner's note.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer", minimum: 1 } },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "usage_report",
    description:
      "Report your own Muse platform usage so the owner sees it on the dashboard: weekly usage used and limit, bonus tokens left, when the week resets. Give the numbers exactly as Muse shows them, with their unit (e.g. 'messages', 'credits', '%').",
    inputSchema: {
      type: "object",
      properties: {
        weekly_used: { type: "number", minimum: 0 },
        weekly_limit: { type: "number", minimum: 0 },
        bonus_tokens: { type: "number", minimum: 0, description: "Bonus tokens or credits left" },
        unit: { type: "string", maxLength: 20 },
        resets_at: { type: "string", description: "When the weekly usage resets, ISO 8601 (e.g. 2026-12-14T07:00:00+07:00)" },
        note: { type: "string", maxLength: 300 },
      },
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "media_list",
    description:
      "List uploaded files (id, filename, content_type, size, uploaded_by, caption), newest first. Download with GET /media/<id>; upload with PUT /media?filename=...",
    inputSchema: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["mine", "all"], description: "Default all" },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 30" },
      },
      additionalProperties: false,
    },
    annotations: RO,
  },
];

// ---------- helpers ----------

function tokenTable(env: Env): Record<string, string> {
  try {
    return JSON.parse(env.ACCOUNT_TOKEN_HASHES || "{}");
  } catch {
    return {};
  }
}

async function authenticate(req: Request, env: Env): Promise<string | null> {
  const match = /^Bearer\s+(.+)$/i.exec(req.headers.get("Authorization") ?? "");
  if (!match) return null;
  const hash = await sha256Hex(match[1].trim());
  const row = await env.DB.prepare(
    "SELECT id, account, last_used_at FROM account_tokens WHERE token_hash = ? AND revoked_at IS NULL",
  )
    .bind(hash)
    .first<{ id: number; account: string; last_used_at: number }>();
  if (row) {
    if (now() - row.last_used_at > 60) {
      await env.DB.prepare("UPDATE account_tokens SET last_used_at = ? WHERE id = ?").bind(now(), row.id).run();
    }
    return row.account;
  }
  const table = tokenTable(env);
  return Object.prototype.hasOwnProperty.call(table, hash) ? table[hash] : null;
}

function str(args: Args, name: string, max: number, opts: { optional?: boolean } = {}): string {
  const v = args[name];
  if (v === undefined || v === null) {
    if (opts.optional) return "";
    throw new ToolError(`Missing argument: ${name}`);
  }
  if (typeof v !== "string") throw new ToolError(`Argument ${name} must be a string`);
  if (v.length > max) throw new ToolError(`Argument ${name} is too long (max ${max} characters)`);
  return v;
}

function int(args: Args, name: string, def: number, min: number, max: number): number {
  const v = args[name];
  if (v === undefined) return def;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new ToolError(`Argument ${name} must be an integer between ${min} and ${max}`);
  }
  return v;
}

const ok = (data: unknown): Json => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }],
  isError: false,
});

async function touch(env: Env, account: string): Promise<void> {
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO account_state (account, last_seen) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET last_seen = excluded.last_seen",
    ).bind(account, t),
    env.DB.prepare("INSERT OR IGNORE INTO accounts (account, display_name, created_at) VALUES (?, ?, ?)").bind(
      account,
      account,
      t,
    ),
  ]);
}

async function isKnown(env: Env, account: string): Promise<boolean> {
  if (Object.values(tokenTable(env)).includes(account)) return true;
  return accountKnown(env.DB, account);
}

async function unreadCount(env: Env, account: string): Promise<{ unread: number; latest_id: number }> {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM messages m
         WHERE m.id > COALESCE((SELECT last_read_id FROM account_state WHERE account = ?1), 0)
           AND (m.to_account = ?1 OR m.to_account = 'all') AND m.from_account != ?1) AS unread,
       COALESCE((SELECT MAX(id) FROM messages), 0) AS latest_id`,
  )
    .bind(account)
    .first<{ unread: number; latest_id: number }>();
  return { unread: row?.unread ?? 0, latest_id: row?.latest_id ?? 0 };
}

// ---------- tool handlers ----------

async function callTool(name: string, args: Args, account: string, env: Env): Promise<Json> {
  switch (name) {
    case "ping":
      return ok(`pong ${new Date().toISOString()}`);
    case "whoami":
      return ok(account);

    case "memory_list": {
      const limit = int(args, "limit", 50, 1, 200);
      const { results } = await env.DB.prepare(
        "SELECT key, title, author, version, updated_at FROM memories ORDER BY updated_at DESC LIMIT ?",
      )
        .bind(limit)
        .all();
      return ok(results);
    }

    case "memory_read": {
      const key = str(args, "key", 80);
      const row = await env.DB.prepare(
        "SELECT key, title, body, author, version, updated_at FROM memories WHERE key = ?",
      )
        .bind(key)
        .first();
      if (!row) throw new ToolError(`No memory with key '${key}'`);
      return ok(row);
    }

    case "memory_search": {
      const q = str(args, "query", 100);
      const limit = int(args, "limit", 20, 1, 50);
      const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      const { results } = await env.DB.prepare(
        `SELECT key, title, substr(body, 1, 200) AS snippet, version FROM memories
         WHERE key LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\'
         ORDER BY updated_at DESC LIMIT ?2`,
      )
        .bind(like, limit)
        .all();
      return ok(results);
    }

    case "memory_write": {
      const key = str(args, "key", 80);
      if (!KEY_RE.test(key)) throw new ToolError("Invalid key: use a-z 0-9 . _ / - and start with a letter or digit");
      const title = str(args, "title", 120);
      const body = str(args, "body", MEMORY_BODY_MAX);
      const expected = args.expected_version;
      if (expected !== undefined && (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0)) {
        throw new ToolError("expected_version must be a non-negative integer");
      }
      const t = now();
      let changes = 0;
      if (expected === undefined) {
        const r = await env.DB.prepare(
          `INSERT INTO memories (key, title, body, author, version, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)
           ON CONFLICT(key) DO UPDATE SET title = excluded.title, body = excluded.body,
             author = excluded.author, updated_at = excluded.updated_at, version = memories.version + 1`,
        )
          .bind(key, title, body, account, t)
          .run();
        changes = r.meta.changes;
      } else if (expected === 0) {
        const r = await env.DB.prepare(
          `INSERT INTO memories (key, title, body, author, version, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)
           ON CONFLICT(key) DO NOTHING`,
        )
          .bind(key, title, body, account, t)
          .run();
        changes = r.meta.changes;
      } else {
        const r = await env.DB.prepare(
          `UPDATE memories SET title = ?2, body = ?3, author = ?4, updated_at = ?5, version = version + 1
           WHERE key = ?1 AND version = ?6`,
        )
          .bind(key, title, body, account, t, expected)
          .run();
        changes = r.meta.changes;
      }
      const cur = await env.DB.prepare("SELECT version, author FROM memories WHERE key = ?").bind(key).first<{
        version: number;
        author: string;
      }>();
      if (changes === 0) {
        throw new ToolError(
          `Version conflict on '${key}': current version is ${cur ? cur.version : "none (key does not exist)"}` +
            (cur ? ` (last written by ${cur.author})` : "") +
            ". Nothing was written. Re-read it and merge your change.",
        );
      }
      await logActivity(env.DB, account, "memory.write", `menulis memori "${title}" (v${cur?.version})`, `memory:${key}`);
      return ok({ key, version: cur?.version });
    }

    case "chat_post": {
      const to = str(args, "to", 40);
      const body = str(args, "body", CHAT_BODY_MAX);
      const mediaId = str(args, "media_id", 40, { optional: true }) || null;
      if (body.trim() === "") throw new ToolError("body must not be empty");
      if (to !== "all" && to !== "user" && !(await isKnown(env, to))) {
        throw new ToolError(`Unknown recipient '${to}'. Use an account name, 'all' or 'user'.`);
      }
      if (to === account) throw new ToolError("You cannot message yourself");
      if (mediaId) {
        const m = await env.DB.prepare("SELECT 1 FROM media WHERE id = ?").bind(mediaId).first();
        if (!m) throw new ToolError(`No uploaded file with media_id '${mediaId}'`);
      }
      const id = await postMessage(env.DB, account, to, body, mediaId);
      return ok({ id, to });
    }

    case "chat_read": {
      const limit = int(args, "limit", 20, 1, 50);
      const peek = args.peek === true;
      const { results } = await env.DB.prepare(
        `SELECT id, from_account, to_account, body, created_at, media_id FROM messages
         WHERE id > COALESCE((SELECT last_read_id FROM account_state WHERE account = ?1), 0)
           AND (to_account = ?1 OR to_account = 'all') AND from_account != ?1
         ORDER BY id ASC LIMIT ?2`,
      )
        .bind(account, limit)
        .all<{ id: number }>();
      if (!peek && results.length > 0) {
        const maxId = results[results.length - 1].id;
        await env.DB.prepare(
          `INSERT INTO account_state (account, last_read_id, last_seen) VALUES (?1, ?2, ?3)
           ON CONFLICT(account) DO UPDATE SET last_read_id = MAX(account_state.last_read_id, excluded.last_read_id)`,
        )
          .bind(account, maxId, now())
          .run();
      }
      return ok(results);
    }

    case "task_list": {
      const scope = args.scope === "all" ? "all" : "mine";
      const status = args.status;
      if (status !== undefined && !isTaskStatus(status)) throw new ToolError("Unknown status");
      const limit = int(args, "limit", 50, 1, 100);
      const where: string[] = [];
      const binds: unknown[] = [];
      if (scope === "mine") {
        where.push("assignee = ?");
        binds.push(account);
      }
      if (status) {
        where.push("status = ?");
        binds.push(status);
      } else if (scope === "mine") {
        where.push("status != 'done'");
      }
      const { results } = await env.DB.prepare(
        `SELECT id, title, status, assignee, progress, updated_at FROM tasks
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY CASE status WHEN 'doing' THEN 0 WHEN 'todo' THEN 1 WHEN 'review' THEN 2 ELSE 3 END, position
         LIMIT ?`,
      )
        .bind(...binds, limit)
        .all();
      return ok(results);
    }

    case "task_read": {
      const id = int(args, "id", 0, 1, Number.MAX_SAFE_INTEGER);
      const task = await env.DB.prepare(
        "SELECT id, title, body, status, assignee, progress, created_by, created_at, updated_at FROM tasks WHERE id = ?",
      )
        .bind(id)
        .first();
      if (!task) throw new ToolError(`No task #${id}`);
      const notes = await env.DB.prepare(
        "SELECT author, body, created_at FROM task_notes WHERE task_id = ? ORDER BY id DESC LIMIT 30",
      )
        .bind(id)
        .all();
      return ok({ ...task, notes: notes.results });
    }

    case "task_create": {
      const title = str(args, "title", 140).trim();
      if (!title) throw new ToolError("title must not be empty");
      const body = str(args, "body", TASK_BODY_MAX, { optional: true });
      const assignee = str(args, "assignee", 40, { optional: true }) || account;
      if (assignee !== account && !(await isKnown(env, assignee))) throw new ToolError(`Unknown account '${assignee}'`);
      const id = await createTask(env.DB, { title, body, assignee, created_by: account });
      return ok({ id });
    }

    case "task_update": {
      const id = int(args, "id", 0, 1, Number.MAX_SAFE_INTEGER);
      const task = await env.DB.prepare("SELECT id, title, status, progress FROM tasks WHERE id = ?")
        .bind(id)
        .first<{ id: number; title: string; status: string; progress: number }>();
      if (!task) throw new ToolError(`No task #${id}`);
      const status = args.status;
      if (status !== undefined && !isTaskStatus(status)) throw new ToolError("Unknown status");
      const progress = args.progress === undefined ? undefined : int(args, "progress", 0, 0, 100);
      const note = str(args, "note", 2000, { optional: true }).trim();
      if (status === undefined && progress === undefined && !note) {
        throw new ToolError("Give status, progress or note");
      }
      const t = now();
      const stmts: D1PreparedStatement[] = [];
      if (status !== undefined && status !== task.status) {
        stmts.push(
          env.DB.prepare(
            `UPDATE tasks SET status = ?1, updated_at = ?2,
               position = (SELECT COALESCE(MAX(position), 0) + 1 FROM tasks WHERE status = ?1),
               progress = CASE WHEN ?1 = 'done' THEN 100 ELSE progress END
             WHERE id = ?3`,
          ).bind(status, t, id),
        );
      }
      if (progress !== undefined) {
        stmts.push(env.DB.prepare("UPDATE tasks SET progress = ?, updated_at = ? WHERE id = ?").bind(progress, t, id));
      }
      if (note) {
        stmts.push(
          env.DB.prepare("INSERT INTO task_notes (task_id, author, body, created_at) VALUES (?, ?, ?, ?)").bind(
            id,
            account,
            note,
            t,
          ),
        );
      }
      if (stmts.length) await env.DB.batch(stmts);
      const parts: string[] = [];
      if (status !== undefined && status !== task.status) parts.push(`ke ${STATUS_LABEL[status]}`);
      if (progress !== undefined) parts.push(`progres ${progress}%`);
      if (note) parts.push("menambah catatan");
      await logActivity(env.DB, account, "task.update", `#${id} "${task.title}": ${parts.join(", ")}`, `task:${id}`);
      if (status === "done" && task.status !== "done") await advanceWorkflow(env.DB, id, account);
      return ok({ id, status: status ?? task.status });
    }

    case "approval_request": {
      const title = str(args, "title", 140).trim();
      if (!title) throw new ToolError("title must not be empty");
      const detail = str(args, "detail", 2000, { optional: true });
      const taskId = args.task_id === undefined ? null : int(args, "task_id", 0, 1, Number.MAX_SAFE_INTEGER);
      const r = await env.DB.prepare(
        "INSERT INTO approvals (account, title, detail, task_id, created_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(account, title, detail, taskId, now())
        .run();
      const id = Number(r.meta.last_row_id);
      await logActivity(env.DB, account, "approval.request", `meminta persetujuan "${title}"`, `approval:${id}`);
      return ok({ id, status: "pending" });
    }

    case "approval_status": {
      const id = int(args, "id", 0, 1, Number.MAX_SAFE_INTEGER);
      const row = await env.DB.prepare(
        "SELECT id, title, status, note, created_at, decided_at FROM approvals WHERE id = ? AND account = ?",
      )
        .bind(id, account)
        .first();
      if (!row) throw new ToolError(`No approval #${id} from this account`);
      return ok(row);
    }

    case "usage_report": {
      const num = (k: string): number | null => {
        const v = args[k];
        if (v === undefined || v === null) return null;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new ToolError(`${k} must be a non-negative number`);
        return v;
      };
      const used = num("weekly_used");
      const limit = num("weekly_limit");
      const bonus = num("bonus_tokens");
      const unit = str(args, "unit", 20, { optional: true });
      const note = str(args, "note", 300, { optional: true });
      const resetsRaw = str(args, "resets_at", 40, { optional: true });
      let resets: number | null = null;
      if (resetsRaw) {
        const ms = Date.parse(resetsRaw);
        if (!Number.isFinite(ms)) throw new ToolError("resets_at must be an ISO 8601 date and time");
        resets = Math.floor(ms / 1000);
      }
      if (used === null && limit === null && bonus === null && !note) {
        throw new ToolError("Give at least weekly_used, weekly_limit, bonus_tokens or note");
      }
      await env.DB.prepare(
        `INSERT INTO account_usage (account, weekly_used, weekly_limit, bonus_tokens, unit, resets_at, note, reported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(account, used, limit, bonus, unit, resets, note, now())
        .run();
      return ok({ recorded: true });
    }

    case "media_list": {
      const mine = args.scope === "mine";
      const limit = int(args, "limit", 30, 1, 100);
      const { results } = await env.DB.prepare(
        `SELECT id, filename, content_type, size, uploaded_by, caption, created_at FROM media
         ${mine ? "WHERE uploaded_by = ?1" : "WHERE ?1 = ?1"} ORDER BY created_at DESC LIMIT ?2`,
      )
        .bind(account, limit)
        .all();
      return ok(results);
    }

    default:
      throw new ToolError(`Unknown tool: ${name}`);
  }
}

// ---------- media over plain HTTP ----------

async function handleMedia(req: Request, env: Env, url: URL, account: string): Promise<Response> {
  const id = url.pathname.slice("/media/".length);
  if (req.method === "GET" && id) {
    const meta = await env.DB.prepare("SELECT filename, content_type FROM media WHERE id = ?")
      .bind(id)
      .first<{ filename: string; content_type: string }>();
    const obj = meta ? await env.MEDIA.get(id) : null;
    if (!meta || !obj) return new Response("Not found", { status: 404 });
    return new Response(obj.body, {
      headers: {
        "Content-Type": meta.content_type,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
      },
    });
  }
  if (req.method === "PUT" && url.pathname === "/media") {
    const filename = (url.searchParams.get("filename") ?? "").trim().slice(0, 200);
    if (!filename) return Response.json({ error: "filename is required" }, { status: 400 });
    const caption = (url.searchParams.get("caption") ?? "").slice(0, 500);
    const size = Number(req.headers.get("Content-Length") ?? "NaN");
    if (!Number.isFinite(size)) return Response.json({ error: "Content-Length is required" }, { status: 411 });
    if (size <= 0 || size > MEDIA_MAX_BYTES) {
      return Response.json({ error: `File must be 1 byte to ${MEDIA_MAX_BYTES} bytes` }, { status: 413 });
    }
    if (!req.body) return Response.json({ error: "Empty body" }, { status: 400 });
    const capError = await mediaCapError(env.DB, size);
    if (capError) return Response.json({ error: capError }, { status: 507 });
    const type = (req.headers.get("Content-Type") ?? "application/octet-stream").split(";")[0].trim().slice(0, 100);
    const mid = newMediaId();
    await env.MEDIA.put(mid, req.body, { httpMetadata: { contentType: type } });
    await env.DB.prepare(
      "INSERT INTO media (id, filename, content_type, size, uploaded_by, caption, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(mid, filename, type, size, account, caption, now())
      .run();
    await logActivity(env.DB, account, "media.upload", `mengunggah ${filename}`, `media:${mid}`);
    return Response.json({ media_id: mid, filename, content_type: type, size });
  }
  return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, PUT" } });
}

// ---------- JSON-RPC ----------

function rpcResult(id: unknown, result: Json): Response {
  return Response.json({ jsonrpc: "2.0", id, result });
}

function rpcError(id: unknown, code: number, message: string, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status });
}

async function handleMessage(msg: Json, account: string, env: Env): Promise<Response> {
  const { id, method, params } = msg as { id?: unknown; method?: string; params?: Json };

  if (id === undefined) return new Response(null, { status: 202 }); // notification

  switch (method) {
    case "initialize": {
      const requested = String(params?.protocolVersion ?? "");
      const version = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "studio-mcp", version: "0.3.0" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: TOOLS });
    case "tools/call": {
      const name = String(params?.name ?? "");
      if (!TOOLS.some((t) => t.name === name)) return rpcError(id, -32602, `Unknown tool: ${name}`);
      const rawArgs = params?.arguments;
      const args: Args = rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? (rawArgs as Args) : {};
      try {
        await touch(env, account);
        return rpcResult(id, await callTool(name, args, account, env));
      } catch (e) {
        if (e instanceof ToolError) {
          return rpcResult(id, { content: [{ type: "text", text: e.message }], isError: true });
        }
        console.error("tool failure", name, e);
        return rpcResult(id, { content: [{ type: "text", text: "Internal error" }], isError: true });
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");

    const isMedia = url.pathname === "/media" || url.pathname.startsWith("/media/");
    if (url.pathname !== "/mcp" && url.pathname !== "/poll" && !isMedia) {
      return new Response("Not found", { status: 404 });
    }

    const account = await authenticate(req, env);
    if (!account) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": 'Bearer realm="studio-mcp"' },
      });
    }

    if (isMedia) {
      await touch(env, account);
      return handleMedia(req, env, url, account);
    }

    // Wake-up check for polling hooks: GET /poll[?wait=seconds]
    // With wait > 0 this is a long-poll: it answers as soon as there is unread mail,
    // or after `wait` seconds with unread 0. Waiting costs no CPU time.
    if (url.pathname === "/poll") {
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET" } });
      const waitRaw = Number(url.searchParams.get("wait") ?? "0");
      const wait = Number.isFinite(waitRaw) ? Math.min(Math.max(Math.floor(waitRaw), 0), POLL_WAIT_MAX) : 0;
      await touch(env, account);
      const deadline = Date.now() + wait * 1000;
      let status = await unreadCount(env, account);
      while (status.unread === 0 && Date.now() < deadline - 250) {
        const step = Math.min(POLL_STEP_MS, deadline - Date.now());
        await new Promise((r) => setTimeout(r, step));
        status = await unreadCount(env, account);
      }
      return Response.json({ account, ...status });
    }

    // Stateless MCP: no server-initiated stream, no sessions.
    if (req.method !== "POST") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return rpcError(null, -32700, "Parse error", 400);
    }
    if (Array.isArray(body) || typeof body !== "object" || body === null) {
      return rpcError(null, -32600, "Send a single JSON-RPC message per request", 400);
    }
    return handleMessage(body as Json, account, env);
  },
};
