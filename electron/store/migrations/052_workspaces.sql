-- Studios created before workspace selection were game projects.
ALTER TABLE game_studios ADD COLUMN workspaces TEXT NOT NULL DEFAULT '["game"]';
