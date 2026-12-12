-- Usage refresh: Muse shows a second bar for additional (top-up) tokens as a
-- percent, and the dashboard can ask an account for a fresh usage report.
-- usage_requested_at is when the owner last pressed "Perbarui"; the card shows
-- a pending state until a report newer than that arrives.
ALTER TABLE account_usage ADD COLUMN additional_percent REAL;
ALTER TABLE accounts ADD COLUMN usage_requested_at INTEGER;
