/**
 * GET /api/read/players — player directory and rankings, same parameters and same
 * response as the previous backend's relational-players.js on main. Added here:
 * each player record has `power`, its Score Agonetic for the season, or null.
 *
 * Two reads give the same response:
 * - the season's rows per player and edition (api.player_list_editions, _teams,
 *   _positions: the calculator keeps them), when the request filters no appearance. It
 *   is the list as the site opens it: a season's players are ranked without reading
 *   each of their appearances;
 * - the appearances themselves (api.player_appearances), when a match, a period, a
 *   role, a venue or a result is asked: only they know which matches count.
 * The scope is bound by ids in both (season id, edition ids), so the season's
 * partitions and the editions are known when the statement is planned.
 *
 * Differences with the legacy read, by construction (listed for the parity
 * comparison):
 * - one row per player and match by key, so there is no duplicate appearance to drop;
 * - `profile.identity.id` and `profile.latest.id` are `<match id>:<player id>` (the base has
 *   no appearance rows of its own); with `detail=profile` the two give the club alone;
 * - search aliases come from the curated names (core.entity_names, kind alias);
 * - the rows of a player are in league, date, kick-off and match order (legacy: the
 *   order of the published partition files).
 */
import { createHash } from "node:crypto";
import { calendarDay, matchesEtag, reject, send, validateParams } from "../http.mjs";
import { namedPlayers } from "../full-names.mjs";
import { everyScoreJoinSql, playerScoreJoinSql } from "./rankings.mjs";
import {
  EDITIONS_SQL,
  bindValue,
  finiteSql,
  foldSql,
  idScopeWhere,
  likeText,
  normalizedSql,
  parseReadScope,
  pinnedGeneration,
  publicationSql,
  readPageArgs,
  readResponse,
  readValidator,
  rememberEditions,
  resolveEditions,
  seasonPlan,
  versionGate,
  versionParam,
} from "../publication.mjs";

// The fewest graded matches (of 20 minutes or more) for the ranking by season grade.
export const MIN_GRADED_MATCHES = 5;
// A season grade: the grade of the minutes-weighted mean z of the player's matches of 20
// minutes or more (vega/power.py, GRADE_SEASON_MINUTES), on the 0–100 curve.
const GRADED = (a) => `${a}.minutes>=20 AND ${a}.grade_z IS NOT NULL`;
const seasonGradeSql = (zm, minutes) => `CASE WHEN ${minutes}>0 THEN 100/(1+power(10,-(${zm})/(${minutes})/4.0)) END`;
const gradeSums = (zm) => `${seasonGradeSql(zm, "sum(r.grade_minutes)")} grade,coalesce(sum(r.grade_count),0)::int grade_count`;

// The observed metrics of season-player.js; the columns of api.player_appearances.
export const PLAYER_COUNT_METRICS = [
  "goals", "assists", "xg", "npxg", "xgot", "xa", "shots", "shotsOnTarget", "touchesBox",
  "chancesCreated", "bigChancesCreated", "passesFinalThird", "dribbles", "touches",
  "passesAccurate", "passesAttempted", "duelsWon", "duelsLost", "tackles", "interceptions",
  "recoveries", "clearances", "defensiveActions", "blocks", "saves", "goalsPrevented",
  // Fouls committed and suffered, balls lost (116): the list's rows sum them too.
  "fouls", "wasFouled", "dispossessed",
];
const metricKeys = [...PLAYER_COUNT_METRICS, "passAccuracy", "duelRate"];
const conditionKeys = new Set([
  "goals", "assists", "xg", "xa", "shots", "shotsOnTarget", "chancesCreated", "touchesBox",
  "dribbles", "passesAccurate", "passAccuracy", "passesFinalThird", "touches", "duelsWon",
  "tackles", "interceptions", "recoveries", "clearances", "saves",
]);
const snake = (value) => value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// Membership and ranking compare derived numbers at twelve decimals (legacy rule).
export const comparisonNumberSql = (expression) => `round((${expression})::numeric,12)`;

function numberParam(params, name, fallback, { min = -1e6, max = 1e6 } = {}) {
  if (!params.has(name) || params.get(name) === "") return fallback;
  const raw = params.get(name),
    value = Number(raw);
  if (!/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(value) || value < min || value > max)
    reject(400, `Filtre ${name} invalide.`);
  return value;
}
function option(params, name, values, fallback) {
  const value = params.get(name) || fallback;
  if (!values.includes(value)) reject(400, `Filtre ${name} invalide.`);
  return value;
}

/**
 * `group`: the role groups a player's profile is compared in (roleDefinitions: G, D, M,
 * and O for the attacking midfielders and the forwards). `pos` reads lines, and its M
 * holds the attacking midfielders: a forward's group was asked as `pos=M,A`, 3,081
 * players of the Top 7 and UEFA cups on 11 November 2026 of which the page kept the O.
 */
const ROLE_GROUPS = ["G", "D", "M", "O"];

/**
 * `whole=1`: the selection in pages of this many players, where a page holds 100 at most.
 * A player's profile compares him with his whole position group: 1,988 midfielders of
 * the Top 7 and UEFA cups on 11 November 2026. The statement works the whole selection
 * out before it keeps a page, so twenty pages cost it twenty times (0.15 to 0.4 s each
 * on the base), against 0.8 s for them all at once.
 */
export const WHOLE_PAGE = 3000;

const TEAM_ID = /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/;

export function parsePlayerRead(params) {
  validateParams(params, [
    "season", "league", "leagues", "generation", "q", "minutes", "minTotalMinutes", "teams", "pos", "role", "venue", "result",
    "gmin", "smin", "from", "to", "stats", "match", "basis", "sort", "direction", "ranking", "page", "limit", "whole", "group",
    "detail", "v",
  ]);
  const detail = params.get("detail");
  if (detail !== null && detail !== "profile") reject(400, "Détail invalide.");
  // A selection of profiles or a versioned directory read is fenced by its own version (`v`),
  // never alongside a publication generation.
  const pin = params.get("v");
  if ((pin !== null && (params.has("generation") || !/^[a-f0-9]{16}$/.test(pin))) || (detail && params.has("generation")))
    reject(400, "Publication invalide.");
  const whole = params.get("whole");
  if (whole !== null && whole !== "1") reject(400, "Pagination invalide.");
  const scope = parseReadScope(params),
    page = readPageArgs(params);
  if (whole) {
    page.limit = WHOLE_PAGE;
    page.offset = (page.page - 1) * WHOLE_PAGE;
  }
  const q = (params.get("q") || "").trim();
  if (q.length > 100 || /[\u0000-\u001f\u007f]/.test(q)) reject(400, "Recherche invalide.");
  const positions = params.get("pos") ? [...new Set(params.get("pos").split(","))] : [];
  if (positions.some((value) => !["G", "D", "M", "A"].includes(value))) reject(400, "Poste invalide.");
  const groups = params.get("group") ? [...new Set(params.get("group").split(","))] : [];
  if (groups.some((value) => !ROLE_GROUPS.includes(value))) reject(400, "Poste invalide.");
  const rawTeams = params.get("teams");
  const parsedTeams = rawTeams ? rawTeams.split(",") : [];
  if (parsedTeams.length > 60 || parsedTeams.some((id) => !TEAM_ID.test(id))) reject(400, "Équipes invalides.");
  const teamIds = [...new Set(parsedTeams)].sort();
  const from = params.get("from") || "",
    to = params.get("to") || "";
  if ((from && !calendarDay(from)) || (to && !calendarDay(to)) || (from && to && from > to)) reject(400, "Période invalide.");
  const match = params.get("match") || "all";
  if (match !== "all" && !/^m_(?:[A-Za-z0-9]{6}|v\d{7})$/.test(match)) reject(400, "Match invalide.");
  const conditions = (params.get("stats") || "")
    .split(",")
    .filter(Boolean)
    .map((condition) => {
      const [key, raw, extra] = condition.split(":");
      if (!conditionKeys.has(key) || extra !== undefined || raw === undefined) reject(400, "Condition invalide.");
      return { key, min: numberParam(new URLSearchParams({ value: raw }), "value", null) };
    });
  if (conditions.length > 3 || conditions.some((condition) => condition.min === null)) reject(400, "Conditions invalides.");
  return {
    scope,
    ...page,
    whole: Boolean(whole),
    profiles: Boolean(detail),
    pin,
    q,
    positions,
    groups,
    teamIds,
    from,
    to,
    match,
    conditions,
    minutes: numberParam(params, "minutes", 1, { min: 0, max: 150 }),
    minTotalMinutes: numberParam(params, "minTotalMinutes", 0, { min: 0, max: 10000 }),
    grade: numberParam(params, "gmin", null, { min: 0, max: 100 }),
    minScore: numberParam(params, "smin", null, { min: 0, max: 100 }),
    role: option(params, "role", ["all", "starter", "sub"], "all"),
    venue: option(params, "venue", ["all", "home", "away"], "all"),
    result: option(params, "result", ["all", "win", "draw", "loss"], "all"),
    basis: option(params, "basis", ["total", "perMatch", "per90"], "perMatch"),
    sort: option(params, "sort", ["name", "matches", "minutes", "score", "grade", "finishingDelta", ...metricKeys], "grade"),
    direction: option(params, "direction", ["asc", "desc"], "desc"),
    ranking: option(params, "ranking", ["", "score", "grade", "goals", "assists", "clinical", "wasteful"], ""),
  };
}

// Line of a PitchAPI position id (legacy positionLineSql): AM is the attacking midfield.
export function positionLineSql(value) {
  return `CASE WHEN ${value} IN(0,11) THEN 'G'
    WHEN ${value}=1 OR ${value}>=30 AND ${value}<40 OR ${value} IN(51,59) THEN 'D'
    WHEN ${value}=2 OR ${value}>=50 AND ${value}<80 THEN 'M'
    WHEN ${value}>=80 AND ${value}<90 THEN 'AM'
    WHEN ${value}=3 OR ${value}>=90 AND ${value}<120 THEN 'A' END`;
}

const roleDefinitions = {
  G: { label: "Gardien", group: "G", peers: "gardiens", positionId: 11 },
  D: { label: "Défenseur", group: "D", peers: "défenseurs", positionId: 31 },
  M: { label: "Milieu", group: "M", peers: "milieux", positionId: 61 },
  AM: { label: "Milieu offensif", group: "O", peers: "milieux offensifs et attaquants", positionId: 81 },
  A: { label: "Attaquant", group: "O", peers: "milieux offensifs et attaquants", positionId: 91 },
};
const fractionalMetrics = new Set(["xg", "npxg", "xgot", "xa", "goalsPrevented"]);
const integerMetrics = PLAYER_COUNT_METRICS.filter(key => !fractionalMetrics.has(key));
const datedTotals = filters => filters.match === "all" && !supportsPlayerRollup(filters);
const countProjectionFor = (keys, decimal = false) =>
  keys
    .flatMap((key) => {
      const column = `p.${snake(key)}`,
        valid = finiteSql(column),
        exact = decimal && fractionalMetrics.has(key);
      return [
        `sum(${column}${exact ? "::numeric" : ""}) FILTER(WHERE ${valid})${exact ? "::float8" : ""} AS "${key}_sum"`,
        `count(*) FILTER(WHERE ${valid})::int AS "${key}_count"`,
        `sum(p.minutes) FILTER(WHERE ${valid}) AS "${key}_minutes"`,
      ];
    })
    .join(",\n");
const ratioDefinitions = {
  passAccuracy: {
    numerator: "p.passes_accurate",
    denominator: "p.passes_attempted",
    valid: `${finiteSql("p.passes_accurate")} AND ${finiteSql("p.passes_attempted")} AND p.passes_attempted>0`,
  },
  duelRate: {
    numerator: "p.duels_won",
    denominator: "(p.duels_won+p.duels_lost)",
    valid: `${finiteSql("p.duels_won")} AND ${finiteSql("p.duels_lost")} AND p.duels_won+p.duels_lost>0`,
  },
};
const ratioProjectionFor = (keys) =>
  keys
    .flatMap((key) => {
      const ratio = ratioDefinitions[key];
      return [
        `sum(${ratio.numerator}) FILTER(WHERE ${ratio.valid}) AS "${key}_numerator"`,
        `sum(${ratio.denominator}) FILTER(WHERE ${ratio.valid}) AS "${key}_denominator"`,
        `count(*) FILTER(WHERE ${ratio.valid})::int AS "${key}_count"`,
        `sum(p.minutes) FILTER(WHERE ${ratio.valid}) AS "${key}_minutes"`,
      ];
    })
    .join(",\n");
const ratioProjection = ratioProjectionFor(Object.keys(ratioDefinitions));

/**
 * The finishing gap's own support (VI-23 B2): the played rows that know both goals and xG. Its
 * sum is goals minus xG on those rows, so the gap compares one sample; « Efficaces » and
 * « Maladroits » count the goals and the xG of that sample too. The ordinary totals keep theirs.
 */
export const FINISHING = ["finishing_sum", "finishing_count", "finishing_minutes", "finishing_goals", "finishing_xg"];
const finishingProjectionFor = (a, { byEdition = false, decimal = false } = {}) => {
  const valid = `${byEdition ? `${a}.minutes>0 AND ` : ""}${finiteSql(`${a}.goals`)} AND ${finiteSql(`${a}.xg`)}`,
    name = (key) => (byEdition ? key : `"${key}"`);
  const goals = `sum(${a}.goals) FILTER(WHERE ${valid})`;
  const xg = `sum(${a}.xg${decimal ? "::numeric" : ""}) FILTER(WHERE ${valid})`;
  // Both totals use the same support. Reuse those two aggregates for
  // the exact gap instead of accumulating per-match subtraction errors.
  const gap = decimal ? `(${goals})::numeric - ${xg}` : `sum(${a}.goals-${a}.xg) FILTER(WHERE ${valid})`;
  const total = expression => decimal && !byEdition ? `(${expression})::float8` : expression;
  return [
    `${total(gap)} AS ${name("finishing_sum")}`,
    `count(*) FILTER(WHERE ${valid})::int AS ${name("finishing_count")}`,
    `sum(${a}.minutes) FILTER(WHERE ${valid}) AS ${name("finishing_minutes")}`,
    `${goals} AS ${name("finishing_goals")}`,
    `${total(xg)} AS ${name("finishing_xg")}`,
  ].join(",\n");
};
const rollupFinishing = `sum(r.finishing_sum)::float8 AS "finishing_sum",sum(r.finishing_count)::int AS "finishing_count",
 sum(r.finishing_minutes)::float8 AS "finishing_minutes",sum(r.finishing_goals)::float8 AS "finishing_goals",sum(r.finishing_xg)::float8 AS "finishing_xg"`;

// The same sums read from the season's rows (api.player_list_editions): one row per
// player and edition, already restricted to the played matches and the finite values.
const rollupCounts = (keys) =>
  keys
    .flatMap((key) => {
      const column = `r.${snake(key)}`;
      return [
        `sum(${column}_sum)::float8 AS "${key}_sum"`,
        `sum(${column}_count)::int AS "${key}_count"`,
        `sum(${column}_minutes)::float8 AS "${key}_minutes"`,
      ];
    })
    .join(",\n");
const rollupRatios = (keys) =>
  keys
    .flatMap((key) => {
      const column = `r.${snake(key)}`;
      return [
        `sum(${column}_numerator)::float8 AS "${key}_numerator"`,
        `sum(${column}_denominator)::float8 AS "${key}_denominator"`,
        `sum(${column}_count)::int AS "${key}_count"`,
        `sum(${column}_minutes)::float8 AS "${key}_minutes"`,
      ];
    })
    .join(",\n");

/**
 * A page's player as the statements give him: four parts side by side, his row of the
 * page (p), the details read for the page (x), his sums (a) and his averages (v), put
 * together by playerReadRecord. They were merged in the statement (jsonb, a new document
 * at each merge): 0.51 s of the 0.84 s a position group of 1,988 players took on the
 * base on 11 November 2026.
 */
const recordSql = (details, averages) => `json_build_object('p',to_json(p),'x',${details},'a',to_json(a)${averages ? ",'v',to_json(v)" : ""})`;

/**
 * The appearance filters of a players read (scope, generation, match, period, context).
 * editions is the scope resolved to ids (resolveEditions).
 */
export function appearanceWhere(filters, params, values, editions, alias = "a") {
  const b = (value) => bindValue(values, value);
  const where = [idScopeWhere(alias, filters.scope, editions, values)];
  if (params.has("generation")) where.push(`EXISTS(SELECT 1 FROM publication WHERE generation=${b(params.get("generation"))})`);
  // A season is its finished matches (VI-23 B1), as the calculator's rows (128) read them; one
  // match asked by its id is read as it is, whatever its status.
  if (filters.match && filters.match !== "all") where.push(`${alias}.match_id=api.internal_id('match',${b(filters.match)})`);
  else where.push(`${alias}.status='finished'`);
  if (filters.from) where.push(`${alias}.date>=${b(filters.from)}::date`);
  if (filters.to) where.push(`${alias}.date<=${b(filters.to)}::date`);
  if (filters.role && filters.role !== "all") where.push(`${alias}.starter IS ${filters.role === "starter" ? "TRUE" : "FALSE"}`);
  // A CASE, not an equality between two columns: the planner expects one row in two hundred from the latter, and sorts
  // on disk what it then finds. An unknown club or score is neither side, and no result.
  const { home, away } = { home: `${alias}.team_id=${alias}.home_team_id`, away: `${alias}.team_id=${alias}.away_team_id` };
  if (filters.venue && filters.venue !== "all") where.push(`CASE WHEN ${filters.venue === "home" ? home : away} THEN TRUE ELSE FALSE END`);
  if (filters.result && filters.result !== "all") {
    const than = { win: ">", loss: "<", draw: "=" }[filters.result];
    where.push(`CASE WHEN ${home} THEN ${alias}.home_score${than}${alias}.away_score WHEN ${away} THEN ${alias}.away_score${than}${alias}.home_score ELSE FALSE END`);
  }
  return where.join(" AND ");
}

/**
 * What a players read selects, whichever rows it reads: the metrics that eligibility
 * and ordering need for every player (the others are computed for the page only), the
 * thresholds, the order and the page. Both statements name their per-player sums `a`
 * ("<key>_sum", "_count", "_minutes"; a ratio's "_numerator", "_denominator") and the
 * player's row `d`; nameSort is the folded name the order compares.
 */
/**
 * The page of the selection, each player with his rank in it (result_order).
 * A whole selection keeps its page by that rank. Behind LIMIT … OFFSET the planner
 * expects a single row once the offset passes the players it expects in the selection,
 * and then reads each detail again for every player of the page: of the 36,841 profiles
 * of every competition (30,984 expected), the page from the 33,001st took 7.5 to 11.5 s
 * on the base on 11 November 2026, against 1.1 to 1.8 s by rank, with the same answer.
 * A list's page keeps LIMIT … OFFSET, which stops at its twenty players (0.28 s against
 * 0.32 s by rank, the same day).
 */
function pageSql(filters, order, limit, offset, source = "filtered") {
  const ranked = `SELECT d.*,row_number() OVER(ORDER BY ${order}) result_order FROM ${source} d`;
  return filters.whole
    ? `page AS MATERIALIZED (SELECT n.* FROM (${ranked}) n WHERE n.result_order>${offset} ORDER BY n.result_order LIMIT ${limit})`
    : `page AS MATERIALIZED (${ranked} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset})`;
}

function playerSelection(filters, values, nameSort) {
  const b = (value) => bindValue(values, value);
  const metricValue = (key) => {
    if (key === "finishingDelta")
      return filters.basis === "total"
        ? `a."finishing_sum"`
        : filters.basis === "per90"
          ? `90.0*a."finishing_sum"/nullif(a."finishing_minutes",0)`
          : `a."finishing_sum"/nullif(a."finishing_count",0)`;
    if (Object.hasOwn(ratioDefinitions, key)) return `100.0*a."${key}_numerator"/nullif(a."${key}_denominator",0)`;
    return filters.basis === "total"
      ? `a."${key}_sum"`
      : filters.basis === "per90"
        ? `90.0*a."${key}_sum"/nullif(a."${key}_minutes",0)`
        : `a."${key}_sum"/nullif(a."${key}_count",0)`;
  };
  // Eligibility and ordering aggregate only the metrics they need; the page's
  // players get their complete profile after LIMIT, from the same played rows.
  const requiredMetrics = new Set(filters.conditions.map(({ key }) => key));
  const rankingMetrics = { score: [], grade: [], goals: ["goals", "xg"], assists: ["assists", "xa"], clinical: ["goals", "xg"], wasteful: ["goals", "xg"] };
  const finishingRequired = filters.ranking ? ["clinical", "wasteful"].includes(filters.ranking) : filters.sort === "finishingDelta";
  for (const key of filters.ranking
    ? rankingMetrics[filters.ranking]
    : finishingRequired
      ? ["goals", "xg"]
      : metricKeys.includes(filters.sort)
        ? [filters.sort]
        : [])
    requiredMetrics.add(key);
  const earlyCounts = PLAYER_COUNT_METRICS.filter((key) => requiredMetrics.has(key));
  const earlyRatios = Object.keys(ratioDefinitions).filter((key) => requiredMetrics.has(key));
  const sourceMetrics = new Set(earlyCounts);
  if (requiredMetrics.has("passAccuracy")) sourceMetrics.add("passesAccurate").add("passesAttempted");
  if (requiredMetrics.has("duelRate")) sourceMetrics.add("duelsWon").add("duelsLost");
  const earlyProfile = [
    ...earlyCounts.flatMap((key) => ["sum", "count", "minutes"].map((suffix) => `a."${key}_${suffix}"`)),
    ...earlyRatios.flatMap((key) => ["numerator", "denominator", "count", "minutes"].map((suffix) => `a."${key}_${suffix}"`)),
    ...metricKeys.filter((key) => requiredMetrics.has(key)).map((key) => `${metricValue(key)} AS "${key}"`),
    ...(finishingRequired ? [...FINISHING.map((key) => `a."${key}"`), `${metricValue("finishingDelta")} AS "finishingDelta"`] : []),
  ].join(",\n");
  const averageMetrics = metricKeys.map((key) => `${metricValue(key)} AS "${key}"`).join(",\n");
  const thresholds = ["true"];
  if (filters.minutes) thresholds.push(`${comparisonNumberSql("d.minutes")}>=${comparisonNumberSql(b(filters.minutes))}`);
  if (filters.minTotalMinutes)
    thresholds.push(`${comparisonNumberSql("d.total_minutes")}>=${comparisonNumberSql(b(filters.minTotalMinutes))}`);
  const graded = filters.grade !== null ? [`${comparisonNumberSql("d.grade")}>=${comparisonNumberSql(b(filters.grade))}`] : [];
  thresholds.push(...graded);
  if (filters.minScore !== null)
    thresholds.push(`d.vega_score IS NOT NULL AND ${comparisonNumberSql("d.vega_score")}>=${comparisonNumberSql(b(filters.minScore))}`);
  if (filters.positions.length)
    thresholds.push(`CASE WHEN d.role_code IN('AM','M') THEN 'M' ELSE d.role_code END=ANY(${b(filters.positions)}::text[])`);
  if (filters.groups.length)
    thresholds.push(`CASE WHEN d.role_code IN('AM','A') THEN 'O' ELSE d.role_code END=ANY(${b(filters.groups)}::text[])`);
  for (const { key, min } of filters.conditions)
    thresholds.push(`${comparisonNumberSql(`d."${key}"`)}>=${comparisonNumberSql(b(min))}`);
  if (filters.q) {
    const text = `${foldSql("concat_ws(' ',d.name,array_to_string(d.teams,' · '),array_to_string(d.leagues,' · '),d.search_aliases)")} LIKE ${b(`%${likeText(filters.q)}%`)}`;
    thresholds.push(filters.named?.length ? `(${text} OR d.internal_id=ANY(${b(filters.named)}::int[]))` : text);
  }
  const ranking = {
    // The Agonetic score of the season (the power ranking, rankings.mjs): every ranked player.
    score: {
      eligible: "d.vega_score IS NOT NULL",
      order: `${comparisonNumberSql("d.vega_score")} DESC NULLS LAST,d.matches DESC`,
    },
    grade: {
      eligible: `d.grade_count>=${MIN_GRADED_MATCHES}`,
      order: `${comparisonNumberSql("d.grade")} DESC NULLS LAST,d.grade_count DESC`,
    },
    goals: {
      eligible: `d."goals_count">0 AND ${comparisonNumberSql('d."goals_sum"')}>0`,
      order: `${comparisonNumberSql("d.goals")} DESC,${comparisonNumberSql("coalesce(d.xg,0)")} DESC`,
    },
    assists: {
      eligible: `d."assists_count">0 AND ${comparisonNumberSql('d."assists_sum"')}>0`,
      order: `${comparisonNumberSql("d.assists")} DESC,${comparisonNumberSql("coalesce(d.xa,0)")} DESC`,
    },
    // Four goals, or three xG, on the matches that know both (the gap's own sample). A total of 0 xG for four goals is a
    // missing measure (a player's blank reads 0 as soon as the match has xG for others, match_zeros): no gap is read on it.
    clinical: {
      eligible: `${comparisonNumberSql('d."finishing_goals"')}>=4 AND ${comparisonNumberSql('d."finishing_xg"')}>0 AND d."finishing_count">0`,
      order: `${comparisonNumberSql('d."finishingDelta"')} DESC`,
    },
    wasteful: {
      eligible: `${comparisonNumberSql('d."finishing_xg"')}>=3 AND d."finishing_count">0`,
      order: `${comparisonNumberSql('d."finishingDelta"')} ASC`,
    },
  }[filters.ranking];
  if (ranking) thresholds.push(ranking.eligible);
  const names = `${nameSort} ASC,d.name COLLATE "C" ASC,d.player_id ASC`;
  // The order's numbers, before the names that only separate equal players. An order by name has none.
  const numberOrder = ranking
    ? ranking.order
    : filters.sort === "name"
      ? null
      : `${filters.sort === "matches" ? 'd."matches"' : comparisonNumberSql(`d."${filters.sort === "score" ? "vega_score" : filters.sort}"`)} ${filters.direction} NULLS LAST`;
  const order = numberOrder
    ? `${numberOrder},${names}`
    : `${nameSort} ${filters.direction},d.name COLLATE "C" ${filters.direction},d.player_id ASC`;
  return {
    metricValue,
    finishingRequired,
    earlyCounts,
    earlyRatios,
    sourceMetrics,
    earlyProfile,
    // The page's averages on the asked basis: a profile carries the sums, not them.
    averages: filters.profiles
      ? ""
      : `\n CROSS JOIN LATERAL (SELECT ${averageMetrics},${metricValue("finishingDelta")} AS "finishingDelta") v`,
    thresholds: thresholds.join(" AND "),
    // Those of them that a player's sums alone decide, said of the sums (`a`): whoever fails them needs no name.
    sumThresholds: [...graded, ...(ranking && filters.ranking !== "score" ? [ranking.eligible] : [])].map((threshold) => threshold.replaceAll("d.", "a.")),
    numberOrder,
    // The number the order compares first, as it is stored. The matches are whole: there is nothing to round.
    leading: filters.ranking
      ? { column: { score: "vega_score", clinical: "finishingDelta", wasteful: "finishingDelta" }[filters.ranking] ?? filters.ranking, ascending: filters.ranking === "wasteful" }
      : ["name", "matches"].includes(filters.sort) ? null : { column: filters.sort === "score" ? "vega_score" : filters.sort, ascending: filters.direction === "asc" },
    order,
    limit: b(filters.limit),
    offset: b(filters.offset),
  };
}

// `byId`: the statement is planned without nested loops, and asks for its page's scores by id (257).
const inlinePlayerPowerSql = (sidBind, byId = false) => {
  const season = `${sidBind}::smallint`, ids = "ARRAY(SELECT internal_id FROM page)";
  return `,
 coalesce((SELECT jsonb_agg(jsonb_build_object('level',lv,'row',pp))
   FROM page pg
   LEFT JOIN ${byId ? `api.player_levels_of(${season},${ids})` : "api.player_levels"} lv ON lv.season_id=${season} AND lv.player_key=pg.internal_id
   LEFT JOIN LATERAL (
     SELECT * FROM ${byId ? `api.power_players_of(${season},${ids})` : "api.power_players"}
     WHERE lv.player_key IS NULL AND season_id=${season} AND player_key=pg.internal_id
     LIMIT 1
   ) pp ON true
   WHERE lv.player_key IS NOT NULL OR pp.player_key IS NOT NULL),'[]'::jsonb) power`;
};

/** The read on the appearances: any filter. editions is the scope resolved to ids. */
export function playerReadQuery(filters, params, editions, { includePower = false } = {}) {
  const values = [],
    publication = playerPublication(filters.scope, values, params, editions);
  const where = appearanceWhere(filters, params, values, editions);
  const { finishingRequired, earlyCounts, earlyRatios, sourceMetrics, earlyProfile, averages, thresholds, order, limit, offset } = playerSelection(
    filters,
    values,
    normalizedSql("d.name"),
  );
  const decimal = datedTotals(filters);
  const finishing = finishingProjectionFor("p", { decimal });
  const earlyAggregates = [countProjectionFor(earlyCounts, decimal), ratioProjectionFor(earlyRatios), finishingRequired ? finishing : ""]
    .filter(Boolean)
    .join(",\n");
  // The Agonetic score of the season, read for ranking, sorting or filtering (smin) by it.
  const scored = filters.ranking === "score" || filters.sort === "score" || filters.minScore !== null;
  const identityColumns = `s.player_id,s.player_name AS name,s.image_url,s.match_id,s.date,s.team,s.team_id,s.league_id,s.league,s.position_number`;
  const identityJson = (alias) =>
    `CASE WHEN ${alias}.player_id IS NULL THEN NULL ELSE json_build_object('id',api.public_id('match',${alias}.match_id)||':'||p.player_id,
     'name',${alias}.name,'image_url',${alias}.image_url,'date',${alias}.date,'team',${alias}.team,
     'team_id',api.public_id('team',${alias}.team_id),'league_id',${alias}.league_id,'league',${alias}.league,
     'position_number',${alias}.position_number) END`;
  const teamThreshold = filters.teamIds?.length
    ? ` AND d.internal_team_ids && ARRAY(SELECT api.internal_id('team',t) FROM unnest(${bindValue(values, filters.teamIds)}::text[]) t)`
    : "";
  const sql = `/*vega:v2:players*/
WITH publication AS MATERIALIZED (${publication}),
source AS MATERIALIZED (
 SELECT a.season_id,a.match_id,a.player_id,a.player_name,a.image_url,a.team_id,a.team,a.league_id,a.league,a.date,
 a.minutes,a.grade_z,a.starter,a.position_number,${[...sourceMetrics].map((key) => `a.${snake(key)},`).join("")}
 row_number() OVER(ORDER BY a.league_id,a.date NULLS LAST,a.kickoff_at NULLS LAST,a.match_id,a.player_id) source_order
 FROM api.player_appearances a WHERE ${where}
), identities AS (
 SELECT ${identityColumns} FROM (SELECT DISTINCT ON(player_id) * FROM source ORDER BY player_id,date DESC NULLS LAST,source_order) s
), played AS MATERIALIZED (
 SELECT s.*,${positionLineSql("s.position_number")} role_code FROM source s WHERE s.minutes>0
), latest AS (
 SELECT ${identityColumns} FROM (SELECT DISTINCT ON(player_id) * FROM played ORDER BY player_id,date DESC NULLS LAST,source_order) s
), unknown AS (
 SELECT s.player_id,count(DISTINCT s.match_id)::int amount FROM source s WHERE s.minutes IS NULL GROUP BY s.player_id
), leagues AS (
 SELECT player_id,array_agg(league ORDER BY first_order) names FROM (
   SELECT player_id,league,min(source_order) first_order FROM source WHERE league IS NOT NULL AND league<>'' GROUP BY player_id,league
 ) l GROUP BY player_id
), teams AS (
 SELECT player_id,array_agg(team ORDER BY first_order) names FROM (
   SELECT player_id,team,min(source_order) first_order FROM played WHERE team IS NOT NULL AND team<>'' GROUP BY player_id,team
 ) t GROUP BY player_id
), position_totals AS (
 SELECT player_id,role_code,CASE WHEN role_code IN('AM','A') THEN 'O' ELSE role_code END role_group,
 sum(minutes) minutes,min(source_order) first_order FROM played WHERE role_code IS NOT NULL GROUP BY player_id,role_code
), group_totals AS (
 SELECT player_id,role_group,sum(minutes) minutes,min(first_order) first_order FROM position_totals GROUP BY player_id,role_group
), main_group AS (
 SELECT DISTINCT ON(player_id) * FROM group_totals ORDER BY player_id,minutes DESC,first_order
), main_role AS (
 SELECT DISTINCT ON(p.player_id) p.player_id,p.role_code FROM position_totals p JOIN main_group g USING(player_id,role_group)
 ORDER BY p.player_id,p.minutes DESC,p.first_order
), aggregates AS (
 SELECT p.player_id,count(*)::int matches,sum(p.minutes) total_minutes,
 count(*) FILTER(WHERE p.starter IS TRUE)::int starts,count(*) FILTER(WHERE p.starter IS NOT NULL)::int known_starts,
 ${seasonGradeSql(`sum(p.minutes*p.grade_z) FILTER(WHERE ${GRADED("p")})`, `sum(p.minutes) FILTER(WHERE ${GRADED("p")})`)} grade,
 count(*) FILTER(WHERE ${GRADED("p")})::int grade_count,
 array_agg(DISTINCT p.team_id) FILTER(WHERE p.team_id IS NOT NULL) internal_team_ids,
 array_agg(DISTINCT p.league_id) FILTER(WHERE p.league_id IS NOT NULL) league_ids${earlyAggregates ? `,\n${earlyAggregates}` : ""}
 FROM played p GROUP BY p.player_id
), averages AS (
 SELECT i.player_id internal_id,api.public_id('player',i.player_id) player_id,
 coalesce(nullif(l.name,''),nullif(i.name,''),'Joueur') name,coalesce(l.image_url,i.image_url) image_url,
 coalesce(t.names,CASE WHEN i.team IS NOT NULL AND i.team<>'' THEN ARRAY[i.team] ELSE '{}'::text[] END) teams,
 coalesce(le.names,'{}'::text[]) leagues,coalesce(r.role_code,${positionLineSql("i.position_number")}) role_code,
 coalesce(a.matches,0) matches,CASE WHEN a.matches>0 THEN a.total_minutes/a.matches WHEN u.amount>0 THEN NULL ELSE 0 END minutes,
 coalesce(a.total_minutes,0) total_minutes,coalesce(a.starts,0) starts,coalesce(a.known_starts,0) known_starts,
 coalesce(u.amount,0) unknown_minutes,a.grade,coalesce(a.grade_count,0) grade_count,
 coalesce(a.internal_team_ids,'{}'::int[]) internal_team_ids,coalesce(a.league_ids,'{}'::text[]) league_ids,
 al.search_aliases${scored ? ",coalesce(lv.score,pp.score) vega_score" : ""}${earlyProfile ? `,\n${earlyProfile}` : ""}
 FROM identities i LEFT JOIN aggregates a USING(player_id) LEFT JOIN latest l USING(player_id)
 LEFT JOIN unknown u USING(player_id) LEFT JOIN teams t USING(player_id) LEFT JOIN leagues le USING(player_id)
 LEFT JOIN main_role r USING(player_id) LEFT JOIN api.player_search_aliases al ON al.player_id=i.player_id${
   scored ? playerScoreJoinSql(`${bindValue(values, editions.seasonId)}::smallint`, "i.player_id") : ""
 }
), filtered AS MATERIALIZED (SELECT d.* FROM averages d WHERE ${thresholds}${teamThreshold}),
${pageSql(filters, order, limit, offset)},
page_metrics AS (
 SELECT p.player_id,${countProjectionFor(PLAYER_COUNT_METRICS, decimal)},${ratioProjection},${finishing}
 FROM api.player_appearances p
 -- The played rows of the page's players: the same filters as source, minutes > 0
 -- (re-applied rather than joined to the played CTE; the page's players are given as
 -- one array, an index condition on the player).
 WHERE ${appearanceWhere(filters, params, values, editions, "p")} AND p.minutes>0 AND p.player_id=ANY(ARRAY(SELECT internal_id FROM page))
 GROUP BY p.player_id
), page_records AS (
 SELECT p.result_order,${recordSql(`json_build_object(
     'team_ids',coalesce((SELECT jsonb_agg(api.public_id('team',x) ORDER BY api.public_id('team',x)) FROM unnest(p.internal_team_ids) x),'[]'::jsonb),
     'identity',(SELECT ${identityJson("i")} FROM identities i WHERE i.player_id=p.internal_id),
     'latest',(SELECT ${identityJson("l")} FROM latest l WHERE l.player_id=p.internal_id))`, averages)} AS record
 FROM page p LEFT JOIN page_metrics a ON a.player_id=p.internal_id${averages}
)
SELECT publication.*,(SELECT count(*)::int FROM filtered) total,
 coalesce((SELECT json_agg(p.record ORDER BY p.result_order) FROM page_records p),'[]'::json) players,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.public_id,'name',t.name,'imageUrl',t.image_url) ORDER BY t.public_id)
   FROM api.team_keys t WHERE t.team_id IN(SELECT unnest(internal_team_ids) FROM page)),'[]'::jsonb) teams${
   includePower ? inlinePlayerPowerSql(bindValue(values, editions.seasonId)) : ""
 }
FROM publication`;
  return { sql, values };
}

// The sums of api.player_list_editions (060) for the rows `f` of one player and edition:
// a metric over his played matches that give it, how many do, and their minutes.
// Live and projected scans can visit the same matches in different orders.
// Keep fractional sums decimal through both GROUP BY stages. rollupCounts
// converts the final value to float8 once, before the existing comparisons.
const listCounts = (keys, decimal) =>
  keys.flatMap((key) => {
    const column = `f.${snake(key)}`,
      valid = `f.minutes>0 AND ${finiteSql(column)}`;
    return [
      `sum(${column}${decimal && fractionalMetrics.has(key) ? "::numeric" : ""}) FILTER(WHERE ${valid}) ${snake(key)}_sum`,
      `count(*) FILTER(WHERE ${valid})::int ${snake(key)}_count`,
      `sum(f.minutes) FILTER(WHERE ${valid}) ${snake(key)}_minutes`,
    ];
  });
const listRatios = (keys) =>
  keys.flatMap((key) => {
    const ratio = ratioDefinitions[key],
      on = (text) => text.replaceAll("p.", "f."),
      valid = `f.minutes>0 AND ${on(ratio.valid)}`;
    return [
      `sum(${on(ratio.numerator)}) FILTER(WHERE ${valid}) ${snake(key)}_numerator`,
      `sum(${on(ratio.denominator)}) FILTER(WHERE ${valid}) ${snake(key)}_denominator`,
      `count(*) FILTER(WHERE ${valid})::int ${snake(key)}_count`,
      `sum(f.minutes) FILTER(WHERE ${valid}) ${snake(key)}_minutes`,
    ];
  });
// A date or a kick-off that is not known comes last.
const LAST = "9223372036854775807";

// LIMIT is applied after eligibility. Even a small directory page can span
// many leagues. Keep the existing single-edition plan for narrow windows.
// A venue, a result or a role reads as many appearances as a period, and no league named is every competition.
// A text is compared with every player of the selection, one league's too.
const broadPeriod = filters => filters.whole || Boolean(filters.q) || filters.scope.leagueIds === null || filters.scope.leagueIds.length > 1;

// The orders a player's matches, minutes, grade and score suffice for: no other statistic is read for everyone.
const PLAIN_ORDERS = new Set(["", "name", "matches", "minutes", "score", "grade"]);

// Most of the season's matches: every competition, over two months or more. A bound not given is the season's own.
const WIDE_DAYS = 60;
const widePeriod = (filters, seasonId) => filters.scope.leagueIds === null
  && Date.parse(filters.to || `${seasonId + 1}-06-30`) - Date.parse(filters.from || `${seasonId}-07-01`) > WIDE_DAYS * 86_400_000;

// The readiness marker covers an entire match, including a match with no
// appearances. Read it and the facts in one snapshot. A correction invalidates
// that match, so only missing or changed matches need the four live sources.
// Match dates, results, edition membership and bench coverage stay live.
//
// `wide`: most of the season's matches count. The planner cannot size a list of matches it has not read (it expects ten)
// and then hashes the season's appearances instead of its matches, on disk: a wide read names the season alone.
function datedAppearances(matches, season, wide) {
  const input = (view) => `(SELECT * FROM api.${view}
     WHERE season_id=${season} AND match_id=ANY(ARRAY(SELECT match_id FROM live_matches)))`;
  const metrics = PLAYER_COUNT_METRICS.map(snake).join(",");
  // The same blank-to-zero rules and real -> numeric -> float8 conversions as
  // api.player_appearances (196). A keeper blank depends on the lineup position.
  const zero = (name, alias = name) =>
    `coalesce(s.${name},CASE WHEN s.touches IS NOT NULL AND z.${name} THEN 0 END)::float8 AS ${alias}`;
  const expected = (name) =>
    `coalesce(s.${name},CASE WHEN s.touches IS NOT NULL AND z.${name} THEN 0::real END)::numeric::float8 AS ${name}`;
  // Every picked match is finished and of this season: said as constants, the reader's conditions on them cost nothing
  // and do not make the planner expect a handful of matches.
  const appearances = (source, on) => `SELECT ${season} AS season_id,m.competition_season_id,m.match_id,m.match_date AS date,m.kickoff_at,
   'finished'::text AS status,m.home_team_id,m.away_team_id,m.home_score,m.away_score,p.player_id,p.team_id,p.position_number,p.starter,
   CASE WHEN p.has_stats THEN p.minutes WHEN m.player_stats_coverage='ok' THEN 0 END minutes,
   p.grade_z,${metrics}
 FROM ${source} p JOIN picked_matches m ON m.match_id=p.match_id${on}`;
  return `picked_matches AS MATERIALIZED (
 SELECT m.season_id,m.competition_season_id,m.match_id,m.match_date,m.kickoff_at,m.status,
   m.home_team_id,m.away_team_id,m.home_score,m.away_score,m.player_stats_coverage,r.match_id IS NOT NULL AS ready
 FROM api.match_list m LEFT JOIN api.dated_player_ready r ON r.season_id=${season} AND r.match_id=m.match_id
 WHERE ${matches}
), live_matches AS MATERIALIZED (
 SELECT match_id FROM picked_matches WHERE NOT ready
), live_appearances AS MATERIALIZED (
 SELECT season_id,match_id,player_id,coalesce(s.team_id,l.team_id) team_id,coalesce(s.position_id,l.position_id) position_number,
   l.is_starter starter,s.player_id IS NOT NULL has_stats,s.minutes_played::float8 minutes,
   g.z::float8 grade_z,${zero("goals")},${zero("assists")},${["xg","npxg","xgot","xa"].map(expected).join(",")},
   ${zero("total_shots","shots")},${zero("shots_on_target")},${zero("touches_opp_box","touches_box")},
   ${zero("chances_created")},${zero("big_chances_created")},${zero("passes_into_final_third","passes_final_third")},
   ${zero("dribbles_succeeded","dribbles")},s.touches::float8 touches,
   s.accurate_passes::float8 passes_accurate,s.accurate_passes_total::float8 passes_attempted,
   ${zero("duels_won")},${zero("duels_lost")},s.tackles::float8 tackles,s.interceptions::float8 interceptions,
   s.recoveries::float8 recoveries,s.clearances::float8 clearances,s.defensive_actions::float8 defensive_actions,
   ${zero("shot_blocks","blocks")},s.saves::float8 saves,
   coalesce(s.goals_prevented,CASE WHEN s.touches IS NOT NULL AND l.position_id=11 AND coalesce(s.saves,0)=0
     AND coalesce(s.goals_conceded,0)=0 AND z.goals_prevented THEN 0::real END)::numeric::float8 goals_prevented,
   s.fouls::float8 fouls,${zero("was_fouled")},${zero("dispossessed")}
 FROM ${input("dated_player_stats")} s
 FULL JOIN ${input("dated_player_lineups")} l USING(season_id,match_id,player_id)
 LEFT JOIN ${input("dated_player_grades")} g USING(season_id,match_id,player_id)
 LEFT JOIN ${input("dated_match_zeros")} z USING(season_id,match_id)
 WHERE season_id=${season} AND EXISTS(SELECT 1 FROM live_matches)
), dated_appearances AS NOT MATERIALIZED (
 ${appearances(`(SELECT season_id,match_id,player_id,team_id,position_number,starter,has_stats,minutes,grade_z,${metrics}
   FROM api.dated_player_facts WHERE season_id=${season}${
     wide ? "" : " AND match_id=ANY(ARRAY(SELECT match_id FROM picked_matches WHERE ready))"
   })`, " AND m.ready")}
 UNION ALL ${appearances("live_appearances", "")}
), `;
}

/**
 * The season's rows of a request that filters appearances, worked out from them in one
 * read: the columns of api.player_list_editions, _teams and _positions (060) that
 * playerRollupQuery reads, for the appearances the filters keep.
 *
 * The appearances are read once (facts). A player's most recent row of an edition, and
 * his most recent played one, are the smallest of his rows' keys (date, kick-off, match,
 * then the row's club and position): no sort. first_order is a row's key, oldest first,
 * where the calculator stores a rank: both only order a player's rows. Every metric is
 * summed for the page's players alone (after the page); the thresholds' and the order's
 * metrics for every player.
 *
 * The statement on the appearances (playerReadQuery) read them twice and sorted them
 * four times: 7 to 9 s for the home matches of every competition of 2026/2027 on
 * 11 November 2026 (239,000 rows), against the 8 s limit.
 */
// `early`: the thresholds read a text, a role or a club, so every player needs his latest rows, clubs and positions.
// Otherwise they are worked out after the page, from its players' appearances alone (page_facts).
// `roles`: a position alone is asked. It reads every player's minutes by position (role_positions), and nothing else early.
// `word`: one word is searched, among each player's clubs and competitions as his appearances are summed (list_players). One
// who played no minute of them (`unplayed`) has the club of his latest match (word_club).
// `search`: the players a text can match, by name or alias (`names`, a statement) or by a club or a competition of the
// appearances kept (matching_teams, matching_editions). The others' appearances are not read.
function appearanceRows(filters, params, values, editions, earlyCounts, earlyRatios, finishingRequired, onPage, early, { roles, word, search }) {
  const day = `(a.date-DATE '1970-01-01')::bigint`,
    kick = `coalesce((extract(epoch FROM a.kickoff_at)*1000000)::bigint,${LAST})`;
  // Most recent first: date DESC NULLS LAST, kick-off NULLS LAST, match.
  const recent = `ARRAY[coalesce(-f.day,${LAST}),f.kick,f.match_id::bigint,coalesce(f.team_id::bigint,-1),coalesce(f.position_number::bigint,-1)]`;
  const unpack = (key, prefix) => `x.${key}[3]::int ${prefix}_match_id,
   CASE WHEN x.${key}[1]<>${LAST} THEN DATE '1970-01-01'+(-x.${key}[1])::int END ${prefix}_date,nullif(x.${key}[2],${LAST}) ${prefix}_kickoff,
   nullif(x.${key}[4],-1)::int ${prefix}_team_id,nullif(x.${key}[5],-1)::int ${prefix}_position`;
  // The finishing gap's own support, by the names of api.player_list_editions (128).
  const finishing = finishingProjectionFor("f", { byEdition: true, decimal: true });
  const sums = [...listCounts(earlyCounts, true), ...listRatios(earlyRatios), ...(finishingRequired ? [finishing] : [])];
  // The projection is read twice, by index, rather than copied: 177,000 rows of forty columns go to disk at 4 MB.
  // A page's appearances are a few hundred rows: read the season's once for them, not once per detail. A whole
  // selection of a few leagues returns most of their players, so its details read the facts themselves. Over every
  // competition a page of it is 3,000 players of 35,000: their appearances are kept apart too.
  const wide = broadPeriod(filters) && widePeriod(filters, Number(editions.seasonId)), kept = !filters.whole || (wide && !early);
  const late = !early && kept, pageFacts = kept ? "page_facts" : "facts", own = (alias) => (kept ? "" : ` AND ${onPage(alias)}`);
  const keys = `min(${recent}) i,min(${recent}) FILTER(WHERE f.minutes>0) l`, unpacked = `${unpack("i", "identity")},${unpack("l", "latest")}`;
  const positions = (name, source) => `${name} AS MATERIALIZED (
 SELECT f.season_id,f.competition_season_id,f.player_id,f.position_number,sum(f.minutes) minutes,min(f.ord) first_order
 FROM ${source} f WHERE f.minutes>0 AND f.position_number IS NOT NULL
 GROUP BY f.season_id,f.competition_season_id,f.player_id,f.position_number
),
`;
  const teams = (source) => `list_teams AS MATERIALIZED (
 SELECT f.season_id,f.competition_season_id,f.player_id,f.team_id,min(f.ord) first_order
 FROM ${source} f WHERE f.minutes>0 AND f.team_id IS NOT NULL GROUP BY f.season_id,f.competition_season_id,f.player_id,f.team_id
), ${positions("list_positions", source)}`;
  // A date on matches alone does not constrain the stats, lineup or anti-join
  // inputs of player_appearances. Bind the match in both UNION ALL branches.
  // match_list includes archives and cups as well as native competitions.
  // The scope bounds the matches as a period does: without it one league's home matches read the whole season's.
  const season = `${bindValue(values, editions.seasonId)}::smallint`;
  const scoped = broadPeriod(filters);
  // The picked matches are already those of the period.
  const where = appearanceWhere(scoped ? { ...filters, from: null, to: null } : filters, params, values, editions);
  // The planner takes a date and a season for unrelated facts: from September, it expects 16 matches of 9,000. Over most
  // of a season, a CASE keeps half of them for it.
  const dated = (condition) => (wide ? `CASE WHEN ${condition} THEN TRUE ELSE FALSE END` : condition);
  const matches = `m.season_id=${season} AND m.status='finished'${
    filters.scope.leagueIds !== null ? ` AND m.competition_season_id=ANY(${bindValue(values, editions.ids)}::int[])` : ""
  }${filters.from ? ` AND ${dated(`m.match_date>=${bindValue(values, filters.from)}::date`)}` : ""}${
    filters.to ? ` AND ${dated(`m.match_date<=${bindValue(values, filters.to)}::date`)}` : ""
  }`;
  const dateScope = !scoped ? ` AND a.match_id=ANY(ARRAY(SELECT m.match_id FROM api.match_list m WHERE ${matches}))` : "";
  // The thresholds and the order read a player's sums, whatever his competitions: one row each, in memory. By
  // competition, there are twice as many rows, which go to disk; only the page shows them.
  const grouped = (source, by, columns) => `SELECT ${by},
   count(*) FILTER(WHERE f.minutes>0)::int matches,coalesce(sum(f.minutes) FILTER(WHERE f.minutes>0),0) total_minutes,
   count(*) FILTER(WHERE f.minutes IS NULL)::int unknown_matches,
   count(*) FILTER(WHERE f.minutes>0 AND f.starter IS TRUE)::int starts,
   count(*) FILTER(WHERE f.minutes>0 AND f.starter IS NOT NULL)::int known_starts,
   sum(f.minutes*f.grade_z) FILTER(WHERE ${GRADED("f")}) grade_zm,
   coalesce(sum(f.minutes) FILTER(WHERE ${GRADED("f")}),0)::int grade_minutes,
   count(*) FILTER(WHERE ${GRADED("f")})::int grade_count,
   ${columns.join(",") || "0 no_sum"}
   FROM ${source} f GROUP BY ${by}`;
  // Clubs asked: their players are found first, from the index, then read alone.
  const clubs = scoped && filters.teamIds.length > 0;
  const found = clubs ? `found AS MATERIALIZED (
 SELECT DISTINCT a.player_id FROM dated_appearances a
 WHERE a.minutes>0 AND a.team_id=ANY(ARRAY(SELECT api.internal_id('team',t) FROM unnest(${bindValue(values, filters.teamIds)}::text[]) t)) AND ${where}
), ` : search ? `found AS MATERIALIZED (
 ${search.names}
 UNION SELECT a.player_id FROM dated_appearances a
 WHERE (EXISTS(SELECT 1 FROM matching_teams) OR EXISTS(SELECT 1 FROM matching_editions))
   AND (a.team_id IN(SELECT team_id FROM matching_teams) OR a.competition_season_id IN(SELECT competition_season_id FROM matching_editions))
   AND ${where}
), ` : "";
  const before = `${scoped ? datedAppearances(matches, season, wide) : ""}${found}facts AS ${scoped && late ? "NOT MATERIALIZED" : "MATERIALIZED"} (
 SELECT a.season_id,a.competition_season_id,a.match_id,a.player_id,a.team_id,a.position_number,a.starter,a.minutes,a.grade_z,
 ${PLAYER_COUNT_METRICS.map((key) => `a.${snake(key)}`).join(",")},
 a.date,${day} AS day,${kick} AS kick,ARRAY[coalesce(${day},${LAST}),${kick},a.match_id::bigint] AS ord
 FROM ${scoped ? "dated_appearances" : "api.player_appearances"} a WHERE ${where}${dateScope}${clubs || search ? " AND a.player_id=ANY(ARRAY(SELECT player_id FROM found))" : ""}
), ${late ? `list_players AS (
 ${grouped("facts", "f.season_id,f.player_id", [...sums, ...(word ? [`coalesce(bool_or((f.minutes>0 AND f.team_id IN(SELECT team_id FROM matching_teams))
     OR f.competition_season_id IN(SELECT competition_season_id FROM matching_editions)),FALSE) word`] : []),
     ...(word?.unplayed ? ["coalesce(bool_or(f.minutes>0 AND f.team_id IN(SELECT team_id FROM api.team_keys WHERE name<>'')),FALSE) club"] : [])])}
),
${roles ? positions("role_positions", "facts") : ""}${word?.unplayed ? `word_club AS MATERIALIZED (
 SELECT player_id FROM (
   SELECT DISTINCT ON(f.player_id) f.player_id,f.team_id FROM facts f JOIN editions e ON e.competition_season_id=f.competition_season_id
   WHERE EXISTS(SELECT 1 FROM matching_teams) AND f.player_id=ANY(ARRAY(SELECT player_id FROM list_players WHERE NOT club AND NOT word))
   ORDER BY f.player_id,f.date DESC NULLS LAST,e.league_id,f.kick,f.match_id,f.team_id NULLS FIRST
 ) latest WHERE team_id IN(SELECT team_id FROM matching_teams)
),
` : ""}` : `list_editions AS MATERIALIZED (
 SELECT x.*,${unpacked} FROM (${grouped("facts", "f.season_id,f.competition_season_id,f.player_id", [keys, ...sums])}) x
),
${teams("facts")}`}`;
  const afterPage = `${!kept ? "" : `page_facts AS MATERIALIZED (SELECT f.* FROM facts f WHERE ${onPage("f")}),
`}${late ? `list_editions AS MATERIALIZED (
 SELECT x.*,${unpacked} FROM (${grouped("page_facts", "f.season_id,f.competition_season_id,f.player_id", [keys, ...sums])}) x
),
${teams("page_facts")}` : ""}`;
  // The page already has all its scoped facts. Sum across editions directly,
  // keeping numeric and integer accumulators in separate, bounded hash tables.
  // A single wide aggregate for 3,000 players spills at 4 MB work_mem.
  const pageTotals = columns => `SELECT p.player_id,${columns}
   FROM ${pageFacts} p WHERE p.minutes>0${own("p")} GROUP BY p.player_id`;
  const totals = `SELECT * FROM (
   ${pageTotals(countProjectionFor(integerMetrics) + "," + ratioProjection)}
 ) counts JOIN (
   ${pageTotals(countProjectionFor([...fractionalMetrics], true) + "," + finishingProjectionFor("p", { decimal: true }))}
 ) fractions USING(player_id)`;
  return { before, afterPage, totals, late, pageFacts };
}

/** A request the season's rows answer: no filter on which appearances count. */
export const supportsPlayerRollup = (filters) =>
  filters.match === "all" && !filters.from && !filters.to && filters.role === "all" && filters.venue === "all" && filters.result === "all";

/**
 * What a field can look like for the text to be found in a player's: his fields are joined by a space, his clubs and his
 * competitions by " · ". No word crosses two fields, so one of them holds the longest word. That field holds the whole
 * text; or it ends where the text goes on, starts where the text already runs, or both. A word that everyone has then
 * keeps nobody by itself. Texts of many words are left to their longest one.
 */
function fieldPatterns(text) {
  const words = [...text.matchAll(/[^ ·]+/g)];
  if (!words.length) return [];
  const longest = words.reduce((kept, word) => (word[0].length > kept[0].length ? word : kept)), start = longest.index, end = start + longest[0].length;
  if (words.length > 6) return [`%${longest[0]}%`];
  const spaces = [...text.matchAll(/ /g)].map((space) => space.index), before = spaces.filter((i) => i < start).map((i) => i + 1), after = spaces.filter((i) => i >= end);
  return [`%${text}%`, ...after.map((i) => `%${text.slice(0, i)}`), ...before.map((i) => `${text.slice(i)}%`), ...before.flatMap((i) => after.map((j) => text.slice(i, j)))];
}
const namedLike = (patterns, named = "") => `SELECT player_id FROM api.player_keys WHERE search_key LIKE ANY(${patterns}) OR ('joueur' LIKE ANY(${patterns}) AND (name IS NULL OR name=''))
 UNION ALL SELECT player_id FROM api.player_search_aliases WHERE ${foldSql("search_aliases")} LIKE ANY(${patterns})${named && `
 UNION ALL SELECT unnest(${named}::int[])`}`;

/**
 * A text searched in the leagues chosen, on the season's rows: planned without nested loops too. After the thresholds the planner can
 * expect one player, and then works everybody's clubs and competitions out again for each one kept (109 times those of 348 players in one
 * league: 10 s; three leagues: over 25 s). A search that finds its players first reads theirs alone (foundFirst).
 */
const hashedRollup = (filters) => Boolean(filters.q) && !foundFirst(filters);

/**
 * Whether the season's rows are searched by finding the players first (searchCtes): always over every competition. In chosen ones,
 * for one word of three letters, which the indexes of the names answer and whose players need no text built, from this many of them
 * (the directory opens on eleven): below, the texts of a few leagues' players cost less than everyone's names. Several words
 * can each have a whole league: their texts are compared, and those clubs are not to be worked out once per player. Nor are the
 * positions, when one is asked: "liga" in eleven leagues, a position and the score took 6.5 s that way, 0.13 s this one.
 */
const FOUND_FIRST_LEAGUES = 4;
const foundFirst = (filters) => filters.scope.leagueIds === null
  || (filters.scope.leagueIds.length >= FOUND_FIRST_LEAGUES && !filters.whole && !filters.teamIds.length && !filters.positions.length && !filters.groups.length
    && /^[^ ·\\%_]{3,}$/u.test(likeText(filters.q)));

/**
 * The read on the season's rows (one per player and edition, kept by the calculator):
 * the same response as playerReadQuery for a request that filters no appearance.
 *
 * Every player of the scope gets only what the thresholds and the order need: his
 * sums, his name, and his role or his clubs and leagues when a position or a text is
 * asked. The rest (identity, latest match, clubs, leagues, role, every metric) is read
 * after LIMIT, for the page's players alone.
 *
 * The appearance read orders a player's rows by league, date, kick-off and match. The
 * season's rows keep that order inside an edition (first_order, the identity and latest
 * rows); across editions the league id decides, as there: a league has one edition in
 * a season.
 */
export function playerRollupQuery(filters, params, editions, { fromAppearances = false, includePower = false } = {}) {
  const values = [],
    publication = playerPublication(filters.scope, values, params, editions);
  const scope = (alias) => idScopeWhere(alias, filters.scope, editions, values);
  // The season's rows: the calculator's tables, or the same rows worked out from the
  // appearances a request filters (appearanceRows).
  const rows = fromAppearances
    ? { editions: "list_editions", teams: "list_teams", positions: "list_positions" }
    : { editions: "api.player_list_editions", teams: "api.player_list_teams", positions: "api.player_list_positions" };
  // One word lies in one field: no player's whole text is needed to find him, only a yes or no as his appearances are
  // summed, whether two players have it or everyone (one or two letters, sent as soon as the reader stops typing). When
  // the order or a threshold reads other statistics, a longer word finds its players first: theirs alone are read.
  const seasonal = fromAppearances && !filters.teamIds.length
    && (!(filters.whole || filters.positions.length || filters.groups.length) || widePeriod(filters, Number(editions.seasonId)));
  const singleWord = !filters.whole && /^[^ ·]+$/.test(likeText(filters.q));
  // On the season's rows of many competitions, the candidates of one word are exactly the players who have it (searchCtes).
  const wordRows = singleWord && !fromAppearances && foundFirst(filters) && !filters.teamIds.length;
  const oneWord = singleWord && seasonal
    && ([...filters.q].length <= 2 || (!filters.conditions.length && PLAIN_ORDERS.has(filters.sort) && PLAIN_ORDERS.has(filters.ranking)));
  const { finishingRequired, earlyCounts, earlyRatios, earlyProfile, averages, thresholds, sumThresholds, numberOrder, leading, order, limit, offset } = playerSelection(
    // The minutes of the season's rows are compared once, as they are summed (earlyHaving).
    { ...filters, ...(oneWord || wordRows ? { q: "" } : {}), ...(fromAppearances ? {} : { minutes: 0, minTotalMinutes: 0 }) },
    values,
    "d.sort_name",
  );
  const generation = params.has("generation")
    ? ` AND EXISTS(SELECT 1 FROM publication WHERE generation=${bindValue(values, params.get("generation"))})`
    : "";
  const earlyAggregates = [rollupCounts(earlyCounts), rollupRatios(earlyRatios), finishingRequired ? rollupFinishing : ""].filter(Boolean).join(",\n");
  // The Agonetic score of the season, read for ranking, sorting or filtering (smin) by it.
  const scored = filters.ranking === "score" || filters.sort === "score" || filters.minScore !== null;
  // The season grade is of another table: where nothing compares it, only the page's players have theirs read.
  const lateGrade = !fromAppearances && filters.grade === null && (filters.ranking || filters.sort) !== "grade";
  // What the thresholds read beyond the sums; everything else waits for the page.
  const needsRole = filters.positions.length > 0 || filters.groups.length > 0,
    needsText = Boolean(filters.q) && !oneWord && !wordRows;
  // A page ordered by a number needs names, public ids and photos for ties alone: they are read for the players
  // that can be on it, not for every player of the scope (40,000 for every competition of 2026/2027).
  const lateNames = Boolean(numberOrder) && !filters.whole && !(filters.profiles && fromAppearances) && !needsText;
  const playerFields = `k.public_id player_id,coalesce(nullif(k.name,''),'Joueur') name,k.name raw_name,k.image_url,
 CASE WHEN k.name IS NULL OR k.name='' THEN 'joueur' ELSE k.search_name END sort_name`;
  // This statement is planned without nested loops: joined to it, the names, clubs and scores are read whole (37,000
  // scores and 129,000 photos for twenty players). A page asks for its own by id (257), in a plan of their own.
  const hashed = !fromAppearances && hashedRollup(filters);
  const byId = (fromAppearances && !filters.whole) || hashed;
  // `rowClubs`: the clubs of the season's rows. A hashed statement would read every club once per player of the page: those of the scope are
  // kept apart.
  const rowClubs = hashed ? "scope_clubs" : "api.team_keys", teamKeys = fromAppearances ? "page_clubs" : rowClubs;
  // api.player_keys leaves merged players out, and every listed player exists (foreign keys): the same total.
  const unmerged = lateNames ? "\n   AND NOT EXISTS(SELECT 1 FROM api.merged_players g WHERE g.player_id=d.internal_id)" : "";
  // Every earlier row, for the absolute result_order, and every player tied with the page's last one. Only then the
  // names, the full order and the actual offset. The ids alone are sorted: whole rows would go to disk.
  // A word of three letters or more is expected to have few players (searchCtes): a join would compare every tied player with
  // every player found, 38,000 by 27,000 for "ligue" by fewest goals. IS TRUE keeps the list a hashed one, never a join.
  // A deep page too: with a position and a grade the planner expects 3 players, and compared 10,000 by 8,000 (page 400, 6 to 12 s).
  const longWord = wordRows && [...filters.q].length > 2, deepPage = filters.offset + filters.limit > 500;
  const prefixRows = longWord || deepPage
    ? "(SELECT f.* FROM filtered f WHERE (f.internal_id IN(SELECT internal_id FROM page_prefix)) IS TRUE) d"
    : "page_prefix x JOIN filtered d ON d.internal_id=x.internal_id";
  // Rounding a number costs more than reading it, and every player of every competition had his rounded to find twenty:
  // only those who reach the page's last number, as it is stored, are. The margin is wider than any rounding.
  const reach = !fromAppearances && leading && !deepPage ? `d."${leading.column}"${leading.ascending ? "<=" : ">="}(SELECT cut FROM page_cut)${leading.ascending ? "+" : "-"}1e-6` : "";
  const pageCut = reach ? `page_cut AS MATERIALIZED (
 SELECT (SELECT c."${leading.column}" FROM filtered c WHERE c."${leading.column}" IS NOT NULL
   ORDER BY c."${leading.column}"${leading.ascending ? "" : " DESC"} OFFSET ${limit}::bigint+${offset}::bigint-1 LIMIT 1) cut
), ` : "";
  const pageCandidates = lateNames ? `${pageCut}page_prefix AS MATERIALIZED (
 SELECT d.internal_id FROM filtered d${reach ? ` WHERE ${reach} OR (SELECT cut FROM page_cut) IS NULL` : ""} ORDER BY ${numberOrder}
 FETCH FIRST (${limit}::bigint+${offset}::bigint) ROWS WITH TIES
), page_candidates AS (
 SELECT d.*, ${playerFields}
 FROM ${prefixRows} JOIN ${
   // The pages before this one are read too: past some depth, one read of the whole table costs less.
   byId && !deepPage ? "api.player_keys_of(ARRAY(SELECT internal_id FROM page_prefix))" : "api.player_keys"} k ON k.player_id=d.internal_id
), ` : "";
  // Push minute thresholds into aggregates HAVING and restrict early identities/roles/names CTEs to
  // surviving players whenever minTotalMinutes, minutes, or teamIds narrows the candidate pool.
  // The season's rows count whole minutes and matches: against a whole number, they are compared as they are. A quotient of
  // two of them is never within a rounding of a whole number it does not reach.
  const earlyHaving = [], whole = (value) => !fromAppearances && Number.isInteger(value);
  if (filters.minTotalMinutes)
    earlyHaving.push(
      whole(filters.minTotalMinutes)
        ? `sum(r.total_minutes)>=${bindValue(values, filters.minTotalMinutes)}::bigint`
        : `${comparisonNumberSql("sum(r.total_minutes)::float8")}>=${comparisonNumberSql(bindValue(values, filters.minTotalMinutes))}`,
    );
  if (filters.minutes)
    earlyHaving.push(
      whole(filters.minutes)
        ? `sum(r.matches)>0 AND sum(r.total_minutes)>=${bindValue(values, filters.minutes)}::bigint*sum(r.matches)`
        : `sum(r.matches)::int>0 AND ${comparisonNumberSql("sum(r.total_minutes)::float8/nullif(sum(r.matches)::int,0)")}>=${comparisonNumberSql(bindValue(values, filters.minutes))}`,
    );
  // Which players a text can match, from their fields one by one (fieldPatterns), every possible fallback identity team
  // included; the original full-document predicate makes the final decision.
  // For a few selected leagues, keep using the edition index first (foundFirst). A global name
  // lookup would then read unrelated profiles even on a four-player request.
  // Appearances have no such index: the players are found first whatever the leagues.
  const patterns = filters.q && (fromAppearances || foundFirst(filters)) ? fieldPatterns(likeText(filters.q)) : [];
  const needle = patterns.length ? `${bindValue(values, patterns)}::text[]` : null;
  // The statement on the appearances finds the players of the clubs asked instead (appearanceRows, found): PostgreSQL refuses a value
  // that is sent and not written.
  const named = needle && filters.named?.length && !(fromAppearances && filters.teamIds.length) ? bindValue(values, filters.named) : "";
  const restrictEarlyDetails = earlyHaving.length > 0 || Boolean(filters.teamIds?.length) || Boolean(needle);
  // The appearances read are already those of the players a text can match (found).
  const narrowed = Boolean(needle) && fromAppearances && !oneWord;
  const earlyAggFilter = (alias) => narrowed && !earlyHaving.length && !filters.teamIds.length ? ""
    : needle && !fromAppearances
    ? ` AND ${alias}.player_id=ANY(ARRAY(SELECT player_id FROM aggregates))`
    : restrictEarlyDetails ? ` AND ${alias}.player_id IN(SELECT player_id FROM aggregates)` : "";
  // Whole dated comparisons can return 3,000 players. Let PostgreSQL hash the
  // page once per semi-join instead of scanning an array for each fact row.
  // Keep the index-friendly array probes on rollups and ordinary pages.
  const hashPage = fromAppearances && broadPeriod(filters);
  const onPage = (alias) => hashPage && filters.whole
    ? `${alias}.player_id IN (SELECT internal_id FROM page)`
    : `${alias}.player_id=ANY(ARRAY(SELECT internal_id FROM page))`;
  const paged = (alias, early) => (early ? earlyAggFilter(alias) : ` AND ${onPage(alias)}`);
  const edition = (alias) => `JOIN editions e ON e.competition_season_id=${alias}.competition_season_id`;
  // The most recent row of the player (prefix identity), or the most recent played one
  // (prefix latest, where he played): one candidate per edition, the first is kept.
  // Late calls read from page_editions (materialized once after LIMIT, PERF-API-2).
  const recent = (name, prefix, early) =>
    early
      ? `${name} AS (
 SELECT DISTINCT ON(r.player_id) r.player_id,r.${prefix}_match_id match_id,r.${prefix}_date date,r.${prefix}_team_id team_id,
 e.league_id,e.league,r.${prefix}_position position_number
 FROM ${rows.editions} r ${edition("r")}
 WHERE ${scope("r")}${earlyAggFilter("r")}${prefix === "latest" ? " AND r.matches>0" : ""}
 ORDER BY r.player_id,r.${prefix}_date DESC NULLS LAST,e.league_id,r.${prefix}_kickoff NULLS LAST,r.${prefix}_match_id
)`
      : `${name} AS (
 SELECT DISTINCT ON(r.player_id) r.player_id,r.${prefix}_match_id match_id,r.${prefix}_date date,r.${prefix}_team_id team_id,
 r.league_id,r.league,r.${prefix}_position position_number
 FROM page_editions r
 ${prefix === "latest" ? "WHERE r.matches>0" : ""}
 ORDER BY r.player_id,r.${prefix}_date DESC NULLS LAST,r.league_id,r.${prefix}_kickoff NULLS LAST,r.${prefix}_match_id
)`;
  // Sort-free HashAggregate tie-breaking (PERF-API-2): avoids global WindowAgg sort across all team/position rows.
  // Uses jsonb_agg(...)->0 so both integer first_order (table) and bigint[] first_order (fromAppearances) compare numerically.
  const teamNames = (early) => `team_names AS (
 SELECT player_id,array_agg(name ORDER BY first_league,first_ord) names FROM (
   SELECT r.player_id,t.name,
     (array_agg(e.league_id ORDER BY e.league_id,r.first_order))[1] first_league,
     (jsonb_agg(r.first_order ORDER BY e.league_id,r.first_order)->0) first_ord
   FROM ${early ? rows.teams : "page_teams"} r ${edition("r")}
   JOIN ${early ? rowClubs : teamKeys} t ON t.team_id=r.team_id
   WHERE ${early ? `${scope("r")}${earlyAggFilter("r")} AND ` : ""}t.name<>''
   GROUP BY r.player_id,t.name
 ) n GROUP BY player_id
)`;
  const leagueNames = (early) =>
    early
      ? `league_names AS (
 SELECT player_id,array_agg(league ORDER BY first_league) names FROM (
   SELECT r.player_id,e.league,min(e.league_id) first_league FROM ${rows.editions} r ${edition("r")}
   WHERE ${scope("r")}${earlyAggFilter("r")} AND e.league<>'' GROUP BY r.player_id,e.league
 ) l GROUP BY player_id
)`
      : `league_names AS (
 SELECT player_id,array_agg(league ORDER BY first_league) names FROM (
   SELECT r.player_id,r.league,min(r.league_id) first_league FROM page_editions r
   WHERE r.league<>'' GROUP BY r.player_id,r.league
 ) l GROUP BY player_id
)`;
  const roles = (early) =>
    fromAppearances
      ? `main_role AS (
 SELECT DISTINCT ON(player_id) player_id,role_code FROM (
   SELECT player_id,role_code,minutes,first_league,first_ord,
     sum(minutes) OVER g group_minutes,
     first_value(first_league) OVER g group_first_league,
     first_value(first_ord) OVER g group_first_ord
   FROM (
     SELECT r.player_id,r.role_code,CASE WHEN r.role_code IN('AM','A') THEN 'O' ELSE r.role_code END role_group,
       sum(r.minutes) minutes,
       (array_agg(e.league_id ORDER BY e.league_id,r.first_order))[1] first_league,
       (jsonb_agg(r.first_order ORDER BY e.league_id,r.first_order)->0) first_ord
     FROM (
       SELECT r.player_id,r.competition_season_id,${positionLineSql("r.position_number")} role_code,r.minutes,r.first_order
       FROM ${early && rolesAlone ? "role_positions" : rows.positions} r WHERE ${scope("r")}${paged("r", early)}
     ) r ${edition("r")}
     WHERE r.role_code IS NOT NULL GROUP BY r.player_id,r.role_code
   ) p
   WINDOW g AS (PARTITION BY player_id,role_group ORDER BY first_league,first_ord ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING)
 ) r
 ORDER BY player_id,group_minutes DESC,group_first_league,group_first_ord,minutes DESC,first_league,first_ord
)`
      : `main_role AS (
 SELECT DISTINCT ON(player_id) player_id,role_code FROM (
   SELECT player_id,role_code,minutes,first_key,
     sum(minutes) OVER g group_minutes,
     min(first_key) OVER g group_first_key
   FROM (
     SELECT r.player_id,r.role_code,CASE WHEN r.role_code IN('AM','A') THEN 'O' ELSE r.role_code END role_group,
       sum(r.minutes) minutes,
       min(ARRAY[e.league_id,lpad(r.first_order::text,10,'0')]) first_key
     FROM (
       SELECT r.player_id,r.competition_season_id,${positionLineSql("r.position_number")} role_code,r.minutes,r.first_order
       FROM ${rows.positions} r WHERE ${scope("r")}${paged("r", early)}
     ) r ${edition("r")}
     WHERE r.role_code IS NOT NULL GROUP BY r.player_id,r.role_code
   ) p
   WINDOW g AS (PARTITION BY player_id,role_group)
 ) r
 ORDER BY player_id,group_minutes DESC,group_first_key,minutes DESC,first_key
)`;
  // Each detail is read once: before the thresholds for every player when they need
  // it, after LIMIT for the page's players otherwise. On indexed rollups without a
  // text query, identities stay after LIMIT and only the rare NULL main_role falls back.
  // A position asked over most of a season reads the positions alone, from the index: twice that costs less than once
  // the whole rows, kept aside. A few leagues' appearances are read once, for everything.
  const rolesAlone = needsRole && seasonal && !needsText;
  const earlyIdentity = needsText || (needsRole && fromAppearances && !rolesAlone);
  const details = [
    [earlyIdentity, (early) => recent("identities", "identity", early)],
    [needsRole, roles],
    [needsText, teamNames],
    [needsText, leagueNames],
  ];
  const detailSql = (early) =>
    details
      .filter(([needed]) => needed === early)
      .map(([, build]) => `${build(early)},\n`)
      .join("");
  const roleSql = `coalesce(mr.role_code,${positionLineSql("i.position_number")})`;
  const earlyRoleSql = earlyIdentity ? roleSql : "coalesce(mr.role_code,ir.role_code)";
  // Without a known position in these matches, that of the latest one, whether he played it or not.
  const roleFallback = rolesAlone ? `role_fallback AS (
 SELECT DISTINCT ON(f.player_id) f.player_id,${positionLineSql("f.position_number")} role_code
 FROM facts f ${edition("f")}
 WHERE f.player_id=ANY(ARRAY(SELECT player_id FROM aggregates EXCEPT SELECT player_id FROM main_role))
 ORDER BY f.player_id,f.date DESC NULLS LAST,e.league_id,f.kick,f.match_id,f.team_id NULLS FIRST,f.position_number NULLS FIRST
),
` : "";
  const lazyRoleFallbackJoin = () =>
    rolesAlone ? "\n LEFT JOIN role_fallback ir ON ir.player_id=a.player_id"
    : needsRole && !earlyIdentity
      ? `\n LEFT JOIN LATERAL (
   SELECT ${positionLineSql("r.identity_position")} role_code
   FROM ${rows.editions} r ${edition("r")}
   WHERE mr.role_code IS NULL AND ${scope("r")} AND r.player_id=a.player_id
   ORDER BY r.identity_date DESC NULLS LAST,e.league_id,r.identity_kickoff NULLS LAST,r.identity_match_id LIMIT 1
 ) ir ON mr.role_code IS NULL`
      : "";
  const teamsSql = `coalesce(t.names,CASE WHEN it.name IS NOT NULL AND it.name<>'' THEN ARRAY[it.name] ELSE '{}'::text[] END)`;
  const leaguesSql = `coalesce(le.names,'{}'::text[])`;
  // Set-based join on api.match_keys (PERF-API-2): replaces 6,000 correlated subqueries on 3,000-profile reads.
  const identityJson = (alias, team, mk, playerNameExpr = "p.raw_name", imageUrlExpr = "p.image_url") =>
    `CASE WHEN ${alias}.player_id IS NULL THEN NULL ELSE json_build_object('id',${mk}.public_id||':'||p.player_id,
     'name',${playerNameExpr},'image_url',${imageUrlExpr},'date',${alias}.date,'team',${team}.name,'team_id',${team}.public_id,
     'league_id',${alias}.league_id,'league',${alias}.league,'position_number',${alias}.position_number) END`;
  const prefIdentityJson = (prefix, team, mk) =>
    `CASE WHEN ${prefix}_player_id IS NULL THEN NULL ELSE json_build_object('id',${mk}.public_id||':'||p.player_id,
     'name',p.raw_name,'image_url',p.image_url,'date',${prefix}_date,'team',${team}.name,'team_id',${team}.public_id,
     'league_id',${prefix}_league_id,'league',${prefix}_league,'position_number',${prefix}_position_number) END`;
  const worked = fromAppearances ? appearanceRows(filters, params, values, editions, earlyCounts, earlyRatios, finishingRequired, onPage,
    (needsRole && !rolesAlone) || needsText || filters.teamIds.length > 0,
    { roles: rolesAlone, word: oneWord && { unplayed: !filters.minutes }, search: narrowed ? { names: namedLike(needle, named) } : null }) : null;
  // For indexed rollup tables (!fromAppearances), probe player_list_{editions,teams,positions} per page player
  // via index-backed LEFT JOIN LATERAL (PERF-API-2): guarantees O(N log N) even when complex filters like
  // group=O cause the planner to underestimate `page` on whole=1 (3,000-36,000 rows), avoiding O(N^2) Nested Loops.
  // Joined to a hashed statement, the match keys are those of every season (4,400 blocks here, read twice): each of the page's is asked by
  // its id, by the same rule (066).
  const matchKey = (alias, id) => hashed ? `CROSS JOIN LATERAL (SELECT api.public_id('match',${id}) public_id) ${alias}`
    : `LEFT JOIN api.match_keys ${alias} ON ${alias}.match_id=${id}`;
  const lateIndexedSql = () => {
    const idPrefix = earlyIdentity ? "p.i" : "a.i";
    const teamExpr = needsText
      ? "p.teams"
      : `coalesce(ti.names,CASE WHEN it.name IS NOT NULL AND it.name<>'' THEN ARRAY[it.name] ELSE '{}'::text[] END)`;
    const leagueExpr = needsText ? "p.leagues" : `coalesce(a.leagues,'{}'::text[])`;
    const roleExpr = needsRole ? "p.role_code" : `coalesce(mr.role_code,${positionLineSql(`${idPrefix}_position_number`)})`;
    const lateRoleJoin = needsRole
      ? ""
      : `
 LEFT JOIN LATERAL (
   SELECT role_code FROM (
     SELECT role_code,minutes,first_key,
       sum(minutes) OVER g group_minutes,
       min(first_key) OVER g group_first_key
     FROM (
       SELECT r.role_code,CASE WHEN r.role_code IN('AM','A') THEN 'O' ELSE r.role_code END role_group,
         sum(r.minutes) minutes,
         min(ARRAY[e.league_id,lpad(r.first_order::text,10,'0')]) first_key
       FROM (
         SELECT r.competition_season_id,${positionLineSql("r.position_number")} role_code,r.minutes,r.first_order
         FROM api.player_list_positions r WHERE ${scope("r")} AND r.player_id=p.internal_id
       ) r ${edition("r")}
       WHERE r.role_code IS NOT NULL GROUP BY r.role_code
     ) pt
     WINDOW g AS (PARTITION BY role_group)
   ) r ORDER BY group_minutes DESC,group_first_key,minutes DESC,first_key LIMIT 1
 ) mr ON true`;
    return `page_records AS (
 SELECT p.result_order,
   ${recordSql(`json_build_object('image_url',p.image_url,'teams',${teamExpr},'leagues',${leagueExpr},'role_code',${roleExpr},
     'league_ids',coalesce(a.league_ids,'{}'::text[]),
     'team_ids',coalesce(ti.public_ids,'[]'::jsonb),
     'identity',${prefIdentityJson(idPrefix, "it", "imk")},'latest',${prefIdentityJson("a.l", "lt", "lmk")})`, averages)} AS record
 FROM page p
 LEFT JOIN LATERAL (
   WITH pe AS MATERIALIZED (
     SELECT r.*,e.league_id,e.league FROM api.player_list_editions r ${edition("r")}
     WHERE ${scope("r")} AND r.player_id=p.internal_id
   )
   SELECT m.*,
     l.player_id l_player_id,l.match_id l_match_id,l.date l_date,l.team_id l_team_id,l.league_id l_league_id,l.league l_league,l.position_number l_position_number${
       earlyIdentity
         ? ""
         : `,
     i.player_id i_player_id,i.match_id i_match_id,i.date i_date,i.team_id i_team_id,i.league_id i_league_id,i.league i_league,i.position_number i_position_number`
     }${
       needsText
         ? ""
         : `,
     coalesce((SELECT array_agg(x.league ORDER BY x.first_league) FROM (SELECT pe.league,min(pe.league_id) first_league FROM pe WHERE pe.league<>'' GROUP BY pe.league) x),'{}'::text[]) leagues`
     }
   FROM (
     SELECT ${lateGrade ? `${gradeSums("sum(r.grade_zm ORDER BY r.competition_season_id)")},` : ""}${rollupCounts(PLAYER_COUNT_METRICS)},${rollupRatios(Object.keys(ratioDefinitions))},${rollupFinishing},
       coalesce(array_agg(DISTINCT r.league_id) FILTER(WHERE r.matches>0),'{}'::text[]) league_ids
     FROM pe r
   ) m
   LEFT JOIN (
     SELECT pe.player_id,pe.latest_match_id match_id,pe.latest_date date,pe.latest_team_id team_id,pe.league_id,pe.league,pe.latest_position position_number
     FROM pe WHERE pe.matches>0
     ORDER BY pe.latest_date DESC NULLS LAST,pe.league_id,pe.latest_kickoff NULLS LAST,pe.latest_match_id LIMIT 1
   ) l ON true${
     earlyIdentity
       ? ""
       : `
   LEFT JOIN (
     SELECT pe.player_id,pe.identity_match_id match_id,pe.identity_date date,pe.identity_team_id team_id,pe.league_id,pe.league,pe.identity_position position_number
     FROM pe
     ORDER BY pe.identity_date DESC NULLS LAST,pe.league_id,pe.identity_kickoff NULLS LAST,pe.identity_match_id LIMIT 1
   ) i ON true`
   }
 ) a ON true
 LEFT JOIN LATERAL (
   WITH pt AS MATERIALIZED (
     SELECT r.team_id,e.league_id,r.first_order,tk.public_id,tk.name
     FROM api.player_list_teams r ${edition("r")} LEFT JOIN ${rowClubs} tk ON tk.team_id=r.team_id
     WHERE ${scope("r")} AND r.player_id=p.internal_id
   )
   SELECT coalesce(jsonb_agg(DISTINCT pt.public_id ORDER BY pt.public_id) FILTER(WHERE pt.public_id IS NOT NULL),'[]'::jsonb) public_ids${
       needsText
         ? ""
         : `,
     (SELECT array_agg(n.name ORDER BY n.first_league,n.first_ord) FROM (
       SELECT pt.name,
         (array_agg(pt.league_id ORDER BY pt.league_id,pt.first_order))[1] first_league,
         (jsonb_agg(pt.first_order ORDER BY pt.league_id,pt.first_order)->0) first_ord
       FROM pt WHERE pt.name IS NOT NULL AND pt.name<>'' GROUP BY pt.name
     ) n) names`
     }
   FROM pt
 ) ti ON true${lateRoleJoin}
 LEFT JOIN ${rowClubs} it ON it.team_id=${idPrefix}_team_id ${matchKey("imk", `${idPrefix}_match_id`)}
 LEFT JOIN ${rowClubs} lt ON lt.team_id=a.l_team_id ${matchKey("lmk", "a.l_match_id")}${averages}
)`;
  };
  // With nested loops disabled, joining match_keys twice can read every
  // season's matches and PitchAPI keys twice. Live appearances already join
  // an existing match. Resolve each distinct ID on the page just once, using
  // the same current-key / Agonetic fallback rule as match_keys.
  const matchKeys = hashPage ? "page_match_keys" : "api.match_keys";
  const pageMatchKeys = hashPage ? `page_match_keys AS MATERIALIZED (
 SELECT match_id,api.public_id('match',match_id) AS public_id
 FROM (
   SELECT i.match_id FROM identities i WHERE ${onPage("i")}
   UNION SELECT l.match_id FROM latest l
 ) matches WHERE match_id IS NOT NULL
), ` : "";
  // Every club of the page's appearances: the ones shown are among them.
  const lateAppearsSql = () => `${worked.afterPage}page_clubs AS MATERIALIZED (
 SELECT * FROM api.team_keys_of(ARRAY(SELECT DISTINCT team_id FROM ${worked.pageFacts} WHERE team_id IS NOT NULL))
),
page_editions AS MATERIALIZED (
 SELECT r.*,e.league_id,e.league FROM ${rows.editions} r ${edition("r")}
 WHERE ${scope("r")} AND ${onPage("r")}
),
page_teams AS MATERIALIZED (
 SELECT r.player_id,r.competition_season_id,r.team_id,r.first_order FROM ${rows.teams} r
 WHERE ${scope("r")} AND ${onPage("r")}
),
${detailSql(false)}${recent("latest", "latest", false)},
team_ids AS (
 SELECT r.player_id,array_agg(DISTINCT r.team_id) ids,
   coalesce(jsonb_agg(DISTINCT tk.public_id ORDER BY tk.public_id) FILTER(WHERE tk.public_id IS NOT NULL),'[]'::jsonb) public_ids
 FROM page_teams r LEFT JOIN ${teamKeys} tk ON tk.team_id=r.team_id
 GROUP BY r.player_id
), league_ids AS (
 SELECT r.player_id,array_agg(DISTINCT r.league_id) ids FROM page_editions r
 WHERE r.matches>0 GROUP BY r.player_id
), page_metrics AS (
 ${worked.totals}
), ${pageMatchKeys}page_records AS (
 SELECT p.result_order,${recordSql(`json_build_object('image_url',p.image_url,'teams',${needsText ? "p.teams" : teamsSql},'leagues',${needsText ? "p.leagues" : leaguesSql},'role_code',${needsRole ? "p.role_code" : roleSql},
     'league_ids',coalesce(li.ids,'{}'::text[]),
     'team_ids',coalesce(ti.public_ids,'[]'::jsonb),
     'identity',${identityJson("i", "it", "imk")},'latest',${identityJson("l", "lt", "lmk")})`, averages)} AS record
 FROM page p
 LEFT JOIN identities i ON i.player_id=p.internal_id LEFT JOIN ${teamKeys} it ON it.team_id=i.team_id LEFT JOIN ${matchKeys} imk ON imk.match_id=i.match_id
 LEFT JOIN latest l ON l.player_id=p.internal_id LEFT JOIN ${teamKeys} lt ON lt.team_id=l.team_id LEFT JOIN ${matchKeys} lmk ON lmk.match_id=l.match_id
 ${needsText ? "" : "LEFT JOIN team_names t ON t.player_id=p.internal_id LEFT JOIN league_names le ON le.player_id=p.internal_id"}
 ${needsRole ? "" : "LEFT JOIN main_role mr ON mr.player_id=p.internal_id"} LEFT JOIN team_ids ti ON ti.player_id=p.internal_id
 LEFT JOIN league_ids li ON li.player_id=p.internal_id LEFT JOIN page_metrics a ON a.player_id=p.internal_id${averages}
)`;
  // Early club-cohort restriction (GH #394 SP-7): restricts rollup aggregation to players
  // belonging to the requested teams (e.g. comparable-level clubs) before aggregating metrics.
  const teamFilterCte = filters.teamIds?.length
    ? `team_filter AS MATERIALIZED (
 SELECT DISTINCT r.player_id FROM ${rows.teams} r
 WHERE ${scope("r")} AND r.team_id=ANY(ARRAY(SELECT api.internal_id('team',t) FROM unnest(${bindValue(values, filters.teamIds)}::text[]) t))
),
`
    : "";
  const teamFilterWhere = filters.teamIds?.length ? " AND r.player_id IN(SELECT player_id FROM team_filter)" : "";
  const matchingTeams = needle ? `matching_teams AS MATERIALIZED (
 SELECT team_id FROM api.team_keys WHERE search_key LIKE ANY(${needle})
), ` : "";
  const matchingEditions = needle ? `SELECT competition_season_id FROM editions WHERE ${foldSql("league")} LIKE ANY(${needle})` : "";
  // The club of his latest match is in the text of a player who played for no named one. These players are found in the indexes, then
  // their rows alone are read (every row of the season was, 6,000 blocks), and only when a club has the text.
  const unplayedClub = () => `
 UNION ALL SELECT player_id FROM (
   SELECT DISTINCT ON(r.player_id) r.player_id,r.identity_team_id team_id FROM api.player_list_editions r ${edition("r")}
   WHERE EXISTS(SELECT 1 FROM matching_teams) AND ${scope("r")} AND r.player_id=ANY(ARRAY(
     SELECT i.player_id FROM api.player_list_editions i WHERE ${scope("i")}${filters.minutes ? " AND i.matches>0" : ""}
     EXCEPT SELECT c.player_id FROM api.player_list_teams c JOIN api.team_keys k ON k.team_id=c.team_id WHERE ${scope("c")} AND k.name<>''))
   ORDER BY r.player_id,r.identity_date DESC NULLS LAST,e.league_id,r.identity_kickoff NULLS LAST,r.identity_match_id
 ) latest WHERE team_id IN(SELECT team_id FROM matching_teams)`;
  const searchCtes = needle && !fromAppearances
    ? `${matchingTeams}candidates AS (
 ${namedLike(needle, named)}
 UNION ALL SELECT r.player_id FROM api.player_list_teams r
 WHERE ${scope("r")} AND r.team_id IN (SELECT team_id FROM matching_teams)
 UNION ALL SELECT r.player_id FROM api.player_list_editions r
 WHERE ${scope("r")} AND r.competition_season_id IN (${matchingEditions})${unplayedClub()}
),
`
    : "";
  const candidateFilter = oneWord ? ` AND (r.word OR r.player_id IN(SELECT player_id FROM word_names)${filters.minutes ? "" : " OR r.player_id IN(SELECT player_id FROM word_club)"})`
    // One or two letters: most of the season's players have them. An array says ten to the planner, which then reads them one by one.
    : searchCtes ? wordRows && !longWord ? " AND r.player_id IN(SELECT player_id FROM candidates)" : " AND r.player_id=ANY(ARRAY(SELECT DISTINCT player_id FROM candidates))" : "";
  const sums = `SELECT r.player_id,sum(r.matches)::int matches,sum(r.total_minutes)::float8 total_minutes,
 sum(r.unknown_matches)::int unknown_minutes,sum(r.starts)::int starts,sum(r.known_starts)::int known_starts${
   lateGrade ? "" : `,\n ${gradeSums("sum(r.grade_zm)")}`}${earlyAggregates ? `,\n${earlyAggregates}` : ""}`;
  // list_players has one row per player already: the same expressions, without their sums.
  const aggregates = worked?.late
    ? [sums, ` FROM list_players r WHERE TRUE${teamFilterWhere}${candidateFilter}${generation}`, ...earlyHaving.map((condition) => ` AND ${condition}`)].join("\n").replaceAll("sum(", "(")
    : `${sums}
 FROM ${rows.editions} r WHERE ${scope("r")}${teamFilterWhere}${candidateFilter}${generation}
 GROUP BY r.player_id${earlyHaving.length ? `\n HAVING ${earlyHaving.join(" AND ")}` : ""}`;
  const sql = `/*vega:v2:players:${fromAppearances ? "appearances" : "rollup"}*/
WITH publication AS MATERIALIZED (${publication}),
editions AS MATERIALIZED (
 SELECT e.competition_season_id,e.league_id,e.league FROM api.edition_keys e WHERE ${scope("e")}
), ${hashed ? `scope_clubs AS MATERIALIZED (
 SELECT * FROM api.team_keys_of(ARRAY(SELECT r.team_id FROM api.player_list_teams r WHERE ${scope("r")}
   UNION SELECT r.identity_team_id FROM api.player_list_editions r WHERE ${scope("r")}
   UNION SELECT r.latest_team_id FROM api.player_list_editions r WHERE ${scope("r")}))
), ` : ""}${needle && fromAppearances ? `${matchingTeams}matching_editions AS MATERIALIZED (${matchingEditions}), ` : ""}${oneWord ? `word_names AS MATERIALIZED (${namedLike(needle)}), ` : ""}${worked ? worked.before : ""}${teamFilterCte}${searchCtes}aggregates AS${restrictEarlyDetails && (fromAppearances || needsRole || needsText || needle) ? " MATERIALIZED" : ""} (
 ${aggregates}
),
${detailSql(true)}${roleFallback}averages AS (
 SELECT a.player_id internal_id,${lateNames ? "" : `${playerFields},`}
 a.matches,CASE WHEN a.matches>0 THEN a.total_minutes/a.matches WHEN a.unknown_minutes>0 THEN NULL ELSE 0 END minutes,
 a.total_minutes,a.starts,a.known_starts,a.unknown_minutes${lateGrade ? "" : ",a.grade,a.grade_count"}${scored ? ",coalesce(lv.score,pp.score) vega_score" : ""}${
   earlyIdentity && !fromAppearances
     ? ",\n i.player_id i_player_id,i.match_id i_match_id,i.date i_date,i.team_id i_team_id,i.league_id i_league_id,i.league i_league,i.position_number i_position_number"
     : ""
 }${needsRole ? `,\n ${earlyRoleSql} role_code` : ""}${
   needsText ? `,\n ${teamsSql} teams,${leaguesSql} leagues,al.search_aliases` : ""
 }${earlyProfile ? `,\n${earlyProfile}` : ""}
 FROM aggregates a${
   needsRole ? "\n LEFT JOIN main_role mr ON mr.player_id=a.player_id" : ""
 }${lazyRoleFallbackJoin()}
 ${lateNames ? "" : `JOIN ${narrowed || hashed ? `api.player_keys_of(ARRAY(SELECT a.player_id FROM aggregates a${sumThresholds.length ? ` WHERE ${sumThresholds.join(" AND ")}` : ""}))` : "api.player_keys"} k ON k.player_id=a.player_id`}${
   scored
     ? (!fromAppearances && filters.scope.leagueIds === null ? everyScoreJoinSql : playerScoreJoinSql)(`${bindValue(values, editions.seasonId)}::smallint`, "a.player_id")
     : ""
 }${
   earlyIdentity ? "\n LEFT JOIN identities i ON i.player_id=a.player_id" : ""
 }${
   needsText
     ? `\n LEFT JOIN ${rowClubs} it ON it.team_id=i.team_id LEFT JOIN team_names t ON t.player_id=a.player_id
 LEFT JOIN league_names le ON le.player_id=a.player_id LEFT JOIN api.player_search_aliases al ON al.player_id=a.player_id`
     : ""
 }
), filtered AS MATERIALIZED (SELECT d.* FROM averages d WHERE ${thresholds}${unmerged}),
${pageCandidates}${pageSql(filters, order, limit, offset, lateNames ? "page_candidates" : "filtered")},
${fromAppearances ? lateAppearsSql() : lateIndexedSql()}
SELECT publication.*,(SELECT count(*)::int FROM filtered) total,
 coalesce((SELECT json_agg(p.record ORDER BY p.result_order) FROM page_records p),'[]'::json) players,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.public_id,'name',t.name,'imageUrl',t.image_url) ORDER BY t.public_id)
   FROM ${teamKeys} t WHERE t.team_id IN(${
     fromAppearances
       ? "SELECT unnest(ids) FROM team_ids"
       : `SELECT DISTINCT r.team_id FROM api.player_list_teams r WHERE ${scope("r")} AND r.player_id=ANY(ARRAY(SELECT internal_id FROM page))`
   })),'[]'::jsonb) teams${
   includePower ? inlinePlayerPowerSql(bindValue(values, editions.seasonId), fromAppearances || hashed) : ""
 }
FROM publication`;
  return { sql, values };
}

const identity = (row, playerId) =>
  row
    ? {
        id: row.id,
        playerId,
        name: row.name,
        imageUrl: row.image_url,
        date: row.date,
        team: row.team,
        teamId: row.team_id,
        leagueId: row.league_id,
        league: row.league,
        positionId: row.position_number,
      }
    : null;

/** A player's row, from the parts of recordSql: the later part decides, and his sums
 * are keyed by his internal id, which the response does not carry. */
function playerRow({ p, x, a, v }) {
  const { player_id: _, ...sums } = a || {};
  return { ...p, ...x, ...sums, ...v };
}

/** A player's profile of the selection: what the site's scouting reads (season-player.js). */
function playerProfile(row) {
  const role = roleDefinitions[row.role_code] || null;
  const stats = {},
    ratios = {};
  for (const key of PLAYER_COUNT_METRICS)
    if (Number(row[`${key}_count`]) > 0)
      stats[key] = { sum: row[`${key}_sum`], count: Number(row[`${key}_count`]), minutes: row[`${key}_minutes`] };
  // The finishing gap's own sample (VI-23 B2): its sum is goals minus xG on it.
  if (Number(row.finishing_count) > 0)
    stats.finishing = {
      sum: row.finishing_sum,
      count: Number(row.finishing_count),
      minutes: row.finishing_minutes,
      goals: row.finishing_goals,
      xg: row.finishing_xg,
    };
  for (const key of Object.keys(ratioDefinitions))
    if (Number(row[`${key}_count`]) > 0)
      ratios[key] = {
        numerator: row[`${key}_numerator`],
        denominator: row[`${key}_denominator`],
        count: Number(row[`${key}_count`]),
        minutes: row[`${key}_minutes`],
      };
  return {
    id: row.player_id,
    name: row.name,
    imageUrl: row.image_url,
    role,
    teams: row.teams,
    teamIds: row.team_ids,
    leagueIds: row.league_ids,
    leagues: row.leagues,
    matches: Number(row.matches),
    minutes: row.total_minutes,
    unknownMinutes: Number(row.unknown_minutes),
    starts: Number(row.starts),
    knownStarts: Number(row.known_starts),
    grade: row.grade,
    gradeCount: Number(row.grade_count),
    stats,
    ratios,
    identity: identity(row.identity, row.player_id),
    latest: identity(row.latest, row.player_id),
    rows: [],
  };
}

/** The record of a player of a list: his profile, and his values on the asked basis. */
export function playerReadRecord(parts) {
  const row = playerRow(parts),
    profile = playerProfile(row),
    { role, stats } = profile;
  return {
    id: row.player_id,
    playerId: row.player_id,
    name: row.name,
    imageUrl: row.image_url,
    team: row.teams.join(" · "),
    league: row.leagues.join(" · "),
    position: role?.label || "—",
    positionId: role?.positionId ?? null,
    matches: profile.matches,
    minutes: row.minutes,
    grade: row.grade,
    ...Object.fromEntries(metricKeys.map((key) => [key, row[key] ?? null])),
    finishingDelta: row.finishingDelta,
    totals: { goals: stats.goals?.sum ?? null, assists: stats.assists?.sum ?? null, xg: stats.xg?.sum ?? null },
    profile,
  };
}

/** `detail=profile`: the profile alone. A player's page compares him with his group's
 * profiles and reads nothing else of a list's record (3.2 kB of it, of which 2.7 kB the
 * profile, on 11 November 2026). Of `identity` and `latest`, only the club is read. */
export function playerProfileRecord(parts) {
  const row = playerRow(parts),
    profile = playerProfile(row),
    club = (seen) => seen && { teamId: seen.teamId };
  return { id: row.player_id, profile: { ...profile, identity: club(profile.identity), latest: club(profile.latest) } };
}

// What a selection of profiles is made of besides its data; a change of the record
// changes it, so that no kept answer of the previous shape is said unchanged. Fields taken
// away that nothing reads (`identity` and `latest` whole, December 2026) keep the version: an
// older copy with them is still right, and a new version would refuse (409) the next pages of
// a selection being read during a Deploy.
const PROFILE_SHAPE = "profile-3"; // 2: fouls, fouls suffered and balls lost (116); 3: the finishing gap's own support (128)
const DIR_SHAPE = "players-dir-4"; // 3: players found by a fuller name than the stored one (258); 4: no clinical finisher without a measured xG
const DAY = 86_400_000;

// A daily power run can change grades without changing edition versions or
// minute totals. Each award year writes grades for its season and the next.
// A published ID changes even on a run with no eligible ranked players. Read
// run metadata only, never the player-level tables to validate a response.
// Aggregate each edition by equality. With an unresolved ANY(ed.ids) the
// planner can read every player in a season for a single-league validator.
const stateSql = (scopeSql, season = "ed.season_id", ids = "ed.ids") => `WITH ed AS MATERIALIZED (${scopeSql})
 SELECT ed.season_id,ed.ids,
   coalesce((SELECT json_agg(json_build_array(v.resource_id,v.version) ORDER BY v.resource_id) FROM api.versions v
     WHERE v.resource_kind='competition_season' AND v.resource_id=ANY(${ids})),'[]'::json) AS editions,
   (SELECT json_build_array(coalesce(sum(t.players),0),sum(t.matches),sum(t.minutes),sum(t.unknown))
      FROM unnest(${ids}) e(id) CROSS JOIN LATERAL (
        SELECT count(*) players,sum(r.matches) matches,sum(r.total_minutes) minutes,sum(r.unknown_matches) unknown
        FROM api.player_list_editions r WHERE r.season_id=${season} AND r.competition_season_id=e.id
      ) t) AS list,
   (SELECT json_agg(r.id ORDER BY r.id) FROM api.power_run_times r
     WHERE r.kind='players' AND r.status='published' AND r.season_id IN(ed.season_id,ed.season_id-1)) AS grade_runs,
   (SELECT r.id FROM api.level_run_times r WHERE r.status='published' AND r.season_id=ed.season_id) AS level_run
 FROM ed`;
const PLAYER_STATE_SQL = stateSql(EDITIONS_SQL);

function playerPublication(scope, values, params, editions) {
  // publicationSql binds season and league IDs first, the same $1/$2 as
  // EDITIONS_SQL. Keep the validator in the snapshot of the selection itself.
  const publication = publicationSql(scope, values);
  if (params.has("generation")) return publication;
  // Bind the resolved keys for indexed list totals. The fresh keys from ed
  // are checked against them before returning a version or a page.
  const state = stateSql(EDITIONS_SQL, `${bindValue(values, editions.seasonId)}::smallint`, `${bindValue(values, editions.ids)}::int[]`);
  return `SELECT p.*,s.* FROM (${publication}) p CROSS JOIN (${state}) s`;
}

function stateVersion(row, profiles, now) {
  // The list totals cover daily recounts. Names and images have no scoped
  // version, so keep the UTC day as their existing invalidation boundary.
  const parts = [profiles ? PROFILE_SHAPE : DIR_SHAPE, row.season_id, row.ids, row.editions, row.list,
    row.grade_runs, row.level_run, Math.floor(now / DAY)];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);
}

export async function resolveDirectoryState(read, scope, now, { profiles = false, validate = true } = {}) {
  // A plain GET needs only the IDs for partition pruning before the body.
  // Validate early only when HEAD, a tag or a pin can avoid the selection.
  const [row] = await read(validate ? PLAYER_STATE_SQL : EDITIONS_SQL, [scope.season, scope.leagueIds]);
  const editions = { seasonId: row.season_id, ids: row.ids.map(Number) };
  rememberEditions(read, scope, editions);
  return { editions, version: validate ? stateVersion(row, profiles, now) : null };
}

/**
 * The selection: from the season's rows the calculator keeps, or from the appearances
 * when a request filters them.
 * - The season's rows of every competition are read in groups of pages (publication.mjs, seasonPlan).
 * - One match's players are a few rows found by the match's id: the statement on the
 *   appearances (playerReadQuery), with the usual plan.
 * - A venue, a result, a role or a period over a whole scope: the season's rows are
 *   worked out from the appearances (appearanceRows) and read as the calculator's are.
 *   Broad selections are planned without nested loops (db.mjs, PLANNER_SETTINGS.hashJoins):
 *   the planner expects one row from each table it has just computed and would compare
 *   them row by row.
 */
const seasonTtl = (season, now) => {
  const endYear = Number(String(season || "").slice(-4));
  return Number.isFinite(endYear) && endYear > 0 && endYear < new Date(now).getUTCFullYear() ? 3600 : 120;
};

function readSelection(read, filters, params, editions, { includePower = false } = {}) {
  if (supportsPlayerRollup(filters)) {
    const { sql, values } = playerRollupQuery(filters, params, editions, { includePower });
    return read(sql, values, hashedRollup(filters) ? { plan: ["hashJoins"] } : seasonPlan(filters.scope));
  }
  if (filters.match !== "all") {
    const { sql, values } = playerReadQuery(filters, params, editions, { includePower });
    return read(sql, values);
  }
  const { sql, values } = playerRollupQuery(filters, params, editions, { fromAppearances: true, includePower });
  // For a page of one league, allow the match-key index probes on the lineup and
  // the missing-statistics anti-join inside player_appearances.
  if (!filters.whole && !filters.q && filters.scope.leagueIds?.length === 1) return read(sql, values);
  return read(sql, values, { plan: ["hashJoins"] });
}

const datedSumKey = filters => datedTotals(filters) ? "decimal-sums" : null;

function selectionGate(req, params, filters, version, ttl) {
  // Retire validators for dated sums only. The scope version still pins
  // every selection of the same editions, regardless of its filters.
  const key = datedSumKey(filters);
  if (key) {
    params = new URLSearchParams(params);
    params.set("shape", key);
  }
  if (!filters.profiles) return versionGate(req, params, version, { ttl });
  if (filters.pin && filters.pin !== version) reject(409, "Les données ont été actualisées. Rechargez la première page.");
  const signature = [[...params].sort(([a], [b]) => a.localeCompare(b)), version];
  const etag = `W/"players-profile-${createHash("sha256").update(JSON.stringify(signature)).digest("hex")}"`;
  const held = req.method === "HEAD" || matchesEtag(req.headers.get("if-none-match"), etag);
  return { etag, version, unchanged: held ? send(req, null, 200, { etag, ttl }) : null };
}

export function createPlayerReadRoute(read, { clock = Date.now } = {}) {
  return async (req, path, params) => {
    if (path !== "/api/read/players") return null;
    if (!["GET", "HEAD"].includes(req.method)) reject(405, "Méthode non autorisée.");
    const filters = parsePlayerRead(params);
    const now = clock();
    const ttl = Math.max(filters.profiles ? 300 : 0, seasonTtl(filters.scope.season, now));
    const versioned = versionParam(params);
    let editions;
    if (versioned) {
      const validate = req.method === "HEAD" || req.headers.has("if-none-match") || filters.pin !== null;
      const state = await resolveDirectoryState(read, filters.scope, now, { profiles: filters.profiles, validate });
      editions = state.editions;
      if (validate) {
        const { unchanged } = selectionGate(req, params, filters, state.version, ttl);
        if (unchanged) return unchanged;
      }
    } else {
      const validated = await readValidator(req, params, filters.scope, read, { ttl, periodKey: datedSumKey(filters) });
      if (validated) return validated;
      // Pinned to another publication: refused before the selection is planned (publication.mjs, currentGeneration).
      await pinnedGeneration(req, params, read);
      editions = await resolveEditions(read, filters.scope);
    }
    filters.named = (await namedPlayers(read, filters.q, editions.seasonId)).map((player) => player.player_id);
    const [snapshot] = await readSelection(read, filters, params, editions, { includePower: !filters.profiles });
    let gate;
    if (versioned) {
      if (!snapshot) reject(503, "Publication indisponible.");
      // An edition added or removed after binding the scope makes the plan's
      // inputs obsolete. Never attach a fresh version to that subset.
      if (snapshot.season_id !== editions.seasonId || snapshot.ids.length !== editions.ids.length
          || snapshot.ids.some((id, i) => id !== editions.ids[i]))
        reject(409, "Les données ont été actualisées. Rechargez la première page.");
      gate = selectionGate(req, params, filters, stateVersion(snapshot, filters.profiles, now), ttl);
      if (gate.unchanged) return gate.unchanged;
    }
    const total = Number(snapshot?.total || 0);
    const players = (snapshot?.players || []).map(filters.profiles ? playerProfileRecord : playerReadRecord);
    // Each player's Score Agonetic of the season (api.player_levels first, fallback to api.power_players, PERF-API-3).
    if (!filters.profiles) {
      const power = new Map(
        (snapshot?.power || []).map(({ level, row }) => {
          const { player_id, score } = level ?? row;
          return [player_id, { score: score == null ? null : Math.round(score * 10) / 10 }];
        }),
      );
      for (const p of players) p.power = power.get(p.id) ?? null;
    }
    return readResponse(
      req,
      params,
      snapshot,
      { players, teams: snapshot?.teams || [] },
      {
        pagination: { page: filters.page, limit: filters.limit, total, pages: Math.max(1, Math.ceil(total / filters.limit)) },
        // A whole selection: 330 kB for 100 players on 11 November 2026, so 10 MB for
        // 3,000; compressed by the transport (about a sixth), within its 6 MB.
        maxBytes: filters.whole ? 16 * 1024 * 1024 : 1024 * 1024,
        ttl,
        periodKey: datedSumKey(filters),
        ...(gate && { version: gate.version, etag: gate.etag }),
      },
    );
  };
}
