-- Whether a published forecast counts a probable eleven (test of the whole site, 25 Dec 2026). Since forecast-v4 the two
-- strengths of a match within the form's horizon move by 65 % of what each club's probable eleven is worth against its
-- usual one (vega/forecast.py, prematch_lineup_shift), and nothing said so: the match page told its reader that the
-- forecast ignored the probable eleven and the absents, who then took the absents off a second time.
--
-- Written with the forecast's other terms (231); false until the next pass, when the page keeps the sentence it had.
-- Not online: an exclusive lock on a table of a few thousand rows.
SET LOCAL lock_timeout = '3s';

ALTER TABLE agg.match_forecast_terms ADD COLUMN eleven boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW api.match_forecast_terms AS
SELECT t.match_id AS match_key, t.season_id, t.rho::numeric::float8 AS rho, t.eleven
FROM agg.match_forecast_terms t
JOIN agg.match_forecasts f ON f.match_id = t.match_id AND f.model_id = t.model_id;
