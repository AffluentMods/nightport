-- 020: my own order for the chats in a sidebar folder (I drag them). New ones have none and show
-- first; the chats already in folders keep the order they had (latest activity first).
ALTER TABLE chats ADD COLUMN list_ord INTEGER;

UPDATE chats SET list_ord = (
  SELECT COUNT(*) FROM chats o
   WHERE o.list_folder_id = chats.list_folder_id
     AND (COALESCE(o.active_at, o.created_at) > COALESCE(chats.active_at, chats.created_at)
          OR (COALESCE(o.active_at, o.created_at) = COALESCE(chats.active_at, chats.created_at) AND o.id > chats.id))
) + 1
WHERE list_folder_id IS NOT NULL;
