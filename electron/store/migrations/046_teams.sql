-- 046: a team on a folder (2026-12-23): one chat leads and hands out the work, the others build. The work
-- list is kept, so a restart loses nothing. paused says why nothing is handed out (null: it goes on).
-- A task's number counts up inside its team. files and after_tasks are JSON lists; work is what the
-- builder reported, note is why it went back to it. ideas_at holds when its lead last opened a huddle for
-- ideas without asking me; job and about are the standing job the lead gave a builder.
CREATE TABLE teams (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id INTEGER REFERENCES project_folders(id) ON DELETE SET NULL,
  lead_chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  ideas INTEGER NOT NULL DEFAULT 1,
  ideas_at TEXT NOT NULL DEFAULT '[]',
  paused TEXT CHECK (paused IN ('me', 'closed', 'limit', 'error')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
) STRICT;
CREATE TABLE team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  job TEXT,
  about TEXT,
  PRIMARY KEY (team_id, chat_id)
) STRICT;
CREATE INDEX team_members_chat ON team_members(chat_id);
CREATE TABLE team_tasks (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  title TEXT NOT NULL,
  brief TEXT NOT NULL,
  files TEXT NOT NULL DEFAULT '[]',
  after_tasks TEXT NOT NULL DEFAULT '[]',
  chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'doing', 'check', 'stuck', 'done', 'dropped')),
  note TEXT,
  work TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (team_id, n)
) STRICT;
CREATE INDEX team_tasks_chat ON team_tasks(chat_id);
