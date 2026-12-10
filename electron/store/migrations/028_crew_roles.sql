-- Optional roles and lead on crews, and remembered team role on chats.
-- Roles describe a chat's job only and never grant permissions.
ALTER TABLE crews ADD COLUMN roles TEXT;
ALTER TABLE crews ADD COLUMN lead_profile_id TEXT;

ALTER TABLE chats ADD COLUMN team_role_name TEXT;
ALTER TABLE chats ADD COLUMN team_role_prompt TEXT;
