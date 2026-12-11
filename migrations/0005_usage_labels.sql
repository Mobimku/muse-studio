-- Usage as Muse itself shows it: the weekly bar is a percentage and the bonus
-- tokens are a server label ("1B tokens left") whose raw unit is unknown, so
-- labels are stored as text instead of guessed numbers. Each account also says
-- whether it can generate images and videos right now.
ALTER TABLE account_usage ADD COLUMN weekly_percent REAL;
ALTER TABLE account_usage ADD COLUMN weekly_label TEXT NOT NULL DEFAULT '';
ALTER TABLE account_usage ADD COLUMN plan TEXT NOT NULL DEFAULT '';
ALTER TABLE account_usage ADD COLUMN bonus_label TEXT NOT NULL DEFAULT '';
ALTER TABLE account_usage ADD COLUMN reset_label TEXT NOT NULL DEFAULT '';
ALTER TABLE account_usage ADD COLUMN quota_status TEXT NOT NULL DEFAULT '';
ALTER TABLE account_usage ADD COLUMN image_ready INTEGER;
ALTER TABLE account_usage ADD COLUMN video_ready INTEGER;
