-- A huddle's own chats: made fresh for each member when it starts, so my real chats aren't
-- interrupted or filled with huddle text. Never listed anywhere; removed when Nightport quits or
-- next starts. huddle_of is the chat it stands in for (whose model and account it uses).
ALTER TABLE chats ADD COLUMN temp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chats ADD COLUMN huddle_of INTEGER;
