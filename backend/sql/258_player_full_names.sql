-- vega:online
-- The fuller names other sources gave a player: the spellings read for him, and the name of his Transfermarkt page. 15,600 of the
-- 36,500 players of 2026/2027 are stored as "J. Last": the directory reads these names to tell whom a full name means
-- (docs/audits/2026-12-23/FAILURE_MODES_DIRECTORY_FULL_NAMES.md). A name of one word, or shortened itself, says nothing more than the
-- stored one. A doubted link shows nothing, as in api.player_profiles (193). Read for a few players at a time, by their ids.
SET LOCAL lock_timeout = '3s';

CREATE VIEW api.player_full_names AS
SELECT n.player_id, n.name FROM (
  SELECT e.entity_id AS player_id, e.name FROM core.entity_names e WHERE e.entity_type = 'player'
  UNION ALL
  SELECT i.entity_id, pp.name
  FROM core.provider_ids i
  JOIN core.provider_players pp ON pp.provider = i.provider AND pp.provider_key = i.provider_key
  WHERE i.entity_type = 'player' AND i.provider = 'transfermarkt' AND i.is_current
    AND NOT EXISTS (SELECT 1 FROM ops.provider_links d WHERE d.entity_type = 'player' AND d.provider = 'transfermarkt'
      AND d.quarantined_at IS NOT NULL AND d.provider_key = i.provider_key)
    AND NOT EXISTS (SELECT 1 FROM ops.provider_links d WHERE d.entity_type = 'player' AND d.provider = 'transfermarkt'
      AND d.quarantined_at IS NOT NULL AND d.entity_id = i.entity_id)
) n
WHERE n.name ~ '^[^[:space:].]{2,}[[:space:]]+[^[:space:]]';
GRANT SELECT ON api.player_full_names TO vega_read;
