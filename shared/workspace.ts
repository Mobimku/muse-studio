// Logic shared by studio-mcp (src/) and studio-dash (dash/src/): tasks, workflow
// steps, notifications, activity log and tokens. Both Workers bundle this file.

export const TASK_STATUSES = ["todo", "doing", "review", "done"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const ACCOUNT_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const RESERVED_NAMES = new Set(["all", "user", "muse", "owner", "system"]);
export const MEDIA_MAX_BYTES = 95 * 1024 * 1024; // under the Workers request body limit
// Stay inside the R2 free tier (10 GB-month of storage): uploads stop at 9 GB in total.
export const MEDIA_TOTAL_MAX_BYTES = 9 * 1024 * 1024 * 1024;

export async function mediaUsedBytes(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COALESCE(SUM(size), 0) AS used FROM media").first<{ used: number }>();
  return row?.used ?? 0;
}

/** Message for an upload that would pass the storage cap, or null when it fits. */
export async function mediaCapError(db: D1Database, size: number): Promise<string | null> {
  const used = await mediaUsedBytes(db);
  if (used + size <= MEDIA_TOTAL_MAX_BYTES) return null;
  const gb = (n: number) => (n / 1073741824).toFixed(2);
  return `Storage limit reached: ${gb(used)} GB of ${gb(MEDIA_TOTAL_MAX_BYTES)} GB used (kept inside the R2 free tier). Ask the owner to delete old files in the gallery.`;
}

export const now = () => Math.floor(Date.now() / 1000);

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "Antre",
  doing: "Dikerjakan",
  review: "Review",
  done: "Selesai",
};

export function isTaskStatus(v: unknown): v is TaskStatus {
  return typeof v === "string" && (TASK_STATUSES as readonly string[]).includes(v);
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function newToken(): string {
  return "sm_" + b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function newMediaId(): string {
  return "m_" + b64url(crypto.getRandomValues(new Uint8Array(12)));
}

export async function logActivity(
  db: D1Database,
  actor: string,
  kind: string,
  summary: string,
  ref: string | null = null,
): Promise<void> {
  await db
    .prepare("INSERT INTO activity (actor, kind, summary, ref, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(actor, kind, summary.slice(0, 300), ref, now())
    .run();
}

/** A chat message; to a Muse account it also wakes that account's /poll. */
export async function postMessage(
  db: D1Database,
  from: string,
  to: string,
  body: string,
  mediaId: string | null = null,
): Promise<number> {
  const r = await db
    .prepare("INSERT INTO messages (from_account, to_account, body, created_at, media_id) VALUES (?, ?, ?, ?, ?)")
    .bind(from, to, body, now(), mediaId)
    .run();
  return Number(r.meta.last_row_id);
}

export async function accountKnown(db: D1Database, account: string): Promise<boolean> {
  const row = await db.prepare("SELECT 1 FROM accounts WHERE account = ?").bind(account).first();
  return row !== null;
}

export interface NewTask {
  title: string;
  body?: string;
  status?: TaskStatus;
  assignee?: string | null;
  run_id?: number | null;
  step_pos?: number | null;
  created_by: string;
}

/** Creates a task at the bottom of its column and tells the assignee about it. */
export async function createTask(db: D1Database, t: NewTask): Promise<number> {
  const status = t.status ?? "todo";
  const pos = await db
    .prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM tasks WHERE status = ?")
    .bind(status)
    .first<{ p: number }>();
  const ts = now();
  const r = await db
    .prepare(
      `INSERT INTO tasks (title, body, status, assignee, progress, position, run_id, step_pos, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      t.title,
      t.body ?? "",
      status,
      t.assignee ?? null,
      pos?.p ?? 1,
      t.run_id ?? null,
      t.step_pos ?? null,
      t.created_by,
      ts,
      ts,
    )
    .run();
  const id = Number(r.meta.last_row_id);
  await logActivity(db, t.created_by, "task.create", `membuat tugas #${id} "${t.title}"`, `task:${id}`);
  if (t.assignee && t.assignee !== t.created_by) await notifyAssignee(db, id, t.title, t.body ?? "", t.assignee);
  return id;
}

export async function notifyAssignee(
  db: D1Database,
  id: number,
  title: string,
  body: string,
  assignee: string,
): Promise<void> {
  const text =
    `Tugas baru untukmu: #${id} ${title}` +
    (body ? `\n\n${body}` : "") +
    `\n\nPakai task_update (id ${id}) untuk memindahkan status dan mencatat progres.`;
  await postMessage(db, "user", assignee, text.slice(0, 2000));
}

/**
 * Called after a task moves to 'done'. When it belongs to a workflow run, creates the
 * next step's task, or marks the run finished when no step is left.
 */
export async function advanceWorkflow(db: D1Database, taskId: number, actor: string): Promise<void> {
  const task = await db
    .prepare("SELECT run_id, step_pos FROM tasks WHERE id = ?")
    .bind(taskId)
    .first<{ run_id: number | null; step_pos: number | null }>();
  if (!task || task.run_id === null || task.step_pos === null) return;
  const run = await db
    .prepare("SELECT id, workflow_id, name, status FROM workflow_runs WHERE id = ?")
    .bind(task.run_id)
    .first<{ id: number; workflow_id: number; name: string; status: string }>();
  if (!run || run.status !== "running") return;
  // Already advanced (task reopened and finished again)?
  const later = await db
    .prepare("SELECT 1 FROM tasks WHERE run_id = ? AND step_pos > ?")
    .bind(run.id, task.step_pos)
    .first();
  if (later) return;
  const next = await db
    .prepare(
      "SELECT position, title, body, assignee FROM workflow_steps WHERE workflow_id = ? AND position > ? ORDER BY position LIMIT 1",
    )
    .bind(run.workflow_id, task.step_pos)
    .first<{ position: number; title: string; body: string; assignee: string | null }>();
  if (!next) {
    await db.prepare("UPDATE workflow_runs SET status = 'done', finished_at = ? WHERE id = ?").bind(now(), run.id).run();
    await logActivity(db, actor, "workflow.done", `workflow "${run.name}" selesai`, `run:${run.id}`);
    return;
  }
  await createTask(db, {
    title: `${run.name}: ${next.title}`,
    body: next.body,
    assignee: next.assignee,
    run_id: run.id,
    step_pos: next.position,
    created_by: "user",
  });
}

/** Next time a routine fires, in epoch seconds. WIB is UTC+7 all year (no DST). */
export function nextRoutineRun(days: number, timeMin: number, after: number): number {
  const WIB = 7 * 3600;
  const local = after + WIB;
  const dayStart = local - (local % 86400);
  for (let i = 0; i < 8; i++) {
    const start = dayStart + i * 86400;
    const at = start + timeMin * 60;
    const dow = (Math.floor(start / 86400) + 4) % 7; // 1970-01-01 was a Thursday
    if (at > local && (days & (1 << dow)) !== 0) return at - WIB;
  }
  return after + 7 * 86400; // no day selected: far enough to never matter
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`)\]]+/gi;
export function extractUrls(text: string): string[] {
  const found = text.match(URL_RE) ?? [];
  return found.map((u) => u.replace(/[.,;:!?]+$/, ""));
}

/** Unique URLs found in messages and memories, with where each was first seen. */
export interface LinkSrc {
  text: string;
  source: string;
  by: string;
  at: number;
}

export function linksFrom(src: LinkSrc[]) {
  const seen = new Map<string, { url: string; host: string; source: string; by: string; at: number; count: number }>();
  for (const item of src) {
    for (const u of extractUrls(item.text)) {
      let host = "";
      try {
        host = new URL(u).hostname.replace(/^www\./, "");
      } catch {
        continue;
      }
      const cur = seen.get(u);
      if (cur) cur.count++;
      else seen.set(u, { url: u, host, source: item.source, by: item.by, at: item.at, count: 1 });
    }
  }
  return [...seen.values()];
}
