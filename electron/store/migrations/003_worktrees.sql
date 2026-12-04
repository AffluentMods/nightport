-- 003: the branch a worktree chat started from, for status and merge-back.
ALTER TABLE chats ADD COLUMN base_branch TEXT;
