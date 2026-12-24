-- Deleting a message makes SQLite look for the steps and files that point at it. Without these it
-- read both tables whole for every message deleted: a long freeze on edit, retry and delete once the
-- history is large.
CREATE INDEX IF NOT EXISTS idx_tool_events_message ON tool_events(message_id);
CREATE INDEX IF NOT EXISTS idx_attachments_message ON attachments(message_id);
