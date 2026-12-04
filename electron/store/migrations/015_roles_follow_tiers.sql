-- 015: a model's role follows its tier (2026-11-20). With the tiers remade, Codex plans and reviews
-- (Tier 2) and Claude builds (Tier 3), so a Claude chat no longer takes a review role of its own,
-- and the tier map's role is the tier's: answer, plan, build. The column stays for old rows' sake.
UPDATE chats SET role = NULL WHERE role IS NOT NULL;
UPDATE tiers SET role = CASE tier WHEN 1 THEN 'answer' WHEN 2 THEN 'plan' ELSE 'build' END;
