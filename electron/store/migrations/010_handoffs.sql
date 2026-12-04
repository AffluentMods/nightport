-- 010: Phase 10.4. Approved handoffs: a model proposes, only I send, as my own message.

CREATE TABLE handoffs (
  id                  INTEGER PRIMARY KEY,
  chat_id             INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,  -- where it was proposed
  proposer            TEXT NOT NULL CHECK (proposer IN ('claude','codex','gemini','ollama','claude-api')),
  from_tier           INTEGER NOT NULL CHECK (from_tier BETWEEN 2 AND 4),
  target_tier         INTEGER NOT NULL CHECK (target_tier BETWEEN 3 AND 4 AND target_tier > from_tier),
  target_provider     TEXT CHECK (target_provider IN ('claude','codex','gemini','ollama','claude-api')),
  source_message_id   INTEGER,           -- the model's reply that proposed it (Tier 3), if any
  question_message_id INTEGER,           -- my last message before it, for "send my original question"
  summary             TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 200),
  draft               TEXT NOT NULL CHECK (length(draft) BETWEEN 1 AND 60000),
  redacted            INTEGER NOT NULL DEFAULT 0 CHECK (redacted IN (0, 1)),
  status              TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','rejected','expired')),
  target_chat_id      INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  final_text          TEXT,
  sent_message_id     INTEGER,
  confirmed           INTEGER NOT NULL DEFAULT 0 CHECK (confirmed IN (0, 1)),
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at          TEXT
);

CREATE INDEX handoffs_status_idx ON handoffs (status, created_at);
CREATE INDEX handoffs_chat_idx ON handoffs (chat_id);
CREATE INDEX handoffs_rate_idx ON handoffs (proposer, created_at);

-- What a model proposed never changes after it's stored: not the draft, the proposer, the target
-- or when it was made.
CREATE TRIGGER handoffs_immutable
BEFORE UPDATE OF chat_id, proposer, from_tier, target_tier, target_provider, source_message_id,
  question_message_id, summary, draft, redacted, created_at ON handoffs
BEGIN
  SELECT RAISE(ABORT, 'sb_immutable');
END;

-- A draft is decided once: to sent, rejected or expired, never back.
CREATE TRIGGER handoffs_transition
BEFORE UPDATE OF status ON handoffs
WHEN OLD.status <> 'draft' OR NEW.status NOT IN ('sent','rejected','expired')
BEGIN
  SELECT RAISE(ABORT, 'sb_bad_transition');
END;

-- What a message is, beyond its text: for a handoff I sent, {"handoff": <id>}. Written only by
-- Switchboard, never from model output.
ALTER TABLE messages ADD COLUMN meta TEXT;
