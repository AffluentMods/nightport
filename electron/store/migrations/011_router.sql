-- 011: Phase 10.5. The router's log, and the Tier 1 commands I type.

-- One row per message I send: which rule placed it, what the classifier suggested, where it went.
CREATE TABLE routing_events (
  id             INTEGER PRIMARY KEY,
  from_chat_id   INTEGER REFERENCES chats(id) ON DELETE SET NULL,   -- the chat I typed in
  to_chat_id     INTEGER REFERENCES chats(id) ON DELETE SET NULL,   -- the chat it went to
  message_id     INTEGER,                                           -- my message, as stored there
  rule           TEXT NOT NULL CHECK (rule IN ('mention','tier','route','classifier','fallback','override')),
  suggested_tier INTEGER CHECK (suggested_tier BETWEEN 2 AND 4),
  suggested_provider TEXT,                                          -- who that tier would go to first
  final_tier     INTEGER CHECK (final_tier BETWEEN 2 AND 4),
  provider       TEXT,                                              -- the model it went to
  reason         TEXT NOT NULL DEFAULT '',
  classifier     TEXT CHECK (classifier IN ('ollama','api','fake')),
  latency_ms     INTEGER CHECK (latency_ms >= 0),
  override       INTEGER NOT NULL DEFAULT 0 CHECK (override IN (0, 1)),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX routing_events_to_idx ON routing_events (to_chat_id, message_id);
CREATE INDEX routing_events_time_idx ON routing_events (created_at);

-- Tier 1: commands I type, run by Switchboard itself. Never a message, never in a transcript.
CREATE TABLE operator_commands (
  id         INTEGER PRIMARY KEY,
  chat_id    INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  command    TEXT NOT NULL,
  args       TEXT NOT NULL DEFAULT '',
  summary    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
