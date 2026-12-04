-- Connections, model profiles and crews (docs/contracts.md, section 1). A connection's key is never
-- here: it is safeStorage ciphertext in the keys folder (secrets.ts, conn-<id>.key).
CREATE TABLE connections (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  label       TEXT NOT NULL,
  base_url    TEXT,
  check_ok    INTEGER,
  check_detail TEXT,
  check_at    INTEGER,
  created_at  INTEGER NOT NULL
);

CREATE TABLE model_profiles (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  connection_id TEXT NOT NULL REFERENCES connections(id),
  model         TEXT NOT NULL,
  icon          TEXT NOT NULL,
  color         TEXT NOT NULL,
  effort        TEXT,
  ord           INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);

CREATE TABLE crews (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  profile_ids TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

ALTER TABLE chats ADD COLUMN profile_id TEXT;
