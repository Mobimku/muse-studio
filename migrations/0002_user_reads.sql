-- Read cursors for the human owner on the dashboard, one per channel
-- ('all', 'muse', 'dm:<account>').
CREATE TABLE IF NOT EXISTS user_reads (
  channel      TEXT PRIMARY KEY,
  last_read_id INTEGER NOT NULL DEFAULT 0
);
