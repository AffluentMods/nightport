-- 008: Phase 10.1. The tier map, a chat's role, and pausing a chat.

-- Which tier each model is in. Only my Settings screen changes it; nothing a model can reach does.
-- claude-api (Tier 2 through the Anthropic API) arrives as a provider in 10.2.
CREATE TABLE tiers (
  provider  TEXT PRIMARY KEY CHECK (provider IN ('claude-api','ollama','codex','gemini','claude')),
  tier      INTEGER NOT NULL CHECK (tier BETWEEN 2 AND 4),
  role      TEXT NOT NULL CHECK (role IN ('answer','plan','review','build')),
  priority  INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),  -- lower is tried first
  enabled   INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
);

INSERT INTO tiers (provider, tier, role, priority, enabled) VALUES
  ('claude-api', 2, 'answer', 10, 1),
  ('ollama',     2, 'answer', 20, 1),
  ('codex',      3, 'plan',   10, 1),
  ('gemini',     3, 'plan',   20, 1),
  ('claude',     4, 'build',  10, 1);

-- A chat's role inside its tier: a second Claude chat can be the reviewer. NULL: the tier's role.
ALTER TABLE chats ADD COLUMN role TEXT CHECK (role IN ('build','review'));

-- Set while I've paused the chat: no model turn starts, my messages are kept.
ALTER TABLE chats ADD COLUMN paused_at TEXT;

-- Set on my messages written while the chat was paused, until they're sent to the model.
ALTER TABLE messages ADD COLUMN held_at TEXT;
