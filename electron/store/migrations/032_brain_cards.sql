-- 032: the Brain's card index. A derived, disposable index over plain Markdown files: the files on
-- disk (the vault's playbooks and every project's notes) stay the only source of truth, and these
-- tables can be dropped and rebuilt from them at any time (electron/cards/index.ts).

-- One row per Markdown card. scope is a project's slug, or 'playbooks' for the shared vault notes.
-- path is relative to the card's root (the project folder or the vault), with forward slashes.
-- text is the body without its properties, redacted like every stored text.
CREATE TABLE brain_cards (
  rowid             INTEGER PRIMARY KEY,
  id                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  scope             TEXT NOT NULL COLLATE NOCASE,
  project_id        INTEGER,
  path              TEXT NOT NULL COLLATE NOCASE,
  title             TEXT NOT NULL,
  type              TEXT NOT NULL,
  domain            TEXT NOT NULL,
  status            TEXT NOT NULL,
  last_verified     TEXT,
  review_cycle_days INTEGER,
  cover             TEXT,
  summary           TEXT NOT NULL,
  content_hash      TEXT NOT NULL,
  mtime_ms          INTEGER NOT NULL,
  size              INTEGER NOT NULL CHECK (size >= 0),
  text              TEXT NOT NULL,
  UNIQUE (scope, path)
);
CREATE INDEX brain_cards_scope_idx ON brain_cards (scope, type);
CREATE INDEX brain_cards_verified_idx ON brain_cards (last_verified);

-- A card's links. target is what the card wrote ([[some-id]] or a path); target_id is the card it
-- resolves to, when there is one. edge_type: wikilink, or bridge when it crosses scopes.
CREATE TABLE brain_card_edges (
  source_id TEXT NOT NULL COLLATE NOCASE,
  target    TEXT NOT NULL COLLATE NOCASE,
  target_id TEXT COLLATE NOCASE,
  edge_type TEXT NOT NULL,
  PRIMARY KEY (source_id, target)
);
CREATE INDEX brain_card_edges_target_idx ON brain_card_edges (target_id);

CREATE VIRTUAL TABLE brain_cards_fts USING fts5(title, summary, text, content='brain_cards', content_rowid='rowid');

CREATE TRIGGER brain_cards_ai AFTER INSERT ON brain_cards BEGIN
  INSERT INTO brain_cards_fts(rowid, title, summary, text) VALUES (new.rowid, new.title, new.summary, new.text);
END;
CREATE TRIGGER brain_cards_ad AFTER DELETE ON brain_cards BEGIN
  INSERT INTO brain_cards_fts(brain_cards_fts, rowid, title, summary, text)
    VALUES ('delete', old.rowid, old.title, old.summary, old.text);
END;
CREATE TRIGGER brain_cards_au AFTER UPDATE ON brain_cards BEGIN
  INSERT INTO brain_cards_fts(brain_cards_fts, rowid, title, summary, text)
    VALUES ('delete', old.rowid, old.title, old.summary, old.text);
  INSERT INTO brain_cards_fts(rowid, title, summary, text) VALUES (new.rowid, new.title, new.summary, new.text);
END;
