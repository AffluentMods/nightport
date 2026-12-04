-- switchboard: rebuild (foreign keys off)
-- 014: the tiers remade (2026-11-19). The API tier is gone, so every tier moves down one:
--   Tier 1 Local: Ollama on this PC answers quick, simple things (was Tier 2).
--   Tier 2 Plan:  Codex thinks, plans and reviews (was Tier 3).
--   Tier 3 Build: Claude builds; the only tier that changes files (was Tier 4).
-- Gemini leaves the tier map (it makes images now), and Claude through the API stays in Tier 1 but
-- off, since there's no key. Typed commands were "Tier 1"; they are just commands now. Stored
-- handoffs and routing events move down one too, so the history reads in the new numbers.
-- SQLite can't change a CHECK in place, so the three tables are rebuilt.

CREATE TABLE tiers_new (
  provider  TEXT PRIMARY KEY CHECK (provider IN ('claude-api','ollama','codex','claude')),
  tier      INTEGER NOT NULL CHECK (tier BETWEEN 1 AND 3),
  role      TEXT NOT NULL CHECK (role IN ('answer','plan','review','build')),
  priority  INTEGER NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),  -- lower is tried first
  enabled   INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))
);

INSERT INTO tiers_new (provider, tier, role, priority, enabled)
SELECT provider, tier - 1, role, priority, CASE WHEN provider = 'claude-api' THEN 0 ELSE enabled END
FROM tiers WHERE provider <> 'gemini';

DROP TABLE tiers;
ALTER TABLE tiers_new RENAME TO tiers;

CREATE TABLE handoffs_new (
  id                  INTEGER PRIMARY KEY,
  chat_id             INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,  -- where it was proposed
  proposer            TEXT NOT NULL CHECK (proposer IN ('claude','codex','gemini','ollama','claude-api')),
  from_tier           INTEGER NOT NULL CHECK (from_tier BETWEEN 1 AND 3),
  target_tier         INTEGER NOT NULL CHECK (target_tier BETWEEN 2 AND 3 AND target_tier > from_tier),
  target_provider     TEXT CHECK (target_provider IN ('claude','codex','gemini','ollama','claude-api')),
  source_message_id   INTEGER,           -- the model's reply that proposed it (Tier 2), if any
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

INSERT INTO handoffs_new (id, chat_id, proposer, from_tier, target_tier, target_provider, source_message_id,
                          question_message_id, summary, draft, redacted, status, target_chat_id, final_text,
                          sent_message_id, confirmed, created_at, decided_at)
SELECT id, chat_id, proposer, from_tier - 1, target_tier - 1, target_provider, source_message_id,
       question_message_id, summary, draft, redacted, status, target_chat_id, final_text,
       sent_message_id, confirmed, created_at, decided_at
FROM handoffs;

DROP TABLE handoffs;
ALTER TABLE handoffs_new RENAME TO handoffs;
CREATE INDEX handoffs_status_idx ON handoffs (status, created_at);
CREATE INDEX handoffs_chat_idx ON handoffs (chat_id);
CREATE INDEX handoffs_rate_idx ON handoffs (proposer, created_at);

CREATE TRIGGER handoffs_immutable
BEFORE UPDATE OF chat_id, proposer, from_tier, target_tier, target_provider, source_message_id,
  question_message_id, summary, draft, redacted, created_at ON handoffs
BEGIN
  SELECT RAISE(ABORT, 'sb_immutable');
END;

CREATE TRIGGER handoffs_transition
BEFORE UPDATE OF status ON handoffs
WHEN OLD.status <> 'draft' OR NEW.status NOT IN ('sent','rejected','expired')
BEGIN
  SELECT RAISE(ABORT, 'sb_bad_transition');
END;

-- A message can now go to a model outside the tiers (Gemini), so its final tier can be empty.
CREATE TABLE routing_events_new (
  id             INTEGER PRIMARY KEY,
  from_chat_id   INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  to_chat_id     INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  message_id     INTEGER,
  rule           TEXT NOT NULL CHECK (rule IN ('mention','tier','route','classifier','fallback','override')),
  suggested_tier INTEGER CHECK (suggested_tier BETWEEN 1 AND 3),
  suggested_provider TEXT,
  final_tier     INTEGER CHECK (final_tier BETWEEN 1 AND 3),
  provider       TEXT,
  reason         TEXT NOT NULL DEFAULT '',
  classifier     TEXT CHECK (classifier IN ('ollama','api','fake')),
  latency_ms     INTEGER CHECK (latency_ms >= 0),
  override       INTEGER NOT NULL DEFAULT 0 CHECK (override IN (0, 1)),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO routing_events_new (id, from_chat_id, to_chat_id, message_id, rule, suggested_tier, suggested_provider,
                                final_tier, provider, reason, classifier, latency_ms, override, created_at)
SELECT id, from_chat_id, to_chat_id, message_id, rule, suggested_tier - 1, suggested_provider,
       CASE WHEN provider = 'gemini' THEN NULL ELSE final_tier - 1 END, provider, reason, classifier, latency_ms,
       override, created_at
FROM routing_events;

DROP TABLE routing_events;
ALTER TABLE routing_events_new RENAME TO routing_events;
CREATE INDEX routing_events_to_idx ON routing_events (to_chat_id, message_id);
CREATE INDEX routing_events_time_idx ON routing_events (created_at);
