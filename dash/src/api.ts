// Studio dashboard API: every /api/* route, after the Access check in index.ts.

import {
  ACCOUNT_RE,
  MEDIA_MAX_BYTES,
  MEDIA_TOTAL_MAX_BYTES,
  RESERVED_NAMES,
  mediaCapError,
  mediaUsedBytes,
  STATUS_LABEL,
  accountKnown,
  advanceWorkflow,
  createTask,
  linksFrom,
  isTaskStatus,
  logActivity,
  newMediaId,
  newToken,
  nextRoutineRun,
  notifyAssignee,
  now,
  postMessage,
  sha256Hex,
} from "../../shared/workspace";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  MEDIA: R2Bucket;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_BYPASS_ACCESS?: string;
}

const CHAT_BODY_MAX = 2000;
const MEMORY_BODY_MAX = 8000;
const CHANNEL_RE = /^(all|muse|dm:[a-z0-9._-]{1,40})$/;
const KEY_RE = /^[a-z0-9][a-z0-9._\/-]{0,79}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ME = "user";

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const fail = (status: number, message: string) => json({ error: message }, status);

type Body = Record<string, unknown>;

function s(b: Body, name: string, max: number, opts: { optional?: boolean; trim?: boolean } = {}): string {
  const v = b[name];
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return "";
    throw new HttpError(400, `'${name}' wajib diisi`);
  }
  if (typeof v !== "string") throw new HttpError(400, `'${name}' harus teks`);
  const out = opts.trim === false ? v : v.trim();
  if (!out && !opts.optional) throw new HttpError(400, `'${name}' wajib diisi`);
  if (out.length > max) throw new HttpError(400, `'${name}' terlalu panjang (maks ${max} karakter)`);
  return out;
}

function n(b: Body, name: string, min: number, max: number, def?: number): number {
  const v = b[name];
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    throw new HttpError(400, `'${name}' wajib diisi`);
  }
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new HttpError(400, `'${name}' harus angka ${min} sampai ${max}`);
  }
  return v;
}

const int = (b: Body, name: string, min: number, max: number, def?: number) => {
  const v = n(b, name, min, max, def);
  if (!Number.isInteger(v)) throw new HttpError(400, `'${name}' harus bilangan bulat`);
  return v;
};

function qInt(url: URL, name: string): number {
  const v = Number(url.searchParams.get(name));
  if (!Number.isInteger(v) || v < 1) throw new HttpError(400, `'${name}' tidak valid`);
  return v;
}

function channelWhere(channel: string): { sql: string; binds: string[] } {
  if (channel === "all") return { sql: "m.to_account = 'all'", binds: [] };
  if (channel === "muse") return { sql: "m.from_account != 'user' AND m.to_account NOT IN ('user', 'all')", binds: [] };
  const acct = channel.slice(3);
  return {
    sql: "((m.from_account = ? AND m.to_account = 'user') OR (m.from_account = 'user' AND m.to_account = ?))",
    binds: [acct, acct],
  };
}

function mediaKind(type: string): "image" | "video" | "audio" | "file" {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "file";
}

async function requireAccount(env: Env, account: string): Promise<void> {
  if (!(await accountKnown(env.DB, account))) throw new HttpError(404, `Akun '${account}' tidak dikenal`);
}

// Overview, brief, activity

async function unreadMap(env: Env): Promise<Record<string, number>> {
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
  const unread: Record<string, number> = { all: counts?.all_unread ?? 0, muse: counts?.muse_unread ?? 0 };
  for (const r of dm.results) unread[`dm:${r.account}`] = r.n;
  return unread;
}

async function accountsWithState(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT a.account, a.display_name, a.color, a.created_at, COALESCE(s.last_seen, 0) AS last_seen,
       a.usage_requested_at,
       (SELECT COUNT(*) FROM tasks t WHERE t.assignee = a.account AND t.status != 'done') AS open_tasks,
       (SELECT COUNT(*) FROM media md WHERE md.uploaded_by = a.account) AS media_count,
       (SELECT t.id || ' ' || t.title FROM tasks t WHERE t.assignee = a.account AND t.status = 'doing'
          ORDER BY t.updated_at DESC LIMIT 1) AS current_task,
       (SELECT m.body FROM messages m WHERE m.from_account = a.account ORDER BY m.id DESC LIMIT 1) AS last_message,
       u.weekly_percent, u.weekly_used, u.weekly_limit, u.weekly_label, u.plan, u.additional_percent,
       u.bonus_label, u.bonus_tokens, u.unit AS usage_unit, u.reset_label, u.resets_at, u.quota_status, u.image_ready, u.video_ready,
       u.note AS usage_note, u.reported_at AS usage_at
     FROM accounts a LEFT JOIN account_state s ON s.account = a.account
     LEFT JOIN account_usage u ON u.id = (SELECT MAX(id) FROM account_usage WHERE account = a.account)
     ORDER BY a.display_name COLLATE NOCASE`,
  ).all();
  return rows.results;
}

async function overview(env: Env) {
  const [accounts, unread, counts] = await Promise.all([
    accountsWithState(env),
    unreadMap(env),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM approvals WHERE status = 'pending') AS approvals,
              (SELECT COUNT(*) FROM tasks WHERE status = 'review') AS review`,
    ).first<{ approvals: number; review: number }>(),
  ]);
  return { accounts, unread, approvals_pending: counts?.approvals ?? 0, tasks_review: counts?.review ?? 0, server_time: now() };
}

async function brief(env: Env) {
  const [approvals, review, doing, runs, routines, activity, totals] = await Promise.all([
    env.DB.prepare(
      "SELECT id, account, title, detail, task_id, created_at FROM approvals WHERE status = 'pending' ORDER BY id",
    ).all(),
    env.DB.prepare(
      "SELECT id, title, assignee, progress, updated_at FROM tasks WHERE status = 'review' ORDER BY updated_at",
    ).all(),
    env.DB.prepare(
      "SELECT id, title, assignee, progress, updated_at FROM tasks WHERE status = 'doing' ORDER BY updated_at DESC LIMIT 12",
    ).all(),
    env.DB.prepare(
      `SELECT r.id, r.name, r.created_at,
         (SELECT COUNT(*) FROM workflow_steps s WHERE s.workflow_id = r.workflow_id) AS steps,
         (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id AND t.status = 'done') AS done
       FROM workflow_runs r WHERE r.status = 'running' ORDER BY r.id DESC LIMIT 10`,
    ).all(),
    env.DB.prepare(
      "SELECT id, name, target, next_run_at FROM routines WHERE enabled = 1 ORDER BY next_run_at LIMIT 5",
    ).all(),
    env.DB.prepare("SELECT id, actor, kind, summary, ref, created_at FROM activity ORDER BY id DESC LIMIT 15").all(),
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM tasks WHERE status = 'todo') AS todo,
              (SELECT COUNT(*) FROM tasks WHERE status = 'doing') AS doing,
              (SELECT COUNT(*) FROM tasks WHERE status = 'review') AS review,
              (SELECT COUNT(*) FROM tasks WHERE status = 'done') AS done,
              (SELECT COUNT(*) FROM media) AS media,
              (SELECT COUNT(*) FROM memories) AS memories`,
    ).first(),
  ]);
  return {
    approvals: approvals.results,
    review: review.results,
    doing: doing.results,
    runs: runs.results,
    routines: routines.results,
    activity: activity.results,
    totals,
    ...(await overview(env)),
  };
}

// Messages

async function listMessages(env: Env, url: URL) {
  const channel = url.searchParams.get("channel") ?? "";
  if (!CHANNEL_RE.test(channel)) throw new HttpError(400, "Kanal tidak dikenal");
  const after = Number(url.searchParams.get("after") ?? "0");
  if (!Number.isInteger(after) || after < 0) throw new HttpError(400, "'after' tidak valid");
  const w = channelWhere(channel);
  const rows = await env.DB.prepare(
    `SELECT * FROM (
       SELECT m.id, m.from_account, m.to_account, m.body, m.created_at, m.media_id,
         md.filename AS media_filename, md.content_type AS media_type, md.size AS media_size,
         (SELECT 1 FROM bookmarks b WHERE b.kind = 'message' AND b.ref = CAST(m.id AS TEXT)) AS bookmarked
       FROM messages m LEFT JOIN media md ON md.id = m.media_id
       WHERE ${w.sql} AND m.id > ? ORDER BY m.id DESC LIMIT 100
     ) ORDER BY id ASC`,
  )
    .bind(...w.binds, after)
    .all();
  return { messages: rows.results };
}

async function sendMessage(env: Env, b: Body) {
  const channel = s(b, "channel", 50);
  const text = s(b, "body", CHAT_BODY_MAX);
  const mediaId = s(b, "media_id", 40, { optional: true }) || null;
  if (!CHANNEL_RE.test(channel) || channel === "muse") throw new HttpError(400, "Kirim ke 'Semua akun' atau satu akun");
  const to = channel === "all" ? "all" : channel.slice(3);
  if (to !== "all") await requireAccount(env, to);
  if (mediaId && !(await env.DB.prepare("SELECT 1 FROM media WHERE id = ?").bind(mediaId).first())) {
    throw new HttpError(404, "File lampiran tidak ditemukan");
  }
  return { id: await postMessage(env.DB, ME, to, text, mediaId) };
}

async function channelDetails(env: Env, url: URL) {
  const channel = url.searchParams.get("channel") ?? "";
  if (!CHANNEL_RE.test(channel)) throw new HttpError(400, "Kanal tidak dikenal");
  const w = channelWhere(channel);
  const [media, mediaCount, msgs, members] = await Promise.all([
    env.DB.prepare(
      `SELECT md.id, md.filename, md.content_type, md.size, md.uploaded_by, md.created_at
       FROM messages m JOIN media md ON md.id = m.media_id WHERE ${w.sql} ORDER BY m.id DESC LIMIT 60`,
    )
      .bind(...w.binds)
      .all<{ content_type: string }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM messages m WHERE ${w.sql} AND m.media_id IS NOT NULL`)
      .bind(...w.binds)
      .first<{ n: number }>(),
    env.DB.prepare(
      `SELECT m.id, m.from_account, m.body, m.created_at FROM messages m
       WHERE ${w.sql} AND (m.body LIKE '%http://%' OR m.body LIKE '%https://%') ORDER BY m.id DESC LIMIT 300`,
    )
      .bind(...w.binds)
      .all<{ id: number; from_account: string; body: string; created_at: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS n,
         SUM(CASE WHEN COALESCE(s.last_seen, 0) > ? THEN 1 ELSE 0 END) AS online
       FROM accounts a LEFT JOIN account_state s ON s.account = a.account`,
    )
      .bind(now() - 300)
      .first<{ n: number; online: number }>(),
  ]);
  const visual = media.results.filter((m) => /^(image|video)\//.test(m.content_type));
  const files = media.results.filter((m) => !/^(image|video)\//.test(m.content_type));
  const links = linksFrom(msgs.results.map((m) => ({ text: m.body, source: `message:${m.id}`, by: m.from_account, at: m.created_at })));
  return {
    media: visual.slice(0, 6),
    media_total: visual.length,
    files: files.slice(0, 4),
    files_total: (mediaCount?.n ?? 0) - visual.length,
    links: links.slice(0, 5),
    links_total: links.length,
    members: members?.n ?? 0,
    online: members?.online ?? 0,
  };
}

// Links

async function listLinks(env: Env) {
  const [msgs, mems, marks] = await Promise.all([
    env.DB.prepare(
      `SELECT id, from_account, to_account, body, created_at FROM messages
       WHERE body LIKE '%http://%' OR body LIKE '%https://%' ORDER BY id DESC LIMIT 1000`,
    ).all<{ id: number; from_account: string; to_account: string; body: string; created_at: number }>(),
    env.DB.prepare(
      `SELECT key, author, body, updated_at FROM memories
       WHERE body LIKE '%http://%' OR body LIKE '%https://%' ORDER BY updated_at DESC LIMIT 300`,
    ).all<{ key: string; author: string; body: string; updated_at: number }>(),
    env.DB.prepare("SELECT ref FROM bookmarks WHERE kind = 'link'").all<{ ref: string }>(),
  ]);
  const links = linksFrom([
    ...msgs.results.map((m) => ({ text: m.body, source: `message:${m.id}`, by: m.from_account, at: m.created_at })),
    ...mems.results.map((m) => ({ text: m.body, source: `memory:${m.key}`, by: m.author, at: m.updated_at })),
  ]).sort((a, b) => b.at - a.at);
  const marked = new Set(marks.results.map((r) => r.ref));
  return { links: links.map((l) => ({ ...l, bookmarked: marked.has(l.url) })) };
}

// Accounts and tokens

async function listAccounts(env: Env) {
  const [accounts, tokens] = await Promise.all([
    accountsWithState(env),
    env.DB.prepare(
      "SELECT id, account, hint, created_at, last_used_at, revoked_at FROM account_tokens ORDER BY id DESC",
    ).all(),
  ]);
  return { accounts, tokens: tokens.results };
}

async function usageHistory(env: Env, url: URL) {
  const account = url.searchParams.get("account") ?? "";
  const rows = await env.DB.prepare(
    `SELECT weekly_percent, additional_percent, weekly_used, weekly_limit, weekly_label, plan, bonus_label, bonus_tokens, unit,
       reset_label, resets_at, quota_status, image_ready, video_ready, note, reported_at
     FROM account_usage WHERE account = ? ORDER BY id DESC LIMIT 30`,
  )
    .bind(account)
    .all();
  return { usage: rows.results };
}

async function askUsage(env: Env, b: Body) {
  const target = s(b, "account", 40, { optional: true }) || "all";
  if (target !== "all") await requireAccount(env, target);
  await postMessage(
    env.DB,
    ME,
    target,
    "usage? Cek halaman Usage-mu sekarang dan panggil usage_report: persen weekly usage (weekly_percent), persen token tambahan yang terpakai (additional_percent) dan sisanya (bonus_label), nama paket, dan teks reset apa adanya. Sebutkan juga apakah kamu bisa generate gambar dan video sekarang (image_ready, video_ready), dan kalau tidak bisa, tulis alasannya di note. Jangan pakai memory atau chat untuk laporan ini.",
  );
  const t = now();
  if (target === "all") await env.DB.prepare("UPDATE accounts SET usage_requested_at = ?").bind(t).run();
  else await env.DB.prepare("UPDATE accounts SET usage_requested_at = ? WHERE account = ?").bind(t, target).run();
  return { ok: true, requested_at: t };
}

async function issueToken(env: Env, account: string): Promise<string> {
  const token = newToken();
  await env.DB.prepare("INSERT INTO account_tokens (account, token_hash, hint, created_at) VALUES (?, ?, ?, ?)")
    .bind(account, await sha256Hex(token), token.slice(-4), now())
    .run();
  return token;
}

async function createAccount(env: Env, b: Body) {
  const account = s(b, "account", 40).toLowerCase();
  if (!ACCOUNT_RE.test(account)) {
    throw new HttpError(400, "Nama akun: huruf kecil, angka, titik, garis bawah atau tanda hubung; maks 40 karakter");
  }
  if (RESERVED_NAMES.has(account)) throw new HttpError(400, `'${account}' dipakai sistem, pilih nama lain`);
  const display = s(b, "display_name", 60, { optional: true }) || account;
  const color = s(b, "color", 7, { optional: true }) || "#7C83F2";
  if (!COLOR_RE.test(color)) throw new HttpError(400, "Warna harus kode hex seperti #7C83F2");
  const r = await env.DB.prepare(
    "INSERT OR IGNORE INTO accounts (account, display_name, color, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(account, display, color, now())
    .run();
  if (r.meta.changes === 0) throw new HttpError(409, `Akun '${account}' sudah ada`);
  const token = await issueToken(env, account);
  await logActivity(env.DB, ME, "account.create", `menambah akun ${display}`, `account:${account}`);
  return { account, token };
}

// Removes the account from the workspace and revokes its dashboard tokens. Messages,
// tasks, memories and files stay. An account still listed in the ACCOUNT_TOKEN_HASHES
// secret can sign in again and comes back; remove it there too.
async function removeAccount(env: Env, b: Body) {
  const account = s(b, "account", 40);
  await requireAccount(env, account);
  const row = await env.DB.prepare("SELECT display_name FROM accounts WHERE account = ?").bind(account).first<{ display_name: string }>();
  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE account_tokens SET revoked_at = ? WHERE account = ? AND revoked_at IS NULL").bind(t, account),
    env.DB.prepare("DELETE FROM accounts WHERE account = ?").bind(account),
    env.DB.prepare("DELETE FROM account_state WHERE account = ?").bind(account),
  ]);
  await logActivity(env.DB, ME, "account.remove", `menghapus akun ${row?.display_name ?? account}`, `account:${account}`);
  return { ok: true };
}

async function updateAccount(env: Env, b: Body) {
  const account = s(b, "account", 40);
  await requireAccount(env, account);
  const display = s(b, "display_name", 60, { optional: true });
  const color = s(b, "color", 7, { optional: true });
  if (color && !COLOR_RE.test(color)) throw new HttpError(400, "Warna harus kode hex seperti #7C83F2");
  const old = await env.DB.prepare("SELECT display_name FROM accounts WHERE account = ?")
    .bind(account)
    .first<{ display_name: string }>();
  await env.DB.prepare(
    "UPDATE accounts SET display_name = COALESCE(NULLIF(?, ''), display_name), color = COALESCE(NULLIF(?, ''), color) WHERE account = ?",
  )
    .bind(display, color, account)
    .run();
  if (display && old && display !== old.display_name) {
    await logActivity(env.DB, ME, "account.rename", `mengganti nama ${old.display_name} menjadi ${display}`, `account:${account}`);
  }
  return { ok: true };
}

async function newAccountToken(env: Env, b: Body) {
  const account = s(b, "account", 40);
  await requireAccount(env, account);
  const revokeOld = b.revoke_old === true;
  if (revokeOld) {
    await env.DB.prepare("UPDATE account_tokens SET revoked_at = ? WHERE account = ? AND revoked_at IS NULL")
      .bind(now(), account)
      .run();
  }
  const token = await issueToken(env, account);
  await logActivity(
    env.DB,
    ME,
    "token.create",
    `membuat token baru untuk ${account}` + (revokeOld ? " dan mencabut token lama" : ""),
    `account:${account}`,
  );
  return { account, token };
}

async function revokeToken(env: Env, b: Body) {
  const id = int(b, "token_id", 1, Number.MAX_SAFE_INTEGER);
  const row = await env.DB.prepare("SELECT account FROM account_tokens WHERE id = ?").bind(id).first<{ account: string }>();
  if (!row) throw new HttpError(404, "Token tidak ditemukan");
  await env.DB.prepare("UPDATE account_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now(), id).run();
  await logActivity(env.DB, ME, "token.revoke", `mencabut token ${row.account}`, `account:${row.account}`);
  return { ok: true };
}

// Tasks

async function listTasks(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT t.id, t.title, t.body, t.status, t.assignee, t.progress, t.position, t.run_id, t.created_by,
       t.created_at, t.updated_at, r.name AS run_name,
       (SELECT COUNT(*) FROM task_notes n WHERE n.task_id = t.id) AS notes,
       (SELECT 1 FROM bookmarks b WHERE b.kind = 'task' AND b.ref = CAST(t.id AS TEXT)) AS bookmarked
     FROM tasks t LEFT JOIN workflow_runs r ON r.id = t.run_id
     WHERE t.status != 'done' OR t.updated_at > ?
     ORDER BY t.status, t.position`,
  )
    .bind(now() - 30 * 86400)
    .all();
  return { tasks: rows.results };
}

async function readTask(env: Env, url: URL) {
  const id = qInt(url, "id");
  const task = await env.DB.prepare(
    `SELECT t.*, r.name AS run_name,
       (SELECT 1 FROM bookmarks b WHERE b.kind = 'task' AND b.ref = CAST(t.id AS TEXT)) AS bookmarked
     FROM tasks t LEFT JOIN workflow_runs r ON r.id = t.run_id WHERE t.id = ?`,
  )
    .bind(id)
    .first();
  if (!task) throw new HttpError(404, "Tugas tidak ditemukan");
  const notes = await env.DB.prepare("SELECT id, author, body, created_at FROM task_notes WHERE task_id = ? ORDER BY id")
    .bind(id)
    .all();
  const approvals = await env.DB.prepare(
    "SELECT id, account, title, status, created_at FROM approvals WHERE task_id = ? ORDER BY id DESC",
  )
    .bind(id)
    .all();
  return { task, notes: notes.results, approvals: approvals.results };
}

async function newTask(env: Env, b: Body) {
  const title = s(b, "title", 140);
  const body = s(b, "body", 4000, { optional: true });
  const assignee = s(b, "assignee", 40, { optional: true }) || null;
  const status = b.status === undefined ? "todo" : b.status;
  if (!isTaskStatus(status)) throw new HttpError(400, "Status tidak dikenal");
  if (assignee) await requireAccount(env, assignee);
  return { id: await createTask(env.DB, { title, body, assignee, status, created_by: ME }) };
}

async function updateTask(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const task = await env.DB.prepare("SELECT * FROM tasks WHERE id = ?").bind(id).first<{
    id: number;
    title: string;
    body: string;
    status: string;
    assignee: string | null;
  }>();
  if (!task) throw new HttpError(404, "Tugas tidak ditemukan");
  const t = now();
  const sets: string[] = [];
  const binds: unknown[] = [];
  const changes: string[] = [];
  if (b.title !== undefined) {
    sets.push("title = ?");
    binds.push(s(b, "title", 140));
  }
  if (b.body !== undefined) {
    sets.push("body = ?");
    binds.push(s(b, "body", 4000, { optional: true }));
  }
  let newAssignee: string | null | undefined;
  if (b.assignee !== undefined) {
    newAssignee = s(b, "assignee", 40, { optional: true }) || null;
    if (newAssignee) await requireAccount(env, newAssignee);
    sets.push("assignee = ?");
    binds.push(newAssignee);
    if (newAssignee !== task.assignee) changes.push(`ditugaskan ke ${newAssignee ?? "tidak ada"}`);
  }
  const status = b.status;
  if (status !== undefined) {
    if (!isTaskStatus(status)) throw new HttpError(400, "Status tidak dikenal");
    sets.push("status = ?");
    binds.push(status);
    if (status === "done") sets.push("progress = 100");
    if (status !== task.status) changes.push(`ke ${STATUS_LABEL[status]}`);
  }
  if (b.progress !== undefined) {
    sets.push("progress = ?");
    binds.push(int(b, "progress", 0, 100));
  }
  if (b.position !== undefined) {
    sets.push("position = ?");
    binds.push(n(b, "position", -1e9, 1e9));
  } else if (status !== undefined && status !== task.status) {
    sets.push("position = (SELECT COALESCE(MAX(position), 0) + 1 FROM tasks WHERE status = ?)");
    binds.push(status);
  }
  const stmts: D1PreparedStatement[] = [];
  if (sets.length) {
    sets.push("updated_at = ?");
    binds.push(t);
    stmts.push(env.DB.prepare(`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`).bind(...binds, id));
  }
  const note = s(b, "note", 2000, { optional: true });
  if (note) {
    stmts.push(
      env.DB.prepare("INSERT INTO task_notes (task_id, author, body, created_at) VALUES (?, ?, ?, ?)").bind(id, ME, note, t),
    );
    changes.push("menambah catatan");
  }
  if (stmts.length) await env.DB.batch(stmts);
  if (changes.length) await logActivity(env.DB, ME, "task.update", `#${id} "${task.title}": ${changes.join(", ")}`, `task:${id}`);
  if (newAssignee && newAssignee !== task.assignee) {
    await notifyAssignee(env.DB, id, (b.title as string) ?? task.title, (b.body as string) ?? task.body, newAssignee);
  } else if (note && task.assignee) {
    await postMessage(env.DB, ME, task.assignee, `Catatan baru di tugas #${id} ${task.title}:\n\n${note}`.slice(0, 2000));
  }
  if (status === "done" && task.status !== "done") await advanceWorkflow(env.DB, id, ME);
  return { ok: true };
}

async function deleteTask(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const task = await env.DB.prepare("SELECT title FROM tasks WHERE id = ?").bind(id).first<{ title: string }>();
  if (!task) throw new HttpError(404, "Tugas tidak ditemukan");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM task_notes WHERE task_id = ?").bind(id),
    env.DB.prepare("DELETE FROM bookmarks WHERE kind = 'task' AND ref = ?").bind(String(id)),
    env.DB.prepare("DELETE FROM tasks WHERE id = ?").bind(id),
  ]);
  await logActivity(env.DB, ME, "task.delete", `menghapus tugas #${id} "${task.title}"`);
  return { ok: true };
}

// Workflows

async function listWorkflows(env: Env) {
  const [flows, steps, runs] = await Promise.all([
    env.DB.prepare("SELECT id, name, description, created_at, updated_at FROM workflows ORDER BY name COLLATE NOCASE").all<{
      id: number;
    }>(),
    env.DB.prepare("SELECT id, workflow_id, position, title, body, assignee FROM workflow_steps ORDER BY workflow_id, position").all<{
      workflow_id: number;
    }>(),
    env.DB.prepare(
      `SELECT r.id, r.workflow_id, r.name, r.status, r.created_at, r.finished_at,
         (SELECT COUNT(*) FROM workflow_steps s WHERE s.workflow_id = r.workflow_id) AS steps,
         (SELECT COUNT(*) FROM tasks t WHERE t.run_id = r.id AND t.status = 'done') AS done,
         (SELECT t.title || ' · ' || COALESCE(t.assignee, '-') FROM tasks t WHERE t.run_id = r.id AND t.status != 'done'
            ORDER BY t.step_pos DESC LIMIT 1) AS current
       FROM workflow_runs r ORDER BY r.id DESC LIMIT 40`,
    ).all(),
  ]);
  return {
    workflows: flows.results.map((f) => ({ ...f, steps: steps.results.filter((st) => st.workflow_id === f.id) })),
    runs: runs.results,
  };
}

async function saveWorkflow(env: Env, b: Body) {
  const name = s(b, "name", 100);
  const description = s(b, "description", 1000, { optional: true });
  const raw = b.steps;
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "Workflow butuh minimal satu langkah");
  if (raw.length > 30) throw new HttpError(400, "Maksimal 30 langkah");
  const steps: { title: string; body: string; assignee: string | null }[] = [];
  for (const [i, st] of raw.entries()) {
    if (!st || typeof st !== "object") throw new HttpError(400, `Langkah ${i + 1} tidak valid`);
    const o = st as Body;
    const title = typeof o.title === "string" ? o.title.trim().slice(0, 120) : "";
    if (!title) throw new HttpError(400, `Langkah ${i + 1} butuh judul`);
    const assignee = typeof o.assignee === "string" && o.assignee ? o.assignee : null;
    if (assignee) await requireAccount(env, assignee);
    steps.push({ title, body: typeof o.body === "string" ? o.body.slice(0, 2000) : "", assignee });
  }
  const t = now();
  let id = b.id === undefined || b.id === null ? 0 : int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  if (id) {
    const r = await env.DB.prepare("UPDATE workflows SET name = ?, description = ?, updated_at = ? WHERE id = ?")
      .bind(name, description, t, id)
      .run();
    if (r.meta.changes === 0) throw new HttpError(404, "Workflow tidak ditemukan");
  } else {
    const r = await env.DB.prepare("INSERT INTO workflows (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .bind(name, description, t, t)
      .run();
    id = Number(r.meta.last_row_id);
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM workflow_steps WHERE workflow_id = ?").bind(id),
    ...steps.map((st, i) =>
      env.DB.prepare(
        "INSERT INTO workflow_steps (workflow_id, position, title, body, assignee) VALUES (?, ?, ?, ?, ?)",
      ).bind(id, i + 1, st.title, st.body, st.assignee),
    ),
  ]);
  await logActivity(env.DB, ME, "workflow.save", `menyimpan workflow "${name}"`, `workflow:${id}`);
  return { id };
}

async function deleteWorkflow(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const running = await env.DB.prepare("SELECT 1 FROM workflow_runs WHERE workflow_id = ? AND status = 'running'")
    .bind(id)
    .first();
  if (running) throw new HttpError(409, "Workflow ini masih berjalan. Selesaikan atau hentikan dulu.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM workflow_steps WHERE workflow_id = ?").bind(id),
    env.DB.prepare("DELETE FROM workflows WHERE id = ?").bind(id),
  ]);
  return { ok: true };
}

async function runWorkflow(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const flow = await env.DB.prepare("SELECT name FROM workflows WHERE id = ?").bind(id).first<{ name: string }>();
  if (!flow) throw new HttpError(404, "Workflow tidak ditemukan");
  const first = await env.DB.prepare(
    "SELECT position, title, body, assignee FROM workflow_steps WHERE workflow_id = ? ORDER BY position LIMIT 1",
  )
    .bind(id)
    .first<{ position: number; title: string; body: string; assignee: string | null }>();
  if (!first) throw new HttpError(400, "Workflow ini belum punya langkah");
  const name = s(b, "name", 100, { optional: true }) || flow.name;
  const r = await env.DB.prepare("INSERT INTO workflow_runs (workflow_id, name, created_at) VALUES (?, ?, ?)")
    .bind(id, name, now())
    .run();
  const runId = Number(r.meta.last_row_id);
  await logActivity(env.DB, ME, "workflow.run", `menjalankan workflow "${name}"`, `run:${runId}`);
  await createTask(env.DB, {
    title: `${name}: ${first.title}`,
    body: first.body,
    assignee: first.assignee,
    run_id: runId,
    step_pos: first.position,
    created_by: ME,
  });
  return { run_id: runId };
}

async function stopRun(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  await env.DB.prepare("UPDATE workflow_runs SET status = 'done', finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(now(), id)
    .run();
  await logActivity(env.DB, ME, "workflow.stop", `menghentikan run #${id}`, `run:${id}`);
  return { ok: true };
}

// Approvals

async function listApprovals(env: Env, url: URL) {
  const status = url.searchParams.get("status") ?? "pending";
  const rows = await env.DB.prepare(
    `SELECT a.*, t.title AS task_title FROM approvals a LEFT JOIN tasks t ON t.id = a.task_id
     ${status === "all" ? "" : "WHERE a.status = ?1"} ORDER BY a.id DESC LIMIT 100`,
  )
    .bind(...(status === "all" ? [] : [status]))
    .all();
  return { approvals: rows.results };
}

async function decideApproval(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const decision = b.decision;
  if (decision !== "approved" && decision !== "rejected") throw new HttpError(400, "Pilih setujui atau tolak");
  const note = s(b, "note", 1000, { optional: true });
  const row = await env.DB.prepare("SELECT account, title, status FROM approvals WHERE id = ?")
    .bind(id)
    .first<{ account: string; title: string; status: string }>();
  if (!row) throw new HttpError(404, "Permintaan tidak ditemukan");
  if (row.status !== "pending") throw new HttpError(409, "Permintaan ini sudah diputuskan");
  await env.DB.prepare("UPDATE approvals SET status = ?, note = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
    .bind(decision, note, now(), id)
    .run();
  const word = decision === "approved" ? "DISETUJUI" : "DITOLAK";
  await postMessage(
    env.DB,
    ME,
    row.account,
    `Persetujuan #${id} "${row.title}": ${word}.` + (note ? `\n\nCatatan: ${note}` : ""),
  );
  await logActivity(env.DB, ME, "approval.decide", `${decision === "approved" ? "menyetujui" : "menolak"} "${row.title}"`, `approval:${id}`);
  return { ok: true };
}

// Memories

async function listMemories(env: Env, url: URL) {
  const q = (url.searchParams.get("q") ?? "").slice(0, 100);
  const author = url.searchParams.get("author") ?? "";
  const where: string[] = [];
  const binds: unknown[] = [];
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    where.push("(key LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
    binds.push(like, like, like);
  }
  if (author) {
    where.push("author = ?");
    binds.push(author);
  }
  const rows = await env.DB.prepare(
    `SELECT key, title, author, version, updated_at, substr(body, 1, 220) AS snippet,
       (SELECT 1 FROM bookmarks b WHERE b.kind = 'memory' AND b.ref = memories.key) AS bookmarked
     FROM memories ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY updated_at DESC LIMIT 200`,
  )
    .bind(...binds)
    .all();
  return { memories: rows.results };
}

async function readMemory(env: Env, url: URL) {
  const key = url.searchParams.get("key") ?? "";
  const version = url.searchParams.get("version");
  if (version) {
    const row = await env.DB.prepare(
      "SELECT key, title, body, author, version, updated_at FROM memory_versions WHERE key = ? AND version = ?",
    )
      .bind(key, Number(version))
      .first();
    if (!row) throw new HttpError(404, "Versi tidak ditemukan");
    return { memory: row, old: true };
  }
  const row = await env.DB.prepare(
    `SELECT key, title, body, author, version, updated_at,
       (SELECT 1 FROM bookmarks b WHERE b.kind = 'memory' AND b.ref = memories.key) AS bookmarked
     FROM memories WHERE key = ?`,
  )
    .bind(key)
    .first();
  if (!row) throw new HttpError(404, "Memori tidak ditemukan");
  const versions = await env.DB.prepare(
    "SELECT version, author, updated_at FROM memory_versions WHERE key = ? ORDER BY version DESC LIMIT 50",
  )
    .bind(key)
    .all();
  return { memory: row, versions: versions.results };
}

async function saveMemory(env: Env, b: Body) {
  const key = s(b, "key", 80);
  if (!KEY_RE.test(key)) throw new HttpError(400, "Kunci: huruf kecil, angka, . _ / - ; diawali huruf atau angka");
  const title = s(b, "title", 120);
  const body = s(b, "body", MEMORY_BODY_MAX, { trim: false });
  const expected = int(b, "expected_version", 0, Number.MAX_SAFE_INTEGER, 0);
  const t = now();
  const r =
    expected === 0
      ? await env.DB.prepare(
          "INSERT INTO memories (key, title, body, author, version, updated_at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(key) DO NOTHING",
        )
          .bind(key, title, body, ME, t)
          .run()
      : await env.DB.prepare(
          "UPDATE memories SET title = ?, body = ?, author = ?, updated_at = ?, version = version + 1 WHERE key = ? AND version = ?",
        )
          .bind(title, body, ME, t, key, expected)
          .run();
  if (r.meta.changes === 0) {
    throw new HttpError(
      409,
      expected === 0
        ? `Kunci '${key}' sudah dipakai.`
        : "Memori ini baru saja diubah akun lain. Muat ulang, lalu gabungkan perubahanmu.",
    );
  }
  await logActivity(env.DB, ME, "memory.write", `menulis memori "${title}"`, `memory:${key}`);
  return { key };
}

// Media

async function listMedia(env: Env, url: URL) {
  const kind = url.searchParams.get("kind") ?? "all";
  const by = url.searchParams.get("by") ?? "";
  const where: string[] = [];
  const binds: unknown[] = [];
  if (kind === "image") where.push("content_type LIKE 'image/%'");
  else if (kind === "video") where.push("content_type LIKE 'video/%'");
  else if (kind === "file") where.push("content_type NOT LIKE 'image/%' AND content_type NOT LIKE 'video/%'");
  if (by) {
    where.push("uploaded_by = ?");
    binds.push(by);
  }
  const rows = await env.DB.prepare(
    `SELECT id, filename, content_type, size, uploaded_by, caption, created_at,
       (SELECT 1 FROM bookmarks b WHERE b.kind = 'media' AND b.ref = media.id) AS bookmarked
     FROM media ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 300`,
  )
    .bind(...binds)
    .all();
  return { media: rows.results, used_bytes: await mediaUsedBytes(env.DB), max_bytes: MEDIA_TOTAL_MAX_BYTES };
}

async function uploadMedia(req: Request, env: Env, url: URL) {
  const filename = (url.searchParams.get("filename") ?? "").trim().slice(0, 200);
  if (!filename) throw new HttpError(400, "Nama file wajib ada");
  const caption = (url.searchParams.get("caption") ?? "").slice(0, 500);
  const size = Number(req.headers.get("Content-Length") ?? "NaN");
  if (!Number.isFinite(size) || size <= 0) throw new HttpError(411, "Ukuran file tidak terbaca");
  if (size > MEDIA_MAX_BYTES) throw new HttpError(413, `File terlalu besar (maks ${Math.floor(MEDIA_MAX_BYTES / 1048576)} MB)`);
  if (!req.body) throw new HttpError(400, "File kosong");
  if (await mediaCapError(env.DB, size)) {
    const used = await mediaUsedBytes(env.DB);
    throw new HttpError(
      507,
      `Penyimpanan penuh: ${(used / 1073741824).toFixed(2)} GB dari ${(MEDIA_TOTAL_MAX_BYTES / 1073741824).toFixed(0)} GB terpakai (batas agar tetap di free tier R2). Hapus file lama dulu.`,
    );
  }
  const type = (req.headers.get("Content-Type") || "application/octet-stream").split(";")[0].trim().slice(0, 100);
  const id = newMediaId();
  await env.MEDIA.put(id, req.body, { httpMetadata: { contentType: type } });
  await env.DB.prepare(
    "INSERT INTO media (id, filename, content_type, size, uploaded_by, caption, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, filename, type, size, ME, caption, now())
    .run();
  await logActivity(env.DB, ME, "media.upload", `mengunggah ${filename}`, `media:${id}`);
  return { id, filename, content_type: type, size };
}

async function rawMedia(req: Request, env: Env, url: URL): Promise<Response> {
  const id = url.searchParams.get("id") ?? "";
  const meta = await env.DB.prepare("SELECT filename, content_type FROM media WHERE id = ?")
    .bind(id)
    .first<{ filename: string; content_type: string }>();
  if (!meta) return fail(404, "File tidak ditemukan");
  const range = req.headers.get("Range");
  const obj = await env.MEDIA.get(id, range ? { range: req.headers } : undefined);
  if (!obj) return fail(404, "File tidak ditemukan di penyimpanan");
  const kind = mediaKind(meta.content_type);
  const inline = url.searchParams.get("download") !== "1" && kind !== "file";
  const headers = new Headers({
    "Content-Type": meta.content_type,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
    "Cache-Control": "private, max-age=86400",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    // Files come from agents: never let one run as a page on this origin.
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    ETag: obj.httpEtag,
  });
  const r = (obj as R2ObjectBody).range as { offset?: number; length?: number } | undefined;
  if (range && r && r.offset !== undefined) {
    const length = r.length ?? obj.size - r.offset;
    headers.set("Content-Range", `bytes ${r.offset}-${r.offset + length - 1}/${obj.size}`);
    headers.set("Content-Length", String(length));
    return new Response((obj as R2ObjectBody).body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response((obj as R2ObjectBody).body, { headers });
}

async function updateMedia(env: Env, b: Body) {
  const id = s(b, "id", 40);
  const caption = s(b, "caption", 500, { optional: true });
  await env.DB.prepare("UPDATE media SET caption = ? WHERE id = ?").bind(caption, id).run();
  return { ok: true };
}

async function deleteMedia(env: Env, b: Body) {
  const id = s(b, "id", 40);
  const row = await env.DB.prepare("SELECT filename FROM media WHERE id = ?").bind(id).first<{ filename: string }>();
  if (!row) throw new HttpError(404, "File tidak ditemukan");
  await env.MEDIA.delete(id);
  await env.DB.batch([
    env.DB.prepare("UPDATE messages SET media_id = NULL WHERE media_id = ?").bind(id),
    env.DB.prepare("DELETE FROM bookmarks WHERE kind = 'media' AND ref = ?").bind(id),
    env.DB.prepare("DELETE FROM media WHERE id = ?").bind(id),
  ]);
  await logActivity(env.DB, ME, "media.delete", `menghapus ${row.filename}`);
  return { ok: true };
}

// Bookmarks

const BOOKMARK_KINDS = new Set(["message", "memory", "media", "link", "task"]);

async function listBookmarks(env: Env) {
  const rows = await env.DB.prepare(
    `SELECT b.*,
       CASE b.kind
         WHEN 'message' THEN (SELECT m.body FROM messages m WHERE CAST(m.id AS TEXT) = b.ref)
         WHEN 'memory' THEN (SELECT substr(x.body, 1, 200) FROM memories x WHERE x.key = b.ref)
         WHEN 'media' THEN (SELECT md.content_type FROM media md WHERE md.id = b.ref)
         WHEN 'task' THEN (SELECT t.status FROM tasks t WHERE CAST(t.id AS TEXT) = b.ref)
       END AS extra,
       CASE b.kind WHEN 'message' THEN (SELECT m.from_account || '>' || m.to_account FROM messages m WHERE CAST(m.id AS TEXT) = b.ref) END AS route
     FROM bookmarks b ORDER BY b.id DESC`,
  ).all();
  return { bookmarks: rows.results };
}

async function toggleBookmark(env: Env, b: Body) {
  const kind = s(b, "kind", 20);
  if (!BOOKMARK_KINDS.has(kind)) throw new HttpError(400, "Jenis bookmark tidak dikenal");
  const ref = s(b, "ref", 2000);
  const title = s(b, "title", 200, { optional: true }) || ref.slice(0, 200);
  const del = await env.DB.prepare("DELETE FROM bookmarks WHERE kind = ? AND ref = ?").bind(kind, ref).run();
  if (del.meta.changes > 0) return { bookmarked: false };
  await env.DB.prepare("INSERT INTO bookmarks (kind, ref, title, created_at) VALUES (?, ?, ?, ?)")
    .bind(kind, ref, title, now())
    .run();
  return { bookmarked: true };
}

async function noteBookmark(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  await env.DB.prepare("UPDATE bookmarks SET note = ? WHERE id = ?").bind(s(b, "note", 500, { optional: true }), id).run();
  return { ok: true };
}

// Routines

async function listRoutines(env: Env) {
  const rows = await env.DB.prepare("SELECT * FROM routines ORDER BY name COLLATE NOCASE").all();
  return { routines: rows.results };
}

async function saveRoutine(env: Env, b: Body) {
  const name = s(b, "name", 100);
  const target = s(b, "target", 40);
  if (target !== "all") await requireAccount(env, target);
  const body = s(b, "body", CHAT_BODY_MAX);
  const days = int(b, "days", 0, 127);
  if (days === 0) throw new HttpError(400, "Pilih minimal satu hari");
  const timeMin = int(b, "time_min", 0, 1439);
  const enabled = b.enabled === false ? 0 : 1;
  const next = nextRoutineRun(days, timeMin, now());
  const id = b.id === undefined || b.id === null ? 0 : int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  if (id) {
    await env.DB.prepare(
      "UPDATE routines SET name = ?, target = ?, body = ?, days = ?, time_min = ?, enabled = ?, next_run_at = ? WHERE id = ?",
    )
      .bind(name, target, body, days, timeMin, enabled, next, id)
      .run();
    return { id };
  }
  const r = await env.DB.prepare(
    "INSERT INTO routines (name, target, body, days, time_min, enabled, next_run_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(name, target, body, days, timeMin, enabled, next, now())
    .run();
  await logActivity(env.DB, ME, "routine.save", `membuat rutinitas "${name}"`);
  return { id: Number(r.meta.last_row_id) };
}

async function deleteRoutine(env: Env, b: Body) {
  await env.DB.prepare("DELETE FROM routines WHERE id = ?").bind(int(b, "id", 1, Number.MAX_SAFE_INTEGER)).run();
  return { ok: true };
}

async function fireRoutine(env: Env, r: { id: number; name: string; target: string; body: string; days: number; time_min: number }) {
  await postMessage(env.DB, ME, r.target, r.body);
  const t = now();
  await env.DB.prepare("UPDATE routines SET last_run_at = ?, next_run_at = ? WHERE id = ?")
    .bind(t, nextRoutineRun(r.days, r.time_min, t), r.id)
    .run();
  await logActivity(env.DB, "system", "routine.run", `rutinitas "${r.name}" dikirim ke ${r.target === "all" ? "semua akun" : r.target}`);
}

async function runRoutineNow(env: Env, b: Body) {
  const id = int(b, "id", 1, Number.MAX_SAFE_INTEGER);
  const r = await env.DB.prepare("SELECT id, name, target, body, days, time_min FROM routines WHERE id = ?")
    .bind(id)
    .first<{ id: number; name: string; target: string; body: string; days: number; time_min: number }>();
  if (!r) throw new HttpError(404, "Rutinitas tidak ditemukan");
  await fireRoutine(env, r);
  return { ok: true };
}

/** Cron: send every routine that is due. */
export async function runDueRoutines(env: Env): Promise<void> {
  const due = await env.DB.prepare(
    "SELECT id, name, target, body, days, time_min FROM routines WHERE enabled = 1 AND next_run_at <= ? LIMIT 20",
  )
    .bind(now())
    .all<{ id: number; name: string; target: string; body: string; days: number; time_min: number }>();
  for (const r of due.results) {
    try {
      await fireRoutine(env, r);
    } catch (e) {
      console.error("routine failed", r.id, e);
    }
  }
}

// Activity

async function listActivity(env: Env, url: URL) {
  const before = Number(url.searchParams.get("before") ?? "0");
  const rows = await env.DB.prepare(
    `SELECT id, actor, kind, summary, ref, created_at FROM activity ${before > 0 ? "WHERE id < ?1" : ""} ORDER BY id DESC LIMIT 50`,
  )
    .bind(...(before > 0 ? [before] : []))
    .all();
  return { activity: rows.results };
}

// Router

type Handler = (ctx: { req: Request; env: Env; url: URL; body: Body }) => Promise<unknown>;

const GET: Record<string, Handler> = {
  "/api/overview": ({ env }) => overview(env),
  "/api/brief": ({ env }) => brief(env),
  "/api/messages": ({ env, url }) => listMessages(env, url),
  "/api/channel": ({ env, url }) => channelDetails(env, url),
  "/api/accounts": ({ env }) => listAccounts(env),
  "/api/usage": ({ env, url }) => usageHistory(env, url),
  "/api/tasks": ({ env }) => listTasks(env),
  "/api/task": ({ env, url }) => readTask(env, url),
  "/api/workflows": ({ env }) => listWorkflows(env),
  "/api/approvals": ({ env, url }) => listApprovals(env, url),
  "/api/memories": ({ env, url }) => listMemories(env, url),
  "/api/memory": ({ env, url }) => readMemory(env, url),
  "/api/media": ({ env, url }) => listMedia(env, url),
  "/api/links": ({ env }) => listLinks(env),
  "/api/bookmarks": ({ env }) => listBookmarks(env),
  "/api/routines": ({ env }) => listRoutines(env),
  "/api/activity": ({ env, url }) => listActivity(env, url),
};

const POST: Record<string, Handler> = {
  "/api/messages": ({ env, body }) => sendMessage(env, body),
  "/api/read": async ({ env, body }) => {
    const channel = s(body, "channel", 50);
    if (!CHANNEL_RE.test(channel)) throw new HttpError(400, "Kanal tidak dikenal");
    const lastId = int(body, "last_id", 0, Number.MAX_SAFE_INTEGER);
    await env.DB.prepare(
      `INSERT INTO user_reads (channel, last_read_id) VALUES (?1, ?2)
       ON CONFLICT(channel) DO UPDATE SET last_read_id = MAX(user_reads.last_read_id, excluded.last_read_id)`,
    )
      .bind(channel, lastId)
      .run();
    return { ok: true };
  },
  "/api/accounts": ({ env, body }) => createAccount(env, body),
  "/api/accounts/update": ({ env, body }) => updateAccount(env, body),
  "/api/accounts/remove": ({ env, body }) => removeAccount(env, body),
  "/api/accounts/token": ({ env, body }) => newAccountToken(env, body),
  "/api/accounts/revoke": ({ env, body }) => revokeToken(env, body),
  "/api/usage/ask": ({ env, body }) => askUsage(env, body),
  "/api/tasks": ({ env, body }) => newTask(env, body),
  "/api/tasks/update": ({ env, body }) => updateTask(env, body),
  "/api/tasks/delete": ({ env, body }) => deleteTask(env, body),
  "/api/workflows": ({ env, body }) => saveWorkflow(env, body),
  "/api/workflows/delete": ({ env, body }) => deleteWorkflow(env, body),
  "/api/workflows/run": ({ env, body }) => runWorkflow(env, body),
  "/api/workflows/stop": ({ env, body }) => stopRun(env, body),
  "/api/approvals/decide": ({ env, body }) => decideApproval(env, body),
  "/api/memory": ({ env, body }) => saveMemory(env, body),
  "/api/media/update": ({ env, body }) => updateMedia(env, body),
  "/api/media/delete": ({ env, body }) => deleteMedia(env, body),
  "/api/bookmarks/toggle": ({ env, body }) => toggleBookmark(env, body),
  "/api/bookmarks/note": ({ env, body }) => noteBookmark(env, body),
  "/api/routines": ({ env, body }) => saveRoutine(env, body),
  "/api/routines/delete": ({ env, body }) => deleteRoutine(env, body),
  "/api/routines/run": ({ env, body }) => runRoutineNow(env, body),
};

export async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  try {
    if (req.method === "POST" || req.method === "PUT") {
      // Same-origin check against cross-site requests riding the Access cookie.
      if (req.headers.get("Origin") !== url.origin) return fail(403, "Permintaan lintas situs ditolak");
    }
    if (req.method === "GET" && path === "/api/media/raw") return await rawMedia(req, env, url);
    if (req.method === "PUT" && path === "/api/media") return json(await uploadMedia(req, env, url));

    if (req.method === "GET" && GET[path]) return json(await GET[path]({ req, env, url, body: {} }));
    if (req.method === "POST" && POST[path]) {
      if (!(req.headers.get("Content-Type") ?? "").startsWith("application/json")) return fail(415, "Kirim JSON");
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return fail(400, "JSON tidak valid");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "JSON tidak valid");
      return json(await POST[path]({ req, env, url, body: body as Body }));
    }
    return fail(404, "Tidak ditemukan");
  } catch (e) {
    if (e instanceof HttpError) return fail(e.status, e.message);
    throw e;
  }
}
