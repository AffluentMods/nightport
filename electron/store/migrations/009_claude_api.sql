-- switchboard: rebuild (foreign keys off)
-- 009: Phase 10.2 and D1. Claude through the Anthropic API becomes a chat provider ('claude-api'),
-- Codex never edits, and usage rows say whether their numbers are exact and carry cache tokens.
-- SQLite can't change a CHECK constraint in place, so chats is rebuilt the documented way (the
-- runner turns foreign keys off around this file and checks them before committing).

CREATE TABLE chats_new (
  id              INTEGER PRIMARY KEY,
  project_id      INTEGER NOT NULL REFERENCES projects(id),
  title           TEXT NOT NULL,
  provider        TEXT NOT NULL CHECK (provider IN ('claude','codex','gemini','ollama','claude-api')),
  worktree_path   TEXT,
  branch          TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at     TEXT,
  model           TEXT,
  effort          TEXT CHECK (effort IN ('low','medium','high','xhigh','max')),
  permission_mode TEXT NOT NULL DEFAULT 'default' CHECK (permission_mode IN ('default','acceptEdits','plan','auto')),
  base_branch     TEXT,
  running_at      TEXT,
  interrupted_at  TEXT,
  allow_edits     INTEGER NOT NULL DEFAULT 0 CHECK (allow_edits IN (0, 1)),
  group_id        TEXT,
  folder          TEXT,
  role            TEXT CHECK (role IN ('build','review')),
  paused_at       TEXT
);

INSERT INTO chats_new (id, project_id, title, provider, worktree_path, branch, created_at, archived_at, model, effort,
                       permission_mode, base_branch, running_at, interrupted_at, allow_edits, group_id, folder, role, paused_at)
SELECT id, project_id, title, provider, worktree_path, branch, created_at, archived_at, model, effort,
       permission_mode, base_branch, running_at, interrupted_at, allow_edits, group_id, folder, role, paused_at
FROM chats;

DROP TABLE chats;
ALTER TABLE chats_new RENAME TO chats;
CREATE INDEX chats_project_idx ON chats (project_id, id);
CREATE INDEX chats_group_idx ON chats (group_id);

-- D1: Codex is a thinker, not a coder. No Codex chat keeps the Phase 7 editing switch.
UPDATE chats SET allow_edits = 0 WHERE provider = 'codex';

-- Exact usage (the Anthropic API reports every token) next to estimates (the other providers).
ALTER TABLE usage_events ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0);
ALTER TABLE usage_events ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0);
ALTER TABLE usage_events ADD COLUMN exact INTEGER NOT NULL DEFAULT 0 CHECK (exact IN (0, 1));
