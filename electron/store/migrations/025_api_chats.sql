-- switchboard: rebuild (foreign keys off)
-- 025: chats on a model profile (docs/PUBLIC-PLAN.md). A chat's provider can be 'api': the API
-- engine, on the profile in profile_id. SQLite can't change a CHECK in place, so chats is rebuilt
-- with the same columns, in the same order, and its indexes made again.

CREATE TABLE chats_new (
  id               INTEGER PRIMARY KEY,
  project_id       INTEGER NOT NULL REFERENCES projects(id),
  title            TEXT NOT NULL,
  provider         TEXT NOT NULL CHECK (provider IN ('claude','codex','gemini','ollama','claude-api','api')),
  worktree_path    TEXT,
  branch           TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at      TEXT,
  model            TEXT,
  effort           TEXT CHECK (effort IN ('low','medium','high','xhigh','max')),
  permission_mode  TEXT NOT NULL DEFAULT 'default' CHECK (permission_mode IN ('default','acceptEdits','plan','auto')),
  base_branch      TEXT,
  running_at       TEXT,
  interrupted_at   TEXT,
  allow_edits      INTEGER NOT NULL DEFAULT 0 CHECK (allow_edits IN (0, 1)),
  group_id         TEXT,
  folder           TEXT,
  role             TEXT CHECK (role IN ('build','review')),
  paused_at        TEXT,
  starred          INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1)),
  opened_at        TEXT,
  opened_seq       INTEGER NOT NULL DEFAULT 0,
  claude_account   TEXT,
  helper_of        INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  session_from_ord INTEGER,
  list_folder_id   INTEGER REFERENCES project_folders(id) ON DELETE SET NULL,
  active_at        TEXT,
  list_ord         INTEGER,
  temp             INTEGER NOT NULL DEFAULT 0,
  huddle_of        INTEGER,
  profile_id       TEXT
);

INSERT INTO chats_new
  (id, project_id, title, provider, worktree_path, branch, created_at, archived_at, model, effort,
   permission_mode, base_branch, running_at, interrupted_at, allow_edits, group_id, folder, role,
   paused_at, starred, opened_at, opened_seq, claude_account, helper_of, session_from_ord,
   list_folder_id, active_at, list_ord, temp, huddle_of, profile_id)
SELECT
   id, project_id, title, provider, worktree_path, branch, created_at, archived_at, model, effort,
   permission_mode, base_branch, running_at, interrupted_at, allow_edits, group_id, folder, role,
   paused_at, starred, opened_at, opened_seq, claude_account, helper_of, session_from_ord,
   list_folder_id, active_at, list_ord, temp, huddle_of, profile_id
FROM chats;

DROP TABLE chats;
ALTER TABLE chats_new RENAME TO chats;

CREATE INDEX chats_project_idx ON chats (project_id, id);
CREATE INDEX chats_group_idx ON chats (group_id);
CREATE INDEX chats_opened_idx ON chats (opened_seq);
