-- 002: what a live chat needs. Ordering across messages and tool calls, provider ids for
-- rewind, tool results, per-chat model settings, usage per turn, and app settings.

-- One ordering for messages and tool calls in a chat (assigned by the chat manager).
ALTER TABLE messages ADD COLUMN ord INTEGER;
ALTER TABLE tool_events ADD COLUMN ord INTEGER;

-- The provider's id for a message (for Claude: the user message UUID that rewind needs).
ALTER TABLE messages ADD COLUMN provider_message_id TEXT;

ALTER TABLE tool_events ADD COLUMN tool_use_id TEXT;
ALTER TABLE tool_events ADD COLUMN result TEXT;                       -- redacted, truncated
ALTER TABLE tool_events ADD COLUMN ok INTEGER CHECK (ok IN (0, 1));
CREATE INDEX tool_events_use_idx ON tool_events (chat_id, tool_use_id);

ALTER TABLE chats ADD COLUMN model TEXT;
ALTER TABLE chats ADD COLUMN effort TEXT CHECK (effort IN ('low','medium','high','xhigh','max'));
ALTER TABLE chats ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'default'
  CHECK (permission_mode IN ('default','acceptEdits','plan','auto'));

-- One row per finished turn, with the turn's own share (not running totals).
CREATE TABLE usage_events (
  id            INTEGER PRIMARY KEY,
  chat_id       INTEGER NOT NULL REFERENCES chats(id),
  provider      TEXT NOT NULL,
  model         TEXT,
  input_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_usd      REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  context_used  INTEGER CHECK (context_used >= 0),
  context_max   INTEGER CHECK (context_max >= 0),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX usage_events_chat_idx ON usage_events (chat_id, id);

-- App settings as JSON values (deny rules, defaults).
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
