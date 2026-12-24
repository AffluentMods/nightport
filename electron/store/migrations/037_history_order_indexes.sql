-- Transcripts are read and appended in (ord, id) order: opening a chat on its newest items, paging
-- back, and the next ord on every insert. Without these, each of those sorted the whole chat.
CREATE INDEX IF NOT EXISTS messages_chat_ord_idx ON messages (chat_id, ord, id);
CREATE INDEX IF NOT EXISTS tool_events_chat_ord_idx ON tool_events (chat_id, ord, id);
-- What a provider spent since a time, for the spend caps.
CREATE INDEX IF NOT EXISTS usage_events_provider_created_idx ON usage_events (provider, created_at);
