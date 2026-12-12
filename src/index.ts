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
  linksFrom,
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
- Team and other dashboard sections: account_list (who is online, what they work on, quota, and who can generate images or videos now), workflow_list / workflow_start, routine_list, link_list, bookmark_list (what the owner saved), activity_list.
- Usage: every hour, and right away when you get a message asking for usage ("usage?"), check your Usage page and call usage_report with what it shows (weekly percent used, additional token percent used and what is left, plan, reset) and whether you can generate images and videos right now. Do not use memory or chat for this; the dashboard reads usage_report.`;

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
      "Report your own Muse usage so the owner sees it on the dashboard. Copy what Muse shows on its Usage page: the weekly bar as a percent, the additional token bar as a percent and what is left of it, the plan, and the reset text. Call it every hour and whenever a message asks 'usage?'. Copy labels word for word; never convert units. Also say whether you can generate images and videos right now.",
    inputSchema: {
      type: "object",
      properties: {
        weekly_percent: { type: "number", minimum: 0, maximum: 100, description: "Weekly usage used, in percent (the Usage bar)" },
        weekly_label: { type: "string", maxLength: 80, description: "The weekly line as Muse shows it, e.g. '45% used'" },
        plan: { type: "string", maxLength: 60, description: "Plan or tier name as shown" },
        additional_percent: { type: "number", minimum: 0, maximum: 100, description: "Additional (top-up) tokens used, in percent, e.g. 19 for '19% used'" },
        bonus_label: { type: "string", maxLength: 80, description: "What is left of the additional tokens, e.g. '4.8B left'" },
        reset_label: { type: "string", maxLength: 80, description: "Reset text as shown, e.g. 'Weekly limit resets on 14 Dec'" },
        resets_at: { type: "string", description: "Reset time in ISO 8601, if you know it exactly" },
        quota_status: { type: "string", maxLength: 40, description: "Quota status if Muse names one, e.g. SUFFICIENT or EXHAUSTED" },
        image_ready: { type: "boolean", description: "true if you can generate images right now" },
        video_ready: { type: "boolean", description: "true if you can generate videos right now" },
        note: { type: "string", maxLength: 300, description: "Why image or video is not ready, or anything else the owner should know" },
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
  {
    name: "account_list",
    description:
      "List the Muse accounts in this workspace: name, online state, current task, open tasks, and each one's latest usage report (weekly percent, additional token percent and what is left, quota status) with image_ready / video_ready. Use it to hand image or video work to an account that is ready.",
    inputSchema: {
      type: "object",
      properties: {
        ready_for: { type: "string", enum: ["image", "video"], description: "Only accounts that reported they can generate this now" },
      },
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "workflow_list",
    description: "List workflow templates with their steps (who does what, in order), and the latest runs with progress.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: RO,
  },
  {
    name: "workflow_start",
    description:
      "Start a workflow template. The first step becomes a task for its assignee; each next step is created when the previous task is moved to done.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", minimum: 1, description: "Workflow id from workflow_list" },
        name: { type: "string", maxLength: 100, description: "Name for this run, e.g. the episode title" },
      },
      required: ["id"],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: "routine_list",
    description: "List the owner's scheduled routines: message, target, days and time (WIB), and when each runs next.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: RO,
  },
  {
    name: "link_list",
    description: "List links from shared memories and from messages you can read (to you, to all, or from you), newest first, with who shared them and where.",
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", maxLength: 100, description: "Filter by text in the URL" },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: "bookmark_list",
    description: "List what the owner bookmarked on the dashboard (messages, tasks, memories, files, links), with the owner's notes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: RO,
  },
  {
    name: "activity_list",
    description: "Recent workspace activity: tasks moved, approvals decided, workflows started, accounts renamed.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 100 } },
      additionalProperties: false,
    },
    annotations: RO,
  },
];

// Helpers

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

// Tool handlers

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
      let pct: number | null = null;
      if (args.weekly_percent !== undefined && args.weekly_percent !== null) {
        const v = args.weekly_percent;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) throw new ToolError("weekly_percent must be a number from 0 to 100");
        pct = v;
      }
      let addPct: number | null = null;
      if (args.additional_percent !== undefined && args.additional_percent !== null) {
        const v = args.additional_percent;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) throw new ToolError("additional_percent must be a number from 0 to 100");
        addPct = v;
      }
      const flag = (k: string): number | null => {
        const v = args[k];
        if (v === undefined || v === null) return null;
        if (typeof v !== "boolean") throw new ToolError(`${k} must be true or false`);
        return v ? 1 : 0;
      };
      const image = flag("image_ready");
      const video = flag("video_ready");
      const weeklyLabel = str(args, "weekly_label", 80, { optional: true });
      const plan = str(args, "plan", 60, { optional: true });
      const bonus = str(args, "bonus_label", 80, { optional: true });
      const resetLabel = str(args, "reset_label", 80, { optional: true });
      const status = str(args, "quota_status", 40, { optional: true }).toUpperCase();
      const note = str(args, "note", 300, { optional: true });
      const resetsRaw = str(args, "resets_at", 40, { optional: true });
      let resets: number | null = null;
      if (resetsRaw) {
        const ms = Date.parse(resetsRaw);
        if (!Number.isFinite(ms)) throw new ToolError("resets_at must be an ISO 8601 date and time");
        resets = Math.floor(ms / 1000);
      }
      if (pct === null && addPct === null && image === null && video === null && !weeklyLabel && !bonus && !note) {
        throw new ToolError("Give at least weekly_percent, additional_percent, image_ready, video_ready, bonus_label or note");
      }
      await env.DB.prepare(
        `INSERT INTO account_usage (account, weekly_percent, additional_percent, weekly_label, plan, bonus_label, reset_label,
           resets_at, quota_status, image_ready, video_ready, note, reported_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(account, pct, addPct, weeklyLabel, plan, bonus, resetLabel, resets, status, image, video, note, now())
        .run();
      return ok({ recorded: true });
    }

    case "account_list": {
      const want = args.ready_for;
      if (want !== undefined && want !== "image" && want !== "video") throw new ToolError("ready_for must be image or video");
      const { results } = await env.DB.prepare(
        `SELECT a.account, a.display_name, COALESCE(s.last_seen, 0) AS last_seen,
           (SELECT COUNT(*) FROM tasks t WHERE t.assignee = a.account AND t.status != 'done') AS open_tasks,
           (SELECT t.id || ' ' || t.title FROM tasks t WHERE t.assignee = a.account AND t.status = 'doing'
              ORDER BY t.updated_at DESC LIMIT 1) AS current_task,
           u.weekly_percent, u.weekly_label, u.plan, u.additional_percent, u.bonus_label AS additional_left,
           u.reset_label, u.resets_at, u.quota_status, u.image_ready, u.video_ready, u.note AS usage_note, u.reported_at AS usage_reported_at
         FROM accounts a LEFT JOIN account_state s ON s.account = a.account
         LEFT JOIN account_usage u ON u.id = (SELECT MAX(id) FROM account_usage WHERE account = a.account)
         ORDER BY a.display_name COLLATE NOCASE`,
      ).all<Record<string, unknown>>();
      const t = now();
      const rows = results
        .map((r) => ({
          ...r,
          online: t - Number(r.last_seen) < 300,
          image_ready: r.image_ready === null ? null : r.image_ready === 1,
          video_ready: r.video_ready === null ? null : r.video_ready === 1,
          you: r.account === account,
        }))
        .filter((r) => !want || (want === "image" ? r.image_ready === true : r.video_ready === true));
      return ok(rows);
    }

    case "workflow_list": {
      const [flows, steps, runs] = await Promise.all([
        env.DB.prepare("SELECT id, name, description FROM workflows ORDER BY name COLLATE NOCASE").all<{ id: number }>(),
        env.DB.prepare("SELECT workflow_id, position, title, body, assignee FROM workflow_steps ORDER BY workflow_id, position").all<{
          workflow_id: number;
        }>(),
        env.DB.prepare(
          `SELECT r.id, r.workflow_id, r.name, r.status, r.created_at, r.finished_at,
             (SELECT COUNT(*) FROM workflow_steps s WHERE s.workflow_id = r.workflow_id) AS steps,
             (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id AND t.status = 'done') AS steps_done
           FROM workflow_runs r ORDER BY r.id DESC LIMIT 20`,
        ).all(),
      ]);
      return ok({
        workflows: flows.results.map((f) => ({ ...f, steps: steps.results.filter((st) => st.workflow_id === f.id) })),
        runs: runs.results,
      });
    }

    case "workflow_start": {
      const id = int(args, "id", 0, 1, Number.MAX_SAFE_INTEGER);
      const flow = await env.DB.prepare("SELECT name FROM workflows WHERE id = ?").bind(id).first<{ name: string }>();
      if (!flow) throw new ToolError(`No workflow #${id}`);
      const first = await env.DB.prepare(
        "SELECT position, title, body, assignee FROM workflow_steps WHERE workflow_id = ? ORDER BY position LIMIT 1",
      )
        .bind(id)
        .first<{ position: number; title: string; body: string; assignee: string | null }>();
      if (!first) throw new ToolError("This workflow has no steps yet");
      const runName = str(args, "name", 100, { optional: true }) || flow.name;
      const r = await env.DB.prepare("INSERT INTO workflow_runs (workflow_id, name, created_at) VALUES (?, ?, ?)")
        .bind(id, runName, now())
        .run();
      const runId = Number(r.meta.last_row_id);
      await logActivity(env.DB, account, "workflow.run", `menjalankan workflow "${runName}"`, `run:${runId}`);
      const taskId = await createTask(env.DB, {
        title: `${runName}: ${first.title}`,
        body: first.body,
        assignee: first.assignee,
        run_id: runId,
        step_pos: first.position,
        created_by: account,
      });
      return ok({ run_id: runId, first_task_id: taskId });
    }

    case "routine_list": {
      const { results } = await env.DB.prepare(
        "SELECT id, name, target, body, days, time_min, enabled, next_run_at, last_run_at FROM routines ORDER BY next_run_at",
      ).all<{ days: number; time_min: number; enabled: number }>();
      const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      return ok(
        results.map((r) => ({
          ...r,
          enabled: r.enabled === 1,
          days: names.filter((_, i) => r.days & (1 << i)),
          time_wib: `${String(Math.floor(r.time_min / 60)).padStart(2, "0")}:${String(r.time_min % 60).padStart(2, "0")}`,
        })),
      );
    }

    case "link_list": {
      const q = str(args, "q", 100, { optional: true }).toLowerCase();
      const limit = int(args, "limit", 30, 1, 100);
      const [msgs, mems] = await Promise.all([
        env.DB.prepare(
          `SELECT id, from_account, body, created_at FROM messages
           WHERE (body LIKE '%http://%' OR body LIKE '%https://%')
             AND (to_account IN ('all', ?1) OR from_account = ?1)
           ORDER BY id DESC LIMIT 1000`,
        )
          .bind(account)
          .all<{ id: number; from_account: string; body: string; created_at: number }>(),
        env.DB.prepare(
          `SELECT key, author, body, updated_at FROM memories
           WHERE body LIKE '%http://%' OR body LIKE '%https://%' ORDER BY updated_at DESC LIMIT 300`,
        ).all<{ key: string; author: string; body: string; updated_at: number }>(),
      ]);
      const links = linksFrom([
        ...msgs.results.map((m) => ({ text: m.body, source: `message:${m.id}`, by: m.from_account, at: m.created_at })),
        ...mems.results.map((m) => ({ text: m.body, source: `memory:${m.key}`, by: m.author, at: m.updated_at })),
      ])
        .filter((l) => !q || l.url.toLowerCase().includes(q))
        .sort((a, b) => b.at - a.at)
        .slice(0, limit);
      return ok(links);
    }

    case "bookmark_list": {
      const { results } = await env.DB.prepare("SELECT kind, ref, title, note, created_at FROM bookmarks ORDER BY id DESC LIMIT 200").all();
      return ok(results);
    }

    case "activity_list": {
      const limit = int(args, "limit", 30, 1, 100);
      const { results } = await env.DB.prepare("SELECT actor, kind, summary, ref, created_at FROM activity ORDER BY id DESC LIMIT ?")
        .bind(limit)
        .all();
      return ok(results);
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

// Media over plain HTTP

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

// JSON-RPC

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
        serverInfo: { name: "studio-mcp", version: "0.4.0" },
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
