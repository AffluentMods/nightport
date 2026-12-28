-- 047: how a team starts (2026-12-25). plan_first: its work list is written and shown, and nothing goes out until
-- I press Start building. stop_at: the share of a weekly plan, in percent, at which it stops once and asks me.
ALTER TABLE teams ADD COLUMN plan_first INTEGER NOT NULL DEFAULT 0;
ALTER TABLE teams ADD COLUMN stop_at INTEGER;
