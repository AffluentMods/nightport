-- 030: team routing and plan budgets.
--   provider_tiers      what plan each provider is on, and the pacing state between usage checks
--   game_budgets        how much of the plans one project may use, and what happens at the limit
--   token_ledger        every turn's tokens, per project, chat, provider and model
--   orchestrator_roles  specialist roles (built in and the user's own)
--   capability_matrix   the user's ranked model order per kind of task
--   sub_orchestrators   what team routing handed each project, and who it routed to
-- Project ids are stored as text ids (matching registered Nightport projects), so they carry no foreign key.
CREATE TABLE provider_tiers (
  provider                TEXT PRIMARY KEY,
  tier_id                 TEXT NOT NULL
                          CHECK (tier_id IN ('tier_20', 'tier_100', 'tier_200', 'api_usd', 'ollama_local', 'custom')),
  monthly_usd_cap         REAL CHECK (monthly_usd_cap IS NULL OR monthly_usd_cap >= 0),
  probe_delta_tokens      INTEGER NOT NULL CHECK (probe_delta_tokens >= 0),
  estimated_window_tokens INTEGER NOT NULL CHECK (estimated_window_tokens >= 0),
  last_probed_percent     REAL CHECK (last_probed_percent IS NULL OR last_probed_percent BETWEEN 0 AND 100),
  last_probed_at          TEXT,
  tokens_since_probe      INTEGER NOT NULL DEFAULT 0 CHECK (tokens_since_probe >= 0)
);

CREATE TABLE game_budgets (
  game_id            TEXT PRIMARY KEY CHECK (length(game_id) BETWEEN 1 AND 120),
  window_kind        TEXT NOT NULL DEFAULT 'weekly' CHECK (window_kind IN ('five_hour', 'weekly', 'monthly')),
  global_max_percent REAL CHECK (global_max_percent IS NULL OR global_max_percent BETWEEN 0 AND 100),
  per_provider_json  TEXT NOT NULL DEFAULT '{}',
  on_limit_reached   TEXT NOT NULL DEFAULT 'pause'
                     CHECK (on_limit_reached IN ('pause', 'downgrade_effort', 'reroute_fallback')),
  paused             INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE token_ledger (
  id                 INTEGER PRIMARY KEY,
  game_id            TEXT,
  chat_id            INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  provider           TEXT NOT NULL,
  model              TEXT,
  input_tokens       INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens      INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens INTEGER NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),
  weighted_tokens    INTEGER NOT NULL DEFAULT 0 CHECK (weighted_tokens >= 0),
  cost_usd           REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX token_ledger_game ON token_ledger(game_id, provider, created_at);
CREATE INDEX token_ledger_provider ON token_ledger(provider, created_at);

CREATE TABLE orchestrator_roles (
  id                  TEXT PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 80),
  name                TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  task_domain         TEXT NOT NULL
                      CHECK (task_domain IN ('coding', 'architecture', 'ui_vision', 'art_3d', 'audio', 'playtest',
                                             'security_review', 'boilerplate')),
  instruction         TEXT NOT NULL DEFAULT '' CHECK (length(instruction) <= 1200),
  default_provider    TEXT,
  default_model       TEXT,
  effort              TEXT CHECK (effort IS NULL OR effort IN ('low', 'medium', 'high', 'xhigh', 'max')),
  allowed_mcps_json   TEXT NOT NULL DEFAULT '[]',
  fallback_chain_json TEXT NOT NULL DEFAULT '[]',
  is_builtin          INTEGER NOT NULL DEFAULT 0 CHECK (is_builtin IN (0, 1)),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE capability_matrix (
  task_domain        TEXT PRIMARY KEY
                     CHECK (task_domain IN ('coding', 'architecture', 'ui_vision', 'art_3d', 'audio', 'playtest',
                                            'security_review', 'boilerplate')),
  ranking_json       TEXT NOT NULL DEFAULT '[]',
  cross_model_review INTEGER NOT NULL DEFAULT 1 CHECK (cross_model_review IN (0, 1)),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sub_orchestrators (
  game_id            TEXT PRIMARY KEY CHECK (length(game_id) BETWEEN 1 AND 120),
  goal               TEXT NOT NULL DEFAULT '' CHECK (length(goal) <= 8000),
  status             TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'active', 'paused', 'blocked')),
  assignments_json   TEXT NOT NULL DEFAULT '[]',
  last_decision_json TEXT,
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);
