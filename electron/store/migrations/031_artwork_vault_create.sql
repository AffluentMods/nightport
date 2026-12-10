-- Artwork Vault local packs/assets index and BYO Create Studio spend caps & approval-gated jobs.

CREATE TABLE artwork_packs (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  version      TEXT NOT NULL,
  license      TEXT NOT NULL,
  author       TEXT NOT NULL,
  source_path  TEXT NOT NULL,
  install_dir  TEXT NOT NULL,
  asset_count  INTEGER NOT NULL DEFAULT 0,
  sha256       TEXT NOT NULL,
  installed_at INTEGER NOT NULL
);

CREATE TABLE artwork_assets (
  id             TEXT PRIMARY KEY,
  pack_id        TEXT NOT NULL REFERENCES artwork_packs(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL,
  style          TEXT NOT NULL,
  tier           TEXT NOT NULL,
  triangles      INTEGER NOT NULL DEFAULT 0,
  vertices       INTEGER NOT NULL DEFAULT 0,
  material_count INTEGER NOT NULL DEFAULT 0,
  texture_max_px INTEGER NOT NULL DEFAULT 0,
  stud_x         REAL NOT NULL DEFAULT 0,
  stud_y         REAL NOT NULL DEFAULT 0,
  stud_z         REAL NOT NULL DEFAULT 0,
  rigged         INTEGER NOT NULL DEFAULT 0,
  format         TEXT NOT NULL,
  model_rel_path TEXT NOT NULL,
  thumb_rel_path TEXT,
  pbr_maps_json  TEXT NOT NULL DEFAULT '{}',
  tags_json      TEXT NOT NULL DEFAULT '[]',
  source         TEXT NOT NULL,
  license        TEXT NOT NULL,
  attribution    TEXT NOT NULL DEFAULT '',
  sha256         TEXT NOT NULL
);

CREATE INDEX idx_artwork_assets_pack ON artwork_assets(pack_id);
CREATE INDEX idx_artwork_assets_tier ON artwork_assets(tier);
CREATE INDEX idx_artwork_assets_cat_style ON artwork_assets(category, style);

CREATE TABLE create_spend_caps (
  scope      TEXT PRIMARY KEY,
  max_usd    REAL NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE create_jobs (
  id                TEXT PRIMARY KEY,
  game_id           TEXT,
  provider          TEXT NOT NULL,
  asset_kind        TEXT NOT NULL,
  prompt            TEXT NOT NULL,
  poly_tier         TEXT NOT NULL,
  estimated_usd     REAL NOT NULL DEFAULT 0,
  actual_usd        REAL NOT NULL DEFAULT 0,
  status            TEXT NOT NULL,
  approval_token    TEXT,
  output_path       TEXT,
  provenance_logged INTEGER NOT NULL DEFAULT 0,
  error             TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);

CREATE INDEX idx_create_jobs_created ON create_jobs(created_at DESC);
CREATE INDEX idx_create_jobs_game ON create_jobs(game_id);
