-- 007: the Switchboard folder as a vault. Which chat proposed a note (memory\notes.md links to it),
-- and an index of the vault's Markdown notes for search and the read-only vault tools.
ALTER TABLE notes ADD COLUMN chat_id INTEGER REFERENCES chats (id);

-- One row per indexed Markdown note. path is relative to the vault, with forward slashes. Text is
-- redacted. chat_id is the chat a note belongs to or links back to (no foreign key: a note can
-- outlive its chat, and claude.ai imports can name chats this database never had).
CREATE TABLE vault_files (
  id        INTEGER PRIMARY KEY,
  path      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind      TEXT NOT NULL,
  title     TEXT NOT NULL,
  chat_id   INTEGER,
  url       TEXT,
  mtime_ms  INTEGER NOT NULL,
  size      INTEGER NOT NULL CHECK (size >= 0),
  text      TEXT NOT NULL
);
CREATE INDEX vault_files_chat_idx ON vault_files (chat_id);

CREATE VIRTUAL TABLE vault_fts USING fts5(title, text, content='vault_files', content_rowid='id');

CREATE TRIGGER vault_files_ai AFTER INSERT ON vault_files BEGIN
  INSERT INTO vault_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;

CREATE TRIGGER vault_files_ad AFTER DELETE ON vault_files BEGIN
  INSERT INTO vault_fts(vault_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
END;

CREATE TRIGGER vault_files_au AFTER UPDATE OF title, text ON vault_files BEGIN
  INSERT INTO vault_fts(vault_fts, rowid, title, text) VALUES ('delete', old.id, old.title, old.text);
  INSERT INTO vault_fts(rowid, title, text) VALUES (new.id, new.title, new.text);
END;
