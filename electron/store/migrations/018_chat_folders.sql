-- 018: the sidebar is one list of chats (affluent, 2026-12-01). The folders I make now hold chats,
-- not projects; a chat keeps working in its own folder on disk (its project) wherever it's filed.
-- The list is ordered by each chat's last message, not by when I last opened it.

ALTER TABLE chats ADD COLUMN list_folder_id INTEGER REFERENCES project_folders(id) ON DELETE SET NULL;
ALTER TABLE chats ADD COLUMN active_at TEXT;

-- Chats start where their project was filed.
UPDATE chats SET list_folder_id = (SELECT folder_id FROM projects WHERE projects.id = chats.project_id);
UPDATE projects SET folder_id = NULL;

UPDATE chats SET active_at = (SELECT MAX(created_at) FROM messages WHERE messages.chat_id = chats.id);
