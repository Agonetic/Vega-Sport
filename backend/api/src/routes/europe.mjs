/**
 * The European club pool of the club and player profiles ("Europe · Top 7 + UEFA",
 * "niveau comparable"), from the published rows. It replaces main's local demo
 * (public/demo/europe-clubs.json, scripts/demo-europe-clubs.mjs), in the same shape:
 *
 * - GET /api/clubs/europe?season= — the seven Top 7 leagues, the three UEFA cups, every
 *   club of those leagues (its league, country, five-year UEFA coefficient of the latest
 *   edition, and its level), `levels`: the level of every club ranked in the season, and `women`: which of
 *   those are women's clubs, whose Elo compares among themselves alone;
 * - GET /api/clubs/europe/matches?season=&league= — the finished, collected matches of
 *   one of those competitions that involve a pool club, with the team statistics the
 *   profiles rank (one read per competition: a whole season is about 6 MB).
 *
 * A club's level is its Elo of the power ranking (agg.team_power, scope clubs) after its
 * last match of the season, fitted on every result, league and European cups alike.
 * The demo's league offsets and association floors are gone.
 */
import { createHash } from "node:crypto";
import { REPRESENTATION } from "../data-versions.mjs";
import { reject, validateParams } from "../http.mjs";
import {
  bindValue,
  checkReadGeneration,
  editionsVersion,
  generationParam,
  pinnedGeneration,
  publicationSql,
  readResponse,
  readValidator,
  scopeVersion,
  versionGate,
  versionParam,
} from "../publication.mjs";
import { TEAM_STAT_KEYS, teamStats } from "../team-stats.mjs";
import { outcomeColumn, scoringColumn, sideScoring } from "../match-record.mjs";
import { HOME_KEPT_HEADER, keptAnswer } from "./home.mjs";
import { EUROPE_FOCUS } from "../../../../dashboard/shared/competition-scope.js";
import { summarizeEuropeMatches } from "../../../../dashboard/shared/europe-pool.js";
import { chancesOfGoals, outcomeChances } from "../../../../dashboard/shared/match-outcome.js";

export const POOL_LEAGUES = EUROPE_FOCUS.filter((c) => c.country !== "UEFA");
export const POOL_CUPS = EUROPE_FOCUS.filter((c) => c.country === "UEFA");
const SCOPE_IDS = EUROPE_FOCUS.map((c) => c.id).sort();
const LEAGUE_IDS = POOL_LEAGUES.map((c) => c.id);
// The form of a competition's pool matches (scopeVersion): to change with it.
// 3: team physical tracking stats (distance_m, running_m, sprinting_m, walking_m, sprints).
// 4: each match's expected result (match-record.mjs, outcomeColumn).
const MATCHES_SHAPE = "europe-matches-4";
const SUMMARY_SHAPE = "europe-summary-4";
const SUMMARY_STALE = { revalidate: 3600, error: 86400 };

// The team statistics the club profiles rank (scripts/demo-europe-clubs.mjs, KEEP).
const KEPT = new Set([
  "expected_goals", "expected_goals_non_penalty", "expected_goals_open_play", "expected_goals_set_play",
  "expected_goals_on_target", "total_shots", "ShotsOnTarget", "shots_inside_box", "shots_outside_box", "big_chance",
  "big_chance_missed_title", "BallPossesion", "passes", "accurate_passes", "opposition_half_passes", "own_half_passes",
  "long_balls_accurate", "accurate_crosses", "touches_opp_box", "dribbles_succeeded", "duel_won", "ground_duels_won",
  "aerials_won", "matchstats.headers.tackles", "interceptions", "clearances", "shot_blocks", "fouls", "yellow_cards",
  "red_cards", "corners", "Offsides", "keeper_saves",
  "physical_metrics_distance_covered", "physical_metrics_running", "physical_metrics_sprinting",
  "physical_metrics_walking", "physical_metrics_number_of_sprints",
]);
export const POOL_STAT_KEYS = TEAM_STAT_KEYS.filter(([key]) => KEPT.has(key));

const MATCH_IDS = "ANY(ARRAY(SELECT match_id FROM f))";

/** The rows [match, ...] of a list by match, without the match. */
function byMatch(rows) {
  const lists = new Map();
  for (const [match, ...row] of rows || []) {
    const list = lists.get(match);
    if (list) list.push(row);
    else lists.set(match, [row]);
  }
  return (match) => lists.get(match) || [];
}

/**
 * Each side's own goals and penalty attempts in one match, by the rule of api.match_scoring (132_match_scoring.sql, which
 * says why): that view looks a match up in five tables, and the summary asks for a whole season's. `goals`: a team's
 * goals, those own, those without the flag; `shots`: a team's shots, those own, its goals, those own, its penalties and
 * the shots without a situation, both among the others. A team the source does not name is no side of the match.
 */
function scoringOf({ home, away, homeScore, awayScore, eventsOk, shotsOk }, goals, shots, sides) {
  const other = (rows) => rows.some(([team]) => team !== home && team !== away);
  const of = (rows, team) => (team === null ? undefined : rows.find((row) => row[0] === team)) || [];
  const [, homeGoals = 0, homeOwn = 0] = of(goals, home),
    [, awayGoals = 0, awayOwn = 0] = of(goals, away);
  if (!eventsOk || other(goals) || goals.some(([, , , unflagged]) => unflagged) || homeGoals !== homeScore || awayGoals !== awayScore)
    return [null, null, null, null];
  // An own goal is a shot of its scorer's team, and an event of the side it is credited to.
  const [, homeShots = 0, homeOwnShots = 0, homeScored = 0, homeOwnScored = 0, homePenalties = 0, homeUnknown = 0] = of(shots, home),
    [, awayShots = 0, awayOwnShots = 0, awayScored = 0, awayOwnScored = 0, awayPenalties = 0, awayUnknown = 0] = of(shots, away);
  const reconciled =
    shotsOk && !other(shots) && homeShots - homeOwnShots === of(sides, home)[1] && awayShots - awayOwnShots === of(sides, away)[1] &&
    homeScored - homeOwnScored + awayOwnScored === homeScore && awayScored - awayOwnScored + homeOwnScored === awayScore &&
    awayOwnShots === homeOwn && homeOwnShots === awayOwn;
  return [homeOwn, reconciled && !homeUnknown ? homePenalties : null, awayOwn, reconciled && !awayUnknown ? awayPenalties : null];
}

// What each number of goals is worth when a side has these chances, each with its probability.
const goalsOfChances = (chances) =>
  chances.reduce((goals, p) => [...goals, 0].map((_, n) => (goals[n] ?? 0) * (1 - p) + (goals[n - 1] ?? 0) * p), [1]);

/**
 * A match's expected result, [home win, draw, away win], by the rule of agg.match_xpts_v3 (259_halves_not_minutes.sql,
 * which says why): that function reads the shots of one match at a time, and the summary asks for a whole season's.
 * `shots`: a team's rows as in scoringOf, its chances last: its shots with an xG, own goals left out, those of one minute
 * made one. A side with xG but no such shot leaves the two totals of xG to say it. Null without them.
 */
function outcomeOf(home, away, xgHome, xgAway, shots) {
  if (xgHome == null || xgAway == null) return null;
  const of = (team) => shots.find((row) => row[0] === team)?.at(-1) ?? [];
  const [own, other] = [of(home), of(away)];
  const byShot = own.length + other.length > 0 && (own.length > 0 || xgHome === 0) && (other.length > 0 || xgAway === 0);
  const law = byShot ? chancesOfGoals(goalsOfChances(own), goalsOfChances(other)) : outcomeChances(xgHome, xgAway);
  return law && [law.win, law.draw, law.loss].map((p) => Math.round(p * 1e4) / 1e4);
}

const strip = (row) => (row ? Object.fromEntries(Object.entries(row).filter(([k]) => k.startsWith("for_")).map(([k, v]) => [k.slice(4), v])) : null);
const num = (v) => (v == null ? null : Number(v));

function season(params) {
  const value = params.get("season");
  if (!/^\d{4}\/\d{4}$/.test(value || "")) reject(400, "Saison invalide.");
  generationParam(params);
  return value;
}

// A season's id and the editions of some of its leagues: what core.matches is indexed on.
// Filtered on the season's label and the public league id, which the view computes, the
// fixtures of the whole season were built before the leagues were kept (0.37 s for the
// pool on 11 November 2026, 30 ms through the editions).
const SEASON_ID = (seasonParam) => `(SELECT k.season_id FROM api.season_keys k WHERE k.season=${seasonParam})`;
const inEditions = (alias, seasonParam, leagues, seasonId = SEASON_ID(seasonParam)) =>
  `${alias}.season_id=${seasonId} AND ${alias}.competition_season_id=ANY(ARRAY(SELECT e.competition_season_id FROM api.edition_keys e WHERE e.season=${seasonParam} AND e.league_id=ANY(${leagues}::text[])))`;

// The pool: every club with a fixture of a Top 7 league in the season, in the league it
// plays most (a club promoted mid-history keeps one league).
const POOL_SQL = (scopeParam, leagues, seasonId) => `pool AS MATERIALIZED (
  SELECT DISTINCT ON (team_id) team_id,league_id FROM (
    SELECT s.team_id,e.league_id FROM api.home_match_dates x JOIN api.edition_keys e ON e.competition_season_id=x.competition_season_id
    CROSS JOIN LATERAL (VALUES (x.home_internal_id),(x.away_internal_id)) s(team_id) WHERE ${inEditions("x", scopeParam, leagues, seasonId)}) s
  WHERE team_id IS NOT NULL GROUP BY team_id,league_id ORDER BY team_id,count(*) DESC,league_id)`;

/** The key of a season's summary among the answers kept ready (home-snapshots.mjs). */
export const summaryKey = (label) => createHash("sha256").update(JSON.stringify(["europe-summary", label])).digest("hex");

/** The summary's version: its editions, the clubs' levels and the UEFA ranking. In the same statement, `kept`: the version of
 * the summary kept ready and when it was read, null without one. */
export async function summaryVersion(read, label, now) {
  const { version, row } = await editionsVersion(
    read,
    [SUMMARY_SHAPE, label],
    `SELECT e.competition_season_id AS id FROM api.edition_keys e WHERE e.season=$1 AND e.league_id=ANY($2::text[])`,
    [label, SCOPE_IDS, summaryKey(label), REPRESENTATION],
    now,
    {
      extra: `SELECT json_build_array(
        (SELECT max(w.computed_at) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID("$1")} AND w.scope='clubs'),
        (SELECT json_build_array(re.edition_id,re.edition,re.retrieved_at,coalesce(rv.version,0))
         FROM api.ranking_editions re
         LEFT JOIN api.versions rv ON rv.resource_kind='ranking' AND rv.resource_id=re.edition_id
         WHERE re.kind='uefa-clubs' AND re.provider='UEFA'
         ORDER BY re.edition DESC LIMIT 1)
      )`,
      returnMeta: "(SELECT json_build_object('version',h.version,'read',h.read_at) FROM api.home_snapshots h WHERE h.scope_key=$3 AND h.form=$4) AS kept",
    },
  );
  return { version, kept: row?.kept ?? null };
}

/** The summary read live: its publication's columns and its data, before the envelope. */
export async function composeSummary(read, params, label) {
  const values = [];
  const publication = publicationSql({ season: label, leagueIds: SCOPE_IDS }, values);
  const seasonParam = bindValue(values, label);
  const leagues = bindValue(values, LEAGUE_IDS);
  const allLeagues = bindValue(values, SCOPE_IDS);
  // core.seasons enforces id = start year: bound, the partitions of the other seasons are left out of the plan. The levels, which
  // have none, look the season up: a label that is no season's gives none.
  const seasonId = `${bindValue(values, Number(label.slice(0, 4)))}::smallint`;
  const [snapshot] = await read(
    `WITH publication AS MATERIALIZED (${publication}), ${POOL_SQL(seasonParam, leagues, seasonId)},
     uefa AS (SELECT r.internal_team_id team_id,r.points FROM api.ranking_entries r
       WHERE r.internal_team_id IS NOT NULL AND r.edition_id=(SELECT edition_id FROM api.ranking_editions
         WHERE kind='uefa-clubs' AND provider='UEFA' ORDER BY edition DESC LIMIT 1)),
     -- What the summary keeps of a match: no name, logo, referee or stadium, looked up for 1,600 matches otherwise.
     f AS MATERIALIZED (
       SELECT x.*,d.team_stats_ok,d.events_ok,d.shots_ok FROM api.home_match_dates x JOIN api.match_detail_state d ON d.season_id=x.season_id AND d.match_id=x.match_id
       WHERE ${inEditions("x", seasonParam, allLeagues, seasonId)} AND x.status='finished' AND d.detail_collected
         AND (x.home_internal_id IN (SELECT team_id FROM pool) OR x.away_internal_id IN (SELECT team_id FROM pool))
     )
     SELECT publication.*,
       (SELECT coalesce(json_agg(json_build_object('id',k.public_id,'name',k.name,'imageUrl',k.image_url,'country',k.country,
          'leagueId',p.league_id,'uefaCoefficient',u.points,'level',w.elo,'levelRank',w.rank) ORDER BY p.league_id,k.name,k.public_id),'[]'::json)
        FROM pool p JOIN api.team_keys k ON k.team_id=p.team_id
        LEFT JOIN uefa u ON u.team_id=p.team_id
        LEFT JOIN api.power_clubs w ON w.team_key=p.team_id AND w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') clubs,
       (SELECT coalesce(json_object_agg(w.team_id,w.elo ORDER BY w.team_key),'{}'::json) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') levels,
       (SELECT coalesce(json_agg(w.team_id ORDER BY w.team_id),'[]'::json) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.women) women,
       (SELECT max(w.computed_at) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') levels_at,
       (SELECT coalesce(json_agg(json_build_array(f.match_id,mk.public_id,e.league_id,f.day,
           to_char(f.kickoff_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),f.status,f.home_internal_id,f.score_home,f.away_internal_id,f.score_away,
           f.team_stats_ok,f.events_ok,f.shots_ok) ORDER BY f.day,mk.public_id),'[]'::json)
         FROM f
         JOIN api.match_keys mk ON mk.match_id=f.match_id
         JOIN api.edition_keys e ON e.competition_season_id=f.competition_season_id) records,
       -- One table a list, read once for all the matches, and joined below: joined here, a match was looked up on its own in each
       -- (37 pages a match), and the planner, which expects f to hold one row, may compare every row of two lists.
       (SELECT json_object_agg(k.team_id,k.public_id) FROM api.team_keys k
         WHERE k.team_id=ANY(ARRAY(SELECT home_internal_id FROM f UNION SELECT away_internal_id FROM f))) teams,
       (SELECT json_agg(json_build_array(s.match_id,s.team_id,s.total_shots,json_build_array(${POOL_STAT_KEYS.map(([, column]) => `s.${column}`).join(",")})))
         FROM api.match_team_stat_rows s WHERE s.season_id=${seasonId} AND s.match_id=${MATCH_IDS} AND s.period_name='all') sides,
       (SELECT json_agg(json_build_array(g.match_id,g.team_id,g.goals,g.own,g.unflagged)) FROM (
         SELECT g.match_id,g.team_id,count(*) goals,count(*) FILTER (WHERE g.is_own_goal) own,count(*) FILTER (WHERE g.is_own_goal IS NULL) unflagged
         FROM api.match_goals g WHERE g.season_id=${seasonId} AND g.match_id=${MATCH_IDS} GROUP BY g.match_id,g.team_id) g) goals,
       -- By minute first: the shots of one minute are one chance (outcomeOf). One reading of the shots for both.
       (SELECT json_agg(json_build_array(x.match_id,x.team_id,x.shots,x.own,x.goals,x.own_goals,x.penalties,x.unclassified,x.chances)) FROM (
         SELECT m.match_id,m.team_id,sum(m.shots) shots,sum(m.own) own,sum(m.goals) goals,sum(m.own_goals) own_goals,
           sum(m.penalties) penalties,sum(m.unclassified) unclassified,
           coalesce(json_agg(round(m.chance::numeric,6)) FILTER (WHERE m.chance IS NOT NULL),'[]'::json) chances
         FROM (
           SELECT x.match_id,x.team_id,count(*) shots,count(*) FILTER (WHERE x.is_own_goal) own,
             count(*) FILTER (WHERE x.is_goal) goals,count(*) FILTER (WHERE x.is_goal AND x.is_own_goal) own_goals,
             count(*) FILTER (WHERE x.situation='penalty' AND x.is_own_goal IS NOT TRUE) penalties,
             count(*) FILTER (WHERE x.situation IS NULL AND x.is_own_goal IS NOT TRUE) unclassified,
             1-exp(sum(ln(greatest(1e-9,1-least(1,greatest(0,x.xg))))) FILTER (WHERE x.is_own_goal IS NOT TRUE AND x.xg IS NOT NULL)) chance
           FROM api.match_shots x WHERE x.season_id=${seasonId} AND x.match_id=${MATCH_IDS} AND x.period IS DISTINCT FROM 'penalties'
           GROUP BY x.match_id,x.team_id,x.period,x.minute,coalesce(x.minute_added,0)) m
         GROUP BY m.match_id,m.team_id) x) shots
     FROM publication`,
    values,
    { plan: ["bitmapReads"] },
  );
  checkReadGeneration(params, snapshot?.generation);
  const teams = snapshot.teams || {},
    sidesOf = byMatch(snapshot.sides),
    goalsOf = byMatch(snapshot.goals),
    shotsOf = byMatch(snapshot.shots),
    XG = POOL_STAT_KEYS.findIndex(([key]) => key === "expected_goals");
  const matches = (snapshot.records || []).map(([key, id, leagueId, date, timeUtc, status, home, homeScore, away, awayScore, reliable, eventsOk, shotsOk]) => {
    const sides = sidesOf(key);
    // As api.match_team_sides: a side counts beside its opponent's row.
    const statsOf = (team) => (sides.length > 1 ? sides.find((side) => side[0] === team)?.[2] : null);
    const own = statsOf(home),
      other = statsOf(away);
    const [ownGoalsForHome, penaltiesHome, ownGoalsForAway, penaltiesAway] =
      scoringOf({ home, away, homeScore, awayScore, eventsOk, shotsOk }, goalsOf(key), shotsOf(key), sides);
    return {
      id, leagueId, date, timeUtc, status,
      home: { id: teams[home] ?? null, score: homeScore, ownGoalsFor: ownGoalsForHome, penaltyAttempts: penaltiesHome },
      away: { id: teams[away] ?? null, score: awayScore, ownGoalsFor: ownGoalsForAway, penaltyAttempts: penaltiesAway },
      outcome: outcomeOf(home, away, own?.[XG], other?.[XG], shotsOf(key)),
      coverage: { teamStatsReliable: Boolean(reliable) },
      stats: POOL_STAT_KEYS.flatMap(([key], i) => own?.[i] != null || other?.[i] != null ? [{ key, home: own?.[i] ?? null, away: other?.[i] ?? null }] : []),
    };
  });
  const data = summarizeEuropeMatches({
    season: label,
    generation: String(snapshot.generation),
    builtAt: snapshot.levels_at instanceof Date ? snapshot.levels_at.toISOString() : snapshot.levels_at ?? null,
    level: { kind: "elo", label: "Elo du classement de puissance", scope: "clubs" },
    leagues: POOL_LEAGUES,
    uefa: POOL_CUPS,
    clubs: (snapshot.clubs || []).map((c) => ({ ...c, uefaCoefficient: num(c.uefaCoefficient), level: num(c.level) })),
    levels: Object.fromEntries(Object.entries(snapshot.levels || {}).map(([id, elo]) => [id, num(elo)])),
    women: snapshot.women || [],
    matches,
  });
  return { snapshot, data };
}

export function createEuropeRoute(read, { clock = Date.now } = {}) {
  return async (req, path, params) => {
    if (path !== "/api/clubs/europe" && path !== "/api/clubs/europe/matches" && path !== "/api/clubs/europe/summary") return null;
    if (!["GET", "HEAD"].includes(req.method)) reject(405, "Méthode non autorisée.");
    const matchesRead = path === "/api/clubs/europe/matches";
    const summaryRead = path === "/api/clubs/europe/summary";
    validateParams(params, matchesRead ? ["season", "league", "generation", "v"] : summaryRead ? ["season", "generation", "v"] : ["season", "generation"]);
    const label = season(params);
    const league = matchesRead ? params.get("league") : null;
    if (matchesRead && !SCOPE_IDS.includes(league || "")) reject(400, "Compétition invalide.");
    const scope = { season: label, leagueIds: matchesRead ? [league] : SCOPE_IDS };
    // A competition's matches or the single-call Europe summary read without a publication
    // are validated by their editions (and power/UEFA rankings for summary) in 1 statement.
    const summary = summaryRead && versionParam(params) ? await summaryVersion(read, label, clock()) : null;
    const gate =
      matchesRead && versionParam(params)
        ? versionGate(req, params, await scopeVersion(read, MATCHES_SHAPE, { season: label, leagueIds: [...new Set([league, ...LEAGUE_IDS])].sort() }, clock()))
        : summary
          ? versionGate(req, params, summary.version, { ttl: 300, stale: SUMMARY_STALE })
          : null;
    if (gate?.unchanged) return gate.unchanged;
    const cached = gate ? null : await readValidator(req, params, scope, read, { ttl: 300, ...(summaryRead && { stale: SUMMARY_STALE }) });
    if (cached) return cached;
    // Pinned to a publication: another one is refused on its generation alone, before the statement is planned and
    // run (publication.mjs, currentGeneration), unless readValidator has just compared it.
    await pinnedGeneration(req, params, read);
    if (summaryRead) {
      // The summary kept ready serves while its version is the current one, the rule of every 304 of this route; replaced since
      // the version was read, or unreadable, it leaves the live read.
      const held = gate && summary.kept?.version === gate.version ? await keptAnswer(read, summaryKey(label), "summary") : null;
      const kept = held && held.version === gate.version ? held : null;
      const { snapshot, data } = kept ?? (await composeSummary(read, params, label));
      const response = readResponse(req, params, snapshot, data, {
        maxBytes: 2 * 1024 * 1024,
        ttl: 300,
        stale: SUMMARY_STALE,
        ...(gate && { version: gate.version, etag: gate.etag }),
      });
      if (kept) response.headers.set(HOME_KEPT_HEADER, "kept");
      return response;
    }
    const values = [];
    const publication = publicationSql(scope, values);
    const seasonParam = bindValue(values, label);
    const leagues = bindValue(values, LEAGUE_IDS);
    if (!matchesRead) {
      const [snapshot] = await read(
        `WITH publication AS MATERIALIZED (${publication}), ${POOL_SQL(seasonParam, leagues)},
         uefa AS (SELECT r.internal_team_id team_id,r.points FROM api.ranking_entries r
           WHERE r.internal_team_id IS NOT NULL AND r.edition_id=(SELECT edition_id FROM api.ranking_editions
             WHERE kind='uefa-clubs' AND provider='UEFA' ORDER BY edition DESC LIMIT 1))
         SELECT publication.*,
           (SELECT coalesce(json_agg(json_build_object('id',k.public_id,'name',k.name,'imageUrl',k.image_url,'country',k.country,
              'leagueId',p.league_id,'uefaCoefficient',u.points,'level',w.elo,'levelRank',w.rank) ORDER BY p.league_id,k.name,k.public_id),'[]'::json)
            FROM pool p JOIN api.team_keys k ON k.team_id=p.team_id
            LEFT JOIN uefa u ON u.team_id=p.team_id
            LEFT JOIN api.power_clubs w ON w.team_key=p.team_id AND w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') clubs,
           (SELECT coalesce(json_object_agg(w.team_id,w.elo),'{}'::json) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') levels,
           (SELECT coalesce(json_agg(w.team_id ORDER BY w.team_id),'[]'::json) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.women) women,
           (SELECT max(w.computed_at) FROM api.power_clubs w WHERE w.season_id=${SEASON_ID(seasonParam)} AND w.scope='clubs') levels_at
         FROM publication`,
        values,
      );
      checkReadGeneration(params, snapshot?.generation);
      const data = {
        season: label,
        generation: String(snapshot.generation),
        builtAt: snapshot.levels_at instanceof Date ? snapshot.levels_at.toISOString() : snapshot.levels_at ?? null,
        level: { kind: "elo", label: "Elo du classement de puissance", scope: "clubs" },
        leagues: POOL_LEAGUES,
        uefa: POOL_CUPS,
        clubs: (snapshot.clubs || []).map((c) => ({ ...c, uefaCoefficient: num(c.uefaCoefficient), level: num(c.level) })),
        levels: Object.fromEntries(Object.entries(snapshot.levels || {}).map(([id, elo]) => [id, num(elo)])),
        women: snapshot.women || [],
      };
      return readResponse(req, params, snapshot, data, { maxBytes: 1024 * 1024, ttl: 300 });
    }
    const leagueParam = bindValue(values, league);
    const [snapshot] = await read(
      `WITH publication AS MATERIALIZED (${publication}), ${POOL_SQL(seasonParam, leagues)},
       f AS MATERIALIZED (SELECT x.* FROM api.fixtures x JOIN api.match_detail_state d ON d.season_id=x.season_id AND d.match_id=x.match_id
         WHERE ${inEditions("x", seasonParam, `ARRAY[${leagueParam}]`)} AND x.status='finished' AND d.detail_collected
           AND (x.home_internal_id IN (SELECT team_id FROM pool) OR x.away_internal_id IN (SELECT team_id FROM pool)))
       SELECT publication.*,
         (SELECT coalesce(json_agg(r ORDER BY r.day,r.id),'[]'::json) FROM (
           SELECT f.day,f.id,row_to_json(f) AS fixture,
             (SELECT to_json(t) FROM api.match_team_sides t WHERE t.season_id=f.season_id AND t.match_id=f.match_id AND t.team_id=f.home_internal_id AND t.period='all') home_stats,
             (SELECT to_json(t) FROM api.match_team_sides t WHERE t.season_id=f.season_id AND t.match_id=f.match_id AND t.team_id=f.away_internal_id AND t.period='all') away_stats,
             (SELECT d.team_stats_ok FROM api.match_detail_state d WHERE d.season_id=f.season_id AND d.match_id=f.match_id) team_stats_ok,
             ${scoringColumn("f.season_id", "f.match_id")},
             ${outcomeColumn("f.season_id")}
           FROM f) r) records
       FROM publication`,
      values,
    );
    checkReadGeneration(params, snapshot?.generation);
    const side = (f, scoring, name) => ({ id: f[name + "_team_id"], name: f[name + "_name"], imageUrl: f[name + "_image_url"], score: f["score_" + name],
      ...sideScoring(scoring, name) });
    const matches = (snapshot.records || []).map(({ fixture: f, home_stats, away_stats, team_stats_ok, scoring, outcome }) => ({
      id: f.id, leagueId: f.league_id, date: f.day, timeUtc: f.time_utc, status: f.status,
      home: side(f, scoring, "home"), away: side(f, scoring, "away"),
      ...(outcome && { outcome }),
      coverage: { teamStatsReliable: Boolean(team_stats_ok) },
      stats: teamStats(strip(home_stats), strip(away_stats), POOL_STAT_KEYS).map(({ key, home, away }) => ({ key, home, away })),
    }));
    return readResponse(
      req,
      params,
      snapshot,
      { season: label, leagueId: league, matches },
      // Validated by its version, it is asked again after 30 s (the publication's answer
      // has another address at each publication, and is kept five minutes).
      { maxBytes: 3 * 1024 * 1024, ...(gate ? { version: gate.version, etag: gate.etag } : { ttl: 300 }) },
    );
  };
}
