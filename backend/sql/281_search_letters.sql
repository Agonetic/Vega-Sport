-- vega:online
-- The names a search compares, indexed by 280: « bodo » finds Bodø, « lukasz » Łukasz, « preussen » Preußen.
-- The two views are those of 193 and 057 with a column more. They keep search_name and search_initials, which the read API of the
-- previous Deploy compares until this one's takes its place, and by which the directory orders its players.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE VIEW api.player_keys AS
SELECT p.id AS player_id, coalesce(pk.provider_key, 'p_v' || lpad(p.id::text, 7, '0')) AS public_id,
  p.name, ph.source_url AS image_url, p.search_name, core.fold_letters(p.search_name) AS search_key
FROM core.players p
LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
LEFT JOIN core.provider_ids pk ON pk.entity_type = 'player' AND pk.entity_id = p.id
  AND pk.provider = 'pitchapi' AND pk.is_current
WHERE p.merged_into IS NULL;

CREATE OR REPLACE VIEW api.team_keys AS
SELECT t.id AS team_id, coalesce(tk.provider_key, 't_v' || lpad(t.id::text, 7, '0')) AS public_id,
  t.name, cr.source_url AS image_url, t.country_code AS country, t.search_name, t.search_initials,
  core.fold_letters(t.search_name) AS search_key, core.fold_letters(t.search_initials) AS initials_key
FROM core.teams t
LEFT JOIN core.assets cr ON cr.id = t.crest_asset_id
LEFT JOIN core.provider_ids tk ON tk.entity_type = 'team' AND tk.entity_id = t.id
  AND tk.provider = 'pitchapi' AND tk.is_current;
