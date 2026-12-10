-- 034: who set a reminder. NULL: the chat itself, or the assistant for it (as before). 'me': I set
-- it on the Reminders page, so the chat is told it comes from me.
ALTER TABLE reminders ADD COLUMN made_by TEXT;
