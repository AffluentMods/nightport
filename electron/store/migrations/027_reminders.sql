-- 027: reminders. A chat's remind_me: Nightport sends the text into that chat as a message when it is
-- due (checked every 30 seconds while Nightport runs; one due while it was closed goes when it opens).
CREATE TABLE reminders (
  id         INTEGER PRIMARY KEY,
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  text       TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  due_at     TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX reminders_due ON reminders(due_at);
