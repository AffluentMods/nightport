-- 012: Phase 11.1. Folders of my own for projects, starred chats, and when I last opened a chat
-- (for Recents). A folder holds projects only (D5); deleting one moves its projects out.

CREATE TABLE project_folders (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  ord        INTEGER NOT NULL DEFAULT 0,
  collapsed  INTEGER NOT NULL DEFAULT 0 CHECK (collapsed IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE projects ADD COLUMN folder_id INTEGER REFERENCES project_folders(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN ord INTEGER NOT NULL DEFAULT 0;

ALTER TABLE chats ADD COLUMN starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1));
ALTER TABLE chats ADD COLUMN opened_at TEXT;
-- Rises with every open, so Recents keeps its order even for two opens in one millisecond.
ALTER TABLE chats ADD COLUMN opened_seq INTEGER NOT NULL DEFAULT 0;
CREATE INDEX chats_opened_idx ON chats (opened_seq);
