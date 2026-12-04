-- 001: projects, chats, messages, tool events, notes, full-text search.
-- schema_migrations is created by the migration runner (electron/store/db.ts).

CREATE TABLE projects (
  id          INTEGER PRIMARY KEY,
  path        TEXT NOT NULL UNIQUE,          -- absolute path of the repo root
  name        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at TEXT                           -- set by "Remove"; files on disk are never touched
);

CREATE TABLE chats (
  id            INTEGER PRIMARY KEY,
  project_id    INTEGER NOT NULL REFERENCES projects(id),
  title         TEXT NOT NULL,
  provider      TEXT NOT NULL CHECK (provider IN ('claude','codex','gemini','ollama')),
  worktree_path TEXT,                         -- NULL: works in the repo itself
  branch        TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  archived_at   TEXT
);
CREATE INDEX chats_project_idx ON chats (project_id, id);

-- Provider-side session ids, for resume (Claude session id, Codex thread id, Gemini session id).
CREATE TABLE provider_sessions (
  chat_id    INTEGER NOT NULL REFERENCES chats(id),
  provider   TEXT NOT NULL,
  session_id TEXT NOT NULL,
  PRIMARY KEY (chat_id, provider)
);

CREATE TABLE messages (
  id            INTEGER PRIMARY KEY,
  chat_id       INTEGER NOT NULL REFERENCES chats(id),
  author        TEXT NOT NULL CHECK (author IN ('affluent','claude','codex','gemini','ollama','app')),
  model         TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('text','review','note','error')),
  text          TEXT NOT NULL,                -- redacted
  raw           TEXT,                         -- redacted provider payload, JSON
  redacted      INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)),
  input_tokens  INTEGER CHECK (input_tokens >= 0),
  output_tokens INTEGER CHECK (output_tokens >= 0),
  cost_usd      REAL CHECK (cost_usd >= 0),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX messages_chat_idx ON messages (chat_id, id);

CREATE TABLE tool_events (
  id         INTEGER PRIMARY KEY,
  chat_id    INTEGER NOT NULL REFERENCES chats(id),
  message_id INTEGER REFERENCES messages(id),
  provider   TEXT NOT NULL,
  tool       TEXT NOT NULL,
  input      TEXT NOT NULL,                   -- redacted JSON
  decision   TEXT NOT NULL CHECK (decision IN ('auto','allowed','denied','rule_denied')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tool_events_chat_idx ON tool_events (chat_id, id);

CREATE TABLE notes (
  id         INTEGER PRIMARY KEY,
  project_id INTEGER REFERENCES projects(id),  -- NULL: global
  text       TEXT NOT NULL,
  source     TEXT NOT NULL,                    -- who proposed it
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE VIRTUAL TABLE messages_fts USING fts5(text, content='messages', content_rowid='id');

CREATE TRIGGER messages_ai AFTER INSERT ON messages BEGIN
  INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
END;

CREATE TRIGGER messages_ad AFTER DELETE ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;

CREATE TRIGGER messages_au AFTER UPDATE OF text ON messages BEGIN
  INSERT INTO messages_fts(messages_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO messages_fts(rowid, text) VALUES (new.id, new.text);
END;
