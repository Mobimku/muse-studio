// Studio dashboard API. The whole host sits behind Cloudflare Access; this Worker also
// verifies the Access JWT itself and refuses every API call when it cannot (fail closed).

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ACCESS_TEAM_DOMAIN?: string; // e.g. myteam.cloudflareaccess.com
  ACCESS_AUD?: string; // Access application audience tag
  DEV_BYPASS_ACCESS?: string; // "1" only in .dev.vars; honored on localhost only
}

const CHAT_BODY_MAX = 2000;
const CHANNEL_RE = /^(all|muse|dm:[a-z0-9._-]{1,40})$/;

// ---------- Access JWT ----------

type Jwk = JsonWebKey & { kid?: string };
let jwksCache: { keys: Jwk[]; at: number } | null = null;

function b64urlBytes(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}

async function jwks(team: string, force = false): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 3600_000) return jwksCache.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error(`certs ${r.status}`);
  const body = (await r.json()) as { keys: Jwk[] };
  jwksCache = { keys: body.keys, at: Date.now() };
  return body.keys;
}

async function verifyAccess(req: Request, env: Env): Promise<string | null> {
  const host = new URL(req.url).hostname;
  if (env.DEV_BYPASS_ACCESS === "1" && (host === "localhost" || host === "127.0.0.1")) return "dev@localhost";

  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  const jwt = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!team || !aud || !jwt) return null;

  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const dec = new TextDecoder();
    const header = JSON.parse(dec.decode(b64urlBytes(parts[0])));
    const payload = JSON.parse(dec.decode(b64urlBytes(parts[1])));
    if (header.alg !== "RS256") return null;
    const auds: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.iss !== `https://${team}`) return null;
    const now = Date.now() / 1000;
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    if (typeof payload.nbf === "number" && payload.nbf > now + 60) return null;

    let key = (await jwks(team)).find((k) => k.kid === header.kid);
    if (!key) key = (await jwks(team, true)).find((k) => k.kid === header.kid); // key rotation
    if (!key) return null;
    const pub = await crypto.subtle.importKey("jwk", key, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, [
      "verify",
    ]);
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      pub,
      b64urlBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    return valid ? String(payload.email ?? "owner") : null;
  } catch (e) {
    console.error("access verify failed", e);
    return null;
  }
}

// ---------- helpers ----------

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, message: string) => json({ error: message }, status);
const now = () => Math.floor(Date.now() / 1000);

function channelWhere(channel: string): { sql: string; binds: string[] } {
  if (channel === "all") return { sql: "to_account = 'all'", binds: [] };
  if (channel === "muse") return { sql: "from_account != 'user' AND to_account NOT IN ('user', 'all')", binds: [] };
  const acct = channel.slice(3);
  return {
    sql: "((from_account = ? AND to_account = 'user') OR (from_account = 'user' AND to_account = ?))",
    binds: [acct, acct],
  };
}

async function accountExists(env: Env, account: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT 1 FROM account_state WHERE account = ?").bind(account).first();
  return row !== null;
}

// ---------- API ----------

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;

  if (req.method === "POST") {
    // Same-origin check against cross-site form posts riding the Access cookie.
    const origin = req.headers.get("Origin");
    if (origin !== url.origin) return fail(403, "Cross-origin request refused");
    if (!(req.headers.get("Content-Type") ?? "").startsWith("application/json")) {
      return fail(415, "Send JSON");
    }
  }

  if (path === "/api/overview" && req.method === "GET") {
    const accounts = await env.DB.prepare(
      "SELECT account, last_seen FROM account_state WHERE account != 'user' ORDER BY account",
    ).all<{ account: string; last_seen: number }>();
    const dm = await env.DB.prepare(
      `SELECT m.from_account AS account, COUNT(*) AS n FROM messages m
       LEFT JOIN user_reads r ON r.channel = 'dm:' || m.from_account
       WHERE m.to_account = 'user' AND m.id > COALESCE(r.last_read_id, 0)
       GROUP BY m.from_account`,
    ).all<{ account: string; n: number }>();
    const counts = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM messages WHERE to_account = 'all' AND from_account != 'user'
            AND id > COALESCE((SELECT last_read_id FROM user_reads WHERE channel = 'all'), 0)) AS all_unread,
         (SELECT COUNT(*) FROM messages WHERE from_account != 'user' AND to_account NOT IN ('user', 'all')
            AND id > COALESCE((SELECT last_read_id FROM user_reads WHERE channel = 'muse'), 0)) AS muse_unread`,
    ).first<{ all_unread: number; muse_unread: number }>();
    const unread: Record<string, number> = {
      all: counts?.all_unread ?? 0,
      muse: counts?.muse_unread ?? 0,
    };
    for (const r of dm.results) unread[`dm:${r.account}`] = r.n;
    return json({ accounts: accounts.results, unread, server_time: now() });
  }

  if (path === "/api/messages" && req.method === "GET") {
    const channel = url.searchParams.get("channel") ?? "";
    if (!CHANNEL_RE.test(channel)) return fail(400, "Unknown channel");
    const after = Number(url.searchParams.get("after") ?? "0");
    if (!Number.isInteger(after) || after < 0) return fail(400, "Bad 'after'");
    const w = channelWhere(channel);
    const rows = await env.DB.prepare(
      `SELECT id, from_account, to_account, body, created_at FROM (
         SELECT * FROM messages WHERE ${w.sql} AND id > ? ORDER BY id DESC LIMIT 100
       ) ORDER BY id ASC`,
    )
      .bind(...w.binds, after)
      .all();
    return json({ messages: rows.results });
  }

  if (path === "/api/messages" && req.method === "POST") {
    let body: { channel?: unknown; body?: unknown };
    try {
      body = await req.json();
    } catch {
      return fail(400, "Invalid JSON");
    }
    const channel = typeof body.channel === "string" ? body.channel : "";
    const text = typeof body.body === "string" ? body.body.trim() : "";
    if (!CHANNEL_RE.test(channel) || channel === "muse") return fail(400, "You can post to 'all' or one account");
    if (text.length === 0) return fail(400, "Message is empty");
    if (text.length > CHAT_BODY_MAX) return fail(400, `Message is longer than ${CHAT_BODY_MAX} characters`);
    const to = channel === "all" ? "all" : channel.slice(3);
    if (to !== "all" && !(await accountExists(env, to))) return fail(404, `Account '${to}' is not known yet`);
    const r = await env.DB.prepare(
      "INSERT INTO messages (from_account, to_account, body, created_at) VALUES ('user', ?, ?, ?)",
    )
      .bind(to, text, now())
      .run();
    return json({ id: r.meta.last_row_id });
  }

  if (path === "/api/read" && req.method === "POST") {
    let body: { channel?: unknown; last_id?: unknown };
    try {
      body = await req.json();
    } catch {
      return fail(400, "Invalid JSON");
    }
    const channel = typeof body.channel === "string" ? body.channel : "";
    const lastId = body.last_id;
    if (!CHANNEL_RE.test(channel)) return fail(400, "Unknown channel");
    if (typeof lastId !== "number" || !Number.isInteger(lastId) || lastId < 0) return fail(400, "Bad last_id");
    await env.DB.prepare(
      `INSERT INTO user_reads (channel, last_read_id) VALUES (?1, ?2)
       ON CONFLICT(channel) DO UPDATE SET last_read_id = MAX(user_reads.last_read_id, excluded.last_read_id)`,
    )
      .bind(channel, lastId)
      .run();
    return json({ ok: true });
  }

  if (path === "/api/memories" && req.method === "GET") {
    const q = (url.searchParams.get("q") ?? "").slice(0, 100);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      const rows = await env.DB.prepare(
        `SELECT key, title, author, version, updated_at, substr(body, 1, 160) AS snippet FROM memories
         WHERE key LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\' OR body LIKE ?1 ESCAPE '\\'
         ORDER BY updated_at DESC LIMIT 100`,
      )
        .bind(like)
        .all();
      return json({ memories: rows.results });
    }
    const rows = await env.DB.prepare(
      "SELECT key, title, author, version, updated_at, substr(body, 1, 160) AS snippet FROM memories ORDER BY updated_at DESC LIMIT 100",
    ).all();
    return json({ memories: rows.results });
  }

  if (path === "/api/memory" && req.method === "GET") {
    const key = url.searchParams.get("key") ?? "";
    const row = await env.DB.prepare(
      "SELECT key, title, body, author, version, updated_at FROM memories WHERE key = ?",
    )
      .bind(key)
      .first();
    if (!row) return fail(404, "Memory not found");
    return json({ memory: row });
  }

  return fail(404, "Not found");
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    const who = await verifyAccess(req, env);
    if (!who) return fail(401, "Not signed in through Cloudflare Access");
    try {
      return await api(req, env, url);
    } catch (e) {
      console.error("api failure", url.pathname, e);
      return fail(500, "Server error");
    }
  },
};
