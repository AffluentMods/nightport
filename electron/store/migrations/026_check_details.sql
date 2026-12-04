-- Failed connection checks used to keep a piece of the provider's own reply, which a misconfigured
-- proxy can fill with the key. Checks now keep only our own words; old failed ones are reset.
UPDATE connections SET check_detail = 'Check again' WHERE check_ok = 0 AND check_detail IS NOT NULL;
