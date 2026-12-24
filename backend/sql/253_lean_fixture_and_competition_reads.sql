-- vega:online
-- Two reads that worked out everything for a line (docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, I and J).
SET LOCAL lock_timeout = '3s';

-- Every request of /api/fixtures, a revalidation included, asks when a forecast was last written.
-- api.match_forecast_log answered by joining each forecast to its match, competition and clubs (all by foreign keys).
CREATE VIEW api.match_forecast_log_times AS SELECT season_id, match_id AS match_key, computed_at FROM agg.match_forecast_log;
GRANT SELECT ON api.match_forecast_log_times TO vega_read;

-- api.competitions (215): a competition's seasons are gathered when it is read, not every competition's before the
-- one or two a club plays in are kept. Same columns, same rows.
CREATE OR REPLACE VIEW api.competitions AS
SELECT coalesce(cp.provider_key, 'l_v' || lpad(c.id::text, 7, '0')) AS id, c.name, c.country_code AS country, c.kind::text AS kind,
  lg.source_url AS image_url, cs.seasons
FROM core.competitions c
LEFT JOIN core.assets lg ON lg.id = c.logo_asset_id
LEFT JOIN core.provider_ids cp ON cp.entity_type = 'competition' AND cp.provider = 'pitchapi' AND cp.entity_id = c.id AND cp.is_current
CROSS JOIN LATERAL (
  SELECT array_agg(s.native_label ORDER BY s.season_id DESC, s.id DESC) FILTER (WHERE s.archive_key IS NULL AND s.cup_key IS NULL) AS seasons,
    bool_or(s.archive_key IS NOT NULL OR s.cup_key IS NOT NULL) AS has_archive_or_cup,
    bool_or(s.archive_key IS NULL AND s.cup_key IS NULL) AS has_regular
  FROM core.competition_seasons s WHERE s.competition_id = c.id
) cs
WHERE coalesce(cs.has_archive_or_cup, false) = false OR coalesce(cs.has_regular, false) = true;
