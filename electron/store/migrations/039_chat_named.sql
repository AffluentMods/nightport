-- 039: a chat I (or a model, asked to) gave a name keeps it on its row, even when it's the same as
-- its project's or folder's name. Chats named by Nightport itself stay 0.
ALTER TABLE chats ADD COLUMN named INTEGER NOT NULL DEFAULT 0;
