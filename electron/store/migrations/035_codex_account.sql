-- 035: a Codex chat's account: one of my Codex accounts in Settings (each its own CODEX_HOME),
-- or NULL for the codex command's own sign-in, as every Codex chat used before.
ALTER TABLE chats ADD COLUMN codex_account TEXT;
