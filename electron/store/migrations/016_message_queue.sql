-- 016: messages I queue while a model is working (2026-11-23). Each waits here, editable, until the
-- turn before it ends; then it's sent as its own turn and becomes an ordinary message. Kept in the
-- database so a queue survives a restart. Not part of the transcript until it's sent.
CREATE TABLE queued_messages (
  id             INTEGER PRIMARY KEY,
  chat_id        INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  text           TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 100000),
  attachment_ids TEXT NOT NULL DEFAULT '[]',   -- JSON array of attachment ids added before queueing
  ord            INTEGER NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX queued_messages_chat_idx ON queued_messages (chat_id, ord);
