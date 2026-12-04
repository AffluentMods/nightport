-- 019: a color for each of my sidebar folders. The City's graph draws a folder's chats in it, and the
-- sidebar shows it. New folders get one at random from FOLDER_COLORS; I can pick another. Folders
-- from before get one from the same palette, by id.
ALTER TABLE project_folders ADD COLUMN color TEXT
  CHECK (color IS NULL OR (length(color) = 7 AND color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'));

UPDATE project_folders SET color = CASE id % 10
  WHEN 0 THEN '#ff5d8f' WHEN 1 THEN '#38d9e8' WHEN 2 THEN '#a77bff' WHEN 3 THEN '#7bdc65'
  WHEN 4 THEN '#ffb347' WHEN 5 THEN '#4d9bff' WHEN 6 THEN '#ff6bd6' WHEN 7 THEN '#2ee6a6'
  WHEN 8 THEN '#ffe066' ELSE '#ff7a59' END;
