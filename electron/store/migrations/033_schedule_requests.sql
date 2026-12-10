-- 033: a schedule a chat or the assistant asked for. It is saved switched off and marked as
-- waiting; it runs only after it is accepted on the Reminders page. requested_by says who asked:
-- 'chat' (the chat itself, with schedule_me) or 'assistant'.
ALTER TABLE schedules ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0;
ALTER TABLE schedules ADD COLUMN requested_by TEXT;
