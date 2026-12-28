-- 050: Chat snooze timestamp so threads can be snoozed out of the active inbox until a chosen time.
ALTER TABLE chats ADD COLUMN snoozed_until TEXT;
