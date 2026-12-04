-- 022: schedules. A schedule is a chat that Nightport sends my instructions into on a cadence (every
-- day, week or month at a time), so each run sees the ones before. Runs while Nightport is open; a
-- run missed while it was closed happens once when it opens.
CREATE TABLE schedules (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  prompt      TEXT NOT NULL CHECK (length(prompt) BETWEEN 1 AND 20000),
  chat_id     INTEGER NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
  cadence     TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  last_run_at TEXT,
  next_run_at TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
