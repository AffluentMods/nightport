-- 013: Claude accounts. A Claude chat runs on one of my Claude sign-ins (Settings, Claude accounts):
-- NULL is the default one, the `claude` command's own; any other is a sign-in Nightport keeps in a
-- folder of its own. Fixed once the chat starts, since its session lives with that sign-in.
ALTER TABLE chats ADD COLUMN claude_account TEXT;

-- A helper: a worktree chat started by /helper from another chat, which shows its branch to merge.
ALTER TABLE chats ADD COLUMN helper_of INTEGER REFERENCES chats(id) ON DELETE SET NULL;
