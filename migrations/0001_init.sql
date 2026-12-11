-- Shared memory: one row per fact, optimistic versioning.
CREATE TABLE IF NOT EXISTS memories (
  key        TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  author     TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

-- Chat between accounts and the human ('user'). to_account may be an account, 'all' or 'user'.
CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  from_account TEXT NOT NULL,
  to_account   TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_to ON messages (to_account, id);

-- Per-account read cursor and presence.
CREATE TABLE IF NOT EXISTS account_state (
  account      TEXT PRIMARY KEY,
  last_read_id INTEGER NOT NULL DEFAULT 0,
  last_seen    INTEGER NOT NULL DEFAULT 0
);
