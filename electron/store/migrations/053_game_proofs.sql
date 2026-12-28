-- 053: what a task of a game has to show before it counts as done, and what was shown (2026-12-28). asks, shown and
-- words are JSON lists: what was asked, the newest thing shown for each, and who said whether it holds. A row is a
-- team's task (team_id and task) or a chat's own work. rounds: how often it went back to its builder. sealed: how it
-- stood when it was finished, since the game goes on after it.
CREATE TABLE game_proofs (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
  task INTEGER,
  title TEXT NOT NULL,
  asks TEXT NOT NULL,
  shown TEXT NOT NULL DEFAULT '[]',
  words TEXT NOT NULL DEFAULT '[]',
  rounds INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  sealed TEXT,
  CHECK ((team_id IS NULL) = (task IS NULL))
) STRICT;
CREATE INDEX game_proofs_project ON game_proofs(project_id, ended_at);
CREATE UNIQUE INDEX game_proofs_task ON game_proofs(team_id, task) WHERE team_id IS NOT NULL;
