-- Workspace features: accounts and tokens, tasks (Kanban), workflows, approvals,
-- media (R2), bookmarks, routines, activity log and memory history.

-- Muse accounts. `account` is the stable id used in messages and tools;
-- display_name is what the dashboard shows and can be renamed freely.
CREATE TABLE IF NOT EXISTS accounts (
  account      TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  color        TEXT NOT NULL DEFAULT '#7C83F2',
  created_at   INTEGER NOT NULL
);
-- Accounts that already talked to studio-mcp keep working and get a row.
INSERT OR IGNORE INTO accounts (account, display_name, created_at)
  SELECT account, account, COALESCE(NULLIF(last_seen, 0), CAST(strftime('%s', 'now') AS INTEGER))
  FROM account_state WHERE account != 'user';

-- Tokens made on the dashboard. Only the sha256 hash is stored.
-- The ACCOUNT_TOKEN_HASHES secret keeps working alongside this table.
CREATE TABLE IF NOT EXISTS account_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  account      TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  hint         TEXT NOT NULL,           -- last 4 characters, to tell tokens apart
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  revoked_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tokens_account ON account_tokens (account);

-- Kanban tasks. status: todo | doing | review | done.
CREATE TABLE IF NOT EXISTS tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'todo',
  assignee   TEXT,
  progress   INTEGER NOT NULL DEFAULT 0,
  position   REAL NOT NULL DEFAULT 0,
  run_id     INTEGER,
  step_pos   INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status, position);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks (assignee, status);

CREATE TABLE IF NOT EXISTS task_notes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id    INTEGER NOT NULL,
  author     TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_task_notes ON task_notes (task_id, id);

-- Workflow templates: ordered steps, each for one account. Running one creates
-- the first step's task; finishing a step's task creates the next one.
CREATE TABLE IF NOT EXISTS workflows (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_steps (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL,
  position    INTEGER NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  assignee    TEXT
);
CREATE INDEX IF NOT EXISTS idx_steps ON workflow_steps (workflow_id, position);
CREATE TABLE IF NOT EXISTS workflow_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'running', -- running | done
  created_at  INTEGER NOT NULL,
  finished_at INTEGER
);

-- A Muse asks the owner before an important step. status: pending | approved | rejected.
CREATE TABLE IF NOT EXISTS approvals (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account    TEXT NOT NULL,
  title      TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  task_id    INTEGER,
  status     TEXT NOT NULL DEFAULT 'pending',
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_approvals_status ON approvals (status, id);

-- Files in the R2 bucket (object key = id).
CREATE TABLE IF NOT EXISTS media (
  id           TEXT PRIMARY KEY,
  filename     TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size         INTEGER NOT NULL,
  uploaded_by  TEXT NOT NULL,
  caption      TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_created ON media (created_at);

-- A message may carry one file.
ALTER TABLE messages ADD COLUMN media_id TEXT;

-- Owner bookmarks. kind: message | memory | media | link | task.
CREATE TABLE IF NOT EXISTS bookmarks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  ref        TEXT NOT NULL,
  title      TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (kind, ref)
);

-- Scheduled messages from the owner. days: bitmask, bit 0 = Sunday.
-- time_min: minutes after midnight in WIB (UTC+7).
CREATE TABLE IF NOT EXISTS routines (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  target      TEXT NOT NULL,
  body        TEXT NOT NULL,
  days        INTEGER NOT NULL DEFAULT 62,
  time_min    INTEGER NOT NULL DEFAULT 480,
  enabled     INTEGER NOT NULL DEFAULT 1,
  next_run_at INTEGER NOT NULL,
  last_run_at INTEGER,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_routines_due ON routines (enabled, next_run_at);

CREATE TABLE IF NOT EXISTS activity (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  kind       TEXT NOT NULL,
  summary    TEXT NOT NULL,
  ref        TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity ON activity (id);

-- Earlier versions of each memory, kept on every update.
CREATE TABLE IF NOT EXISTS memory_versions (
  key        TEXT NOT NULL,
  version    INTEGER NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  author     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (key, version)
);
CREATE TRIGGER IF NOT EXISTS memories_keep_version
BEFORE UPDATE OF body, title ON memories
BEGIN
  INSERT OR REPLACE INTO memory_versions (key, version, title, body, author, updated_at)
  VALUES (OLD.key, OLD.version, OLD.title, OLD.body, OLD.author, OLD.updated_at);
END;
