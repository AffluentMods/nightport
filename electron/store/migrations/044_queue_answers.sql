-- 044: a chat's answer to a message another chat left it, on its way back (2026-12-22). It waits in the
-- asking chat's queue like any message from a chat; nobody is owed an answer to an answer.
ALTER TABLE queued_messages ADD COLUMN is_answer INTEGER NOT NULL DEFAULT 0;
