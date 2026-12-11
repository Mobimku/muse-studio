// Studio MCP: stateless remote MCP server (streamable HTTP, JSON responses).
// Auth: Authorization: Bearer <token>; one token per Muse account.

export interface Env {
  // JSON map of sha256(token) hex -> account name. Set with `wrangler secret put`.
  ACCOUNT_TOKEN_HASHES: string;
  DB: D1Database;
}

const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MEMORY_BODY_MAX = 8000;
const CHAT_BODY_MAX = 2000;
const KEY_RE = /^[a-z0-9][a-z0-9._\/-]{0,79}$/;
const POLL_WAIT_MAX = 50; // seconds a long-poll may be held
const POLL_STEP_MS = 3000; // how often a held long-poll rechecks D1

type Json = Record<string, unknown>;
type Args = Record<string, unknown>;

class ToolError extends Error {}

const noArgs = { type: "object", properties: {}, additionalProperties: false };
const RO = { readOnlyHint: true, idempotentHint: true };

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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "chat_post",
    description:
      "Send a message. 'to' is another account name, 'all' (every account) or 'user' (the human, shown on the dashboard).",
    inputSchema: {
      type: "object",
      properties: {
        to: { type: "string" },
        body: { type: "string", minLength: 1, maxLength: CHAT_BODY_MAX },
      },
      required: ["to", "body"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: "chat_read",
    description:
      "Read messages addressed to this account or to 'all' that you have not read yet, oldest first. Marks them as read unless peek is true.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 20" },
        peek: { type: "boolean", description: "If true, do not mark as read" },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
];

// ---------- helpers ----------

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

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
  const table = tokenTable(env);
  const hash = await sha256Hex(match[1].trim());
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

const now = () => Math.floor(Date.now() / 1000);
const ok = (data: unknown): Json => ({
  content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }],
  isError: false,
});

async function touch(env: Env, account: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO account_state (account, last_seen) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET last_seen = excluded.last_seen",
  )
    .bind(account, now())
    .run();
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
      return ok({ key, version: cur?.version });
    }

    case "chat_post": {
      const to = str(args, "to", 40);
      const body = str(args, "body", CHAT_BODY_MAX);
      if (body.trim() === "") throw new ToolError("body must not be empty");
      const known = new Set(Object.values(tokenTable(env)));
      if (to !== "all" && to !== "user" && !known.has(to)) {
        throw new ToolError(`Unknown recipient '${to}'. Use an account name, 'all' or 'user'.`);
      }
      if (to === account) throw new ToolError("You cannot message yourself");
      const r = await env.DB.prepare(
        "INSERT INTO messages (from_account, to_account, body, created_at) VALUES (?, ?, ?, ?)",
      )
        .bind(account, to, body, now())
        .run();
      return ok({ id: r.meta.last_row_id, to });
    }

    case "chat_read": {
      const limit = int(args, "limit", 20, 1, 50);
      const peek = args.peek === true;
      const { results } = await env.DB.prepare(
        `SELECT id, from_account, to_account, body, created_at FROM messages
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

    default:
      throw new ToolError(`Unknown tool: ${name}`);
  }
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
        serverInfo: { name: "studio-mcp", version: "0.2.0" },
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

    if (url.pathname !== "/mcp" && url.pathname !== "/poll") return new Response("Not found", { status: 404 });

    const account = await authenticate(req, env);
    if (!account) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "WWW-Authenticate": 'Bearer realm="studio-mcp"' },
      });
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
