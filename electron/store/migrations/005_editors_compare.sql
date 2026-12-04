-- 005: Codex and Gemini as editors in their own worktree, and comparison groups.
ALTER TABLE chats ADD COLUMN allow_edits INTEGER NOT NULL DEFAULT 0 CHECK (allow_edits IN (0, 1));
-- Chats created together by "Compare models" share a group id.
ALTER TABLE chats ADD COLUMN group_id TEXT;
CREATE INDEX chats_group_idx ON chats (group_id);
