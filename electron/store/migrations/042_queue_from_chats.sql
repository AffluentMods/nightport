-- 042: what other chats leave in a chat's queue (2026-12-22). from_chat is the chat that sent it (none
-- for my own messages and Nightport's); priority says how soon to read it; topic lets the sender's next
-- word on the same thing replace this one; go_ahead is my go-ahead that travels with it, kept apart so
-- an edit can't touch it; edited_at when its sender last changed it; read_at when the chat read it early
-- and it only waits to bring the go-ahead.
ALTER TABLE queued_messages ADD COLUMN from_chat INTEGER;
ALTER TABLE queued_messages ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('now', 'normal', 'later'));
ALTER TABLE queued_messages ADD COLUMN topic TEXT;
ALTER TABLE queued_messages ADD COLUMN go_ahead TEXT;
ALTER TABLE queued_messages ADD COLUMN edited_at TEXT;
ALTER TABLE queued_messages ADD COLUMN read_at TEXT;
-- Messages from chats that were already waiting said so in their first line: it becomes from_chat.
UPDATE queued_messages
SET from_chat = CAST(substr(text, instr(text, '" (chat ') + 8) AS INTEGER),
    text = substr(text, instr(text, ':' || char(10) || char(10)) + 3)
WHERE text LIKE 'From the % chat "%" (chat %), sent on its own%'
  AND instr(text, ':' || char(10) || char(10)) > 0
  AND length(text) > instr(text, ':' || char(10) || char(10)) + 2;
