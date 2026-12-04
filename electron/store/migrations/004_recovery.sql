-- 004: crash recovery. running_at is set while a turn runs; if the app stops with it set, startup
-- marks the chat interrupted so the UI can offer to resume it.
ALTER TABLE chats ADD COLUMN running_at TEXT;
ALTER TABLE chats ADD COLUMN interrupted_at TEXT;
