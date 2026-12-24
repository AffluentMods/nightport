-- The status file counts yesterday's refused steps and the notes waiting for me after every change in a
-- chat. Without an index that read every step of every chat (hundreds of MB in a long history) each time,
-- half a second of the thread that also answers my typing. The other two serve the Brain's graph (which
-- files chats changed) and the activity counts (messages of the last days).
CREATE INDEX IF NOT EXISTS tool_events_denied_idx ON tool_events (created_at) WHERE decision = 'rule_denied';
CREATE INDEX IF NOT EXISTS notes_pending_idx ON notes (id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS tool_events_tool_idx ON tool_events (tool);
CREATE INDEX IF NOT EXISTS messages_created_idx ON messages (created_at);
