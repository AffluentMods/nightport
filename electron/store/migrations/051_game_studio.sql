-- 051: a game's studio (2026-12-28): its specialists, what they know, and every setup or upgrade with what it takes to
-- take it back. seen is what I was shown last (JSON: the setup's version and each knowledge pack's), so "Upgrade
-- available" comes back only for something newer. given_name and given_prompt are the words Nightport gave a chat
-- for its job; null when it has words of its own, which are never replaced.
CREATE TABLE game_studios (
  project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('quick', 'studio', 'studio_pro')),
  version INTEGER NOT NULL,
  seen TEXT NOT NULL
) STRICT;
CREATE TABLE game_studio_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  brief_version INTEGER NOT NULL,
  given_name TEXT,
  given_prompt TEXT,
  PRIMARY KEY (project_id, chat_id)
) STRICT;
CREATE INDEX game_studio_members_chat ON game_studio_members(chat_id);
-- The version of each part of the knowledge a project uses. The texts are kept once for each version, so a project
-- stays on its own until I bring it up to date, and can go back.
CREATE TABLE game_knowledge (
  pack_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (pack_id, version)
) STRICT;
CREATE TABLE game_studio_packs (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  pack_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (project_id, pack_id)
) STRICT;
-- before and after are the project's row in game_studios (JSON, null for none). ended_at null: Nightport closed halfway.
CREATE TABLE game_studio_runs (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('setup', 'upgrade')),
  mode TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  undone_at INTEGER,
  before TEXT,
  after TEXT,
  outcomes TEXT NOT NULL DEFAULT '[]'
) STRICT;
CREATE INDEX game_studio_runs_project ON game_studio_runs(project_id, seq);
-- Written before a change is made, and marked done after it. undo is what was there and what was put there (JSON).
CREATE TABLE game_studio_steps (
  run_id TEXT NOT NULL REFERENCES game_studio_runs(id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  change_id TEXT NOT NULL,
  label TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('doing', 'done', 'undone', 'kept')),
  undo TEXT NOT NULL,
  PRIMARY KEY (run_id, n)
) STRICT;
