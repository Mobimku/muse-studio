-- Usage each Muse account reports about itself (weekly quota and bonus tokens on
-- the Muse platform). Muse has no API for this, so the account reports it with
-- the usage_report tool. One row per report; the dashboard shows the latest.
CREATE TABLE IF NOT EXISTS account_usage (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  account      TEXT NOT NULL,
  weekly_used  REAL,
  weekly_limit REAL,
  bonus_tokens REAL,
  unit         TEXT NOT NULL DEFAULT '',
  resets_at    INTEGER,
  note         TEXT NOT NULL DEFAULT '',
  reported_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_account ON account_usage (account, id);
