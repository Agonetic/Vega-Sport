-- 25 Dec 2026 (docs/calculs/09-audit-2026-11/FAILURE_MODES.md, §97). Four cups PannaData brought were created as leagues,
-- their code naming none of the words competition_meta knew: the Portuguese league cup, the Hungarian cup, and the
-- Oceanian and Gulf champions leagues. Their clubs entered the Elo as those of a division (168 Hungarian clubs at one
-- level), the four stood in the ranking of the leagues, and their seasons were projected as a championship's.
-- The catalogue now reads them as the Elo's own guard does (backend/vega/panna/catalog.py), so a new base creates them
-- as cups; this corrects the rows a base already holds. Data only.
-- vega:online
SET LOCAL lock_timeout = '3s';

UPDATE core.competitions
SET kind = 'cup', updated_at = now()
WHERE kind = 'league' AND name IN ('Taca da Liga', 'Magyar Kupa', 'OFC Champions League', 'Gulf Champions League');
