-- 045: Ultracode (Claude) and Ultra (Codex), a switch per chat (2026-12-23). Off for every chat until I turn it on.
ALTER TABLE chats ADD COLUMN ultra INTEGER NOT NULL DEFAULT 0;
