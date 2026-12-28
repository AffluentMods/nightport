-- 048: what the checks of a game found (2026-12-25). One row for each run; checks is the JSON list of its results.
-- standing is how the game's folder stood when it began (its commit, the files changed since), so a result can say
-- whether it is still true. copy: it ran on a chat's own copy of the project.
CREATE TABLE game_runs (
  id TEXT PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  asked TEXT NOT NULL CHECK (asked IN ('me', 'chat', 'auto')),
  copy INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  standing TEXT,
  checks TEXT NOT NULL
) STRICT;
CREATE INDEX game_runs_project ON game_runs(project_id, started_at);
