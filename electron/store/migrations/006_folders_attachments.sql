-- 006: a folder per chat on disk, and files attached to messages.
-- The chat's folder name under <Switchboard folder>\chats, set when the folder is made.
ALTER TABLE chats ADD COLUMN folder TEXT;

-- Files I attach. They live in the chat folder's files\ (path is relative to the chat folder).
-- message_id is NULL until the message they go with is sent.
CREATE TABLE attachments (
  id          INTEGER PRIMARY KEY,
  chat_id     INTEGER NOT NULL REFERENCES chats (id),
  message_id  INTEGER REFERENCES messages (id),
  name        TEXT NOT NULL,
  path        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL CHECK (size >= 0),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX attachments_chat_idx ON attachments (chat_id, message_id);
