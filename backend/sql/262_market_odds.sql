-- 24 Dec 2026 (docs/calculs/06-accueil-et-matchs/03-pronostics-et-projections.md, « L'essai privé des cotes passées »;
-- the user: « Cotes passées », a free collection and a private trial, the site unchanged): the bookmakers' median prices
-- of a match before its kick-off. What the prices of the matches already played say of two clubs beyond the forecast
-- itself may correct the forecast of their next match: vega/past_odds.py measures it, nothing of it is published.
-- One row per match, the last reading before the kick-off it was made for (vega/sources/odds.py): the result's three
-- prices and, on the half line most bookmakers quote, the goals' two, each the median of the bookmakers read.
-- Private: no api.* view and no grant to vega_read or to the shadow models' roles (ZERO-ODDS, backend/ci/db_guardrails.py).
-- core.match_odds (111), which the site shows, does not change. No foreign key (M2): the reads join core.matches, a row
-- whose match is gone is read by nobody. Additive: one table, its guard, its grants.
-- vega:online
SET LOCAL lock_timeout = '3s';

CREATE TABLE core.market_odds (
  match_id integer PRIMARY KEY,
  season_id smallint NOT NULL,
  kickoff_at timestamptz NOT NULL,
  home real NOT NULL CHECK (home > 1),
  draw real NOT NULL CHECK (draw > 1),
  away real NOT NULL CHECK (away > 1),
  bookmakers smallint NOT NULL CHECK (bookmakers > 0),
  goals_line real,
  goals_over real CHECK (goals_over > 1),
  goals_under real CHECK (goals_under > 1),
  goals_bookmakers smallint NOT NULL,
  fetched_at timestamptz NOT NULL,
  -- A price read once the match has started knows the score.
  CHECK (fetched_at < kickoff_at),
  CHECK (num_nonnulls(goals_line, goals_over, goals_under) = CASE WHEN goals_bookmakers > 0 THEN 3 ELSE 0 END)
);
GRANT SELECT, INSERT, UPDATE ON core.market_odds TO vega_collect;
GRANT SELECT ON core.market_odds TO vega_calc;
-- It names a match without a foreign key: 141's guard refuses a match a reviewed plan removed.
CREATE TRIGGER archive_removed_match_id BEFORE INSERT OR UPDATE OF match_id ON core.market_odds FOR EACH ROW
  WHEN (NEW.match_id IS NOT NULL) EXECUTE FUNCTION ops.reject_removed_archive_reference('match', 'match_id');
