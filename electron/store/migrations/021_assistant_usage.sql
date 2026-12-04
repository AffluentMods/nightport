-- 021: what J.A.R.V.I.S.'s assistant spends on my Claude API key. It answers outside any chat, so
-- it has its own table; its spend counts toward the same monthly cap as the rest of the key's use.
CREATE TABLE assistant_usage (
  id            INTEGER PRIMARY KEY,
  model         TEXT NOT NULL,
  input_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_usd      REAL NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
