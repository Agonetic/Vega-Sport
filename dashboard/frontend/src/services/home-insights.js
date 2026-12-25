import { archiveSeason, shortCompetition } from "./season-scope.js";
export { archiveSeason, shortCompetition };
import { parisDay, validDay } from "./fixtures.js";
import { FEATURED_CLUB_IDS } from "./home.js";
export { preferredOverallTables } from "./competition-standings.js";
import { HOME_PRIORITY, isLocal } from "./home-priority.js";
import { involvesFavourite, preferenceOrder } from "./preference-effects.js";
import { ahead } from "./home-upcoming.js";
import { LIVE_SPAN_MS } from "./live-client.js";
import { forecastPercentages, matchForecast } from "./cup-matches.js";
import { byClock, halfOf, placeOf } from "./match-clock.js";
import { shotCurveLabel, shotTrajectoryPath } from "./match-shots.js";

const CHAMPIONS_LEAGUE_ID = "l_0bfbkO";
const EUROPA_LEAGUE_ID = "l_38d9HA";
const CONFERENCE_LEAGUE_ID = "l_2WZ2tt";
const UEFA_IDS = [CHAMPIONS_LEAGUE_ID, EUROPA_LEAGUE_ID, CONFERENCE_LEAGUE_ID];
/** Premier League, LaLiga, Bundesliga, Serie A, Ligue 1. */
const TOP_FIVE_IDS = [
  "l_4WFCIZ",
  "l_0ErfuF",
  "l_1Isor4",
  "l_0ALvwF",
  "l_3FJFUl",
];
/** The seven domestic leagues of the Top 7 Europe scope, in display order. */
const TOP_SEVEN_IDS = [...TOP_FIVE_IDS, "l_4QexZg", "l_4H43wr"];
const TOP_TICKER_LEAGUES = new Set([...UEFA_IDS, ...TOP_SEVEN_IDS]);

export const leagueOf = (record) =>
  record?.leagueId || record?.league?.id || "";
const explicitKickoff = (record) => {
  const value = record?.timeUtc || record?.time_utc;
  return typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? Date.parse(value)
    : NaN;
};
export const matchDay = (record) => {
  const time = explicitKickoff(record);
  return Number.isFinite(time)
    ? parisDay(time)
    : typeof record?.date === "string"
      ? record.date.slice(0, 10)
      : "";
};

/** Time of a match or fixture: an explicit UTC timestamp, else noon on its date. */
export function kickoffTime(record) {
  const time = explicitKickoff(record);
  if (Number.isFinite(time)) return time;
  const day = matchDay(record);
  return validDay(day) ? Date.parse(day + "T12:00:00Z") : NaN;
}

const periodFormatters = new Map();
const PERIOD_LOCALES = {
  fr: "fr-FR",
  en: "en-GB",
  es: "es-ES",
  de: "de-DE",
  it: "it-IT",
  nl: "nl-NL",
  pt: "pt-BR",
  ru: "ru-RU",
};
function periodFormatFor(lang = "fr") {
  const locale = PERIOD_LOCALES[lang] || "fr-FR";
  let fmt = periodFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    periodFormatters.set(locale, fmt);
  }
  return fmt;
}
export function weekPeriodLabel(period, lang = "fr") {
  if (!period || !validDay(period.start) || !validDay(period.end)) return "";
  return periodFormatFor(lang)
    .formatRange(
      new Date(period.start + "T12:00:00Z"),
      new Date(period.end + "T12:00:00Z"),
    )
    .replace(/[\u00a0\u2009\u202f]/g, " ");
}

/** Editorial weight of a match: big clubs, the Champions League, Top 5 leagues and the top of the tables. */
function matchWeight(match, ranks = new Map()) {
  const league = leagueOf(match),
    home = match.home || match.home_team,
    away = match.away || match.away_team;
  const rank = (team) => ranks.get(team?.id)?.rank;
  return (
    2 *
      (Number(FEATURED_CLUB_IDS.has(home?.id)) +
        Number(FEATURED_CLUB_IDS.has(away?.id))) +
    (league === CHAMPIONS_LEAGUE_ID ? 3 : UEFA_IDS.includes(league) ? 1 : 0) +
    (TOP_FIVE_IDS.includes(league) ? 1 : 0) +
    (rank(home) <= 3 ? 1 : 0) +
    (rank(away) <= 3 ? 1 : 0)
  );
}

// The national teams' tournaments, as International Results names them, in short French (the week strip's label).
const INTERNATIONAL_LABELS = {
  Friendly: "Amical",
  "UEFA Nations League": "LN UEFA",
  "CONCACAF Nations League": "LN CONCACAF",
  "African Cup of Nations qualification": "Qualif. CAN",
  "FIFA World Cup qualification": "Qualif. CM",
  "UEFA Euro qualification": "Qualif. Euro",
  "AFC Asian Cup qualification": "Qualif. Asie",
  "CONCACAF Gold Cup qualification": "Qualif. Gold Cup",
};
/** A national result's tournament in the strip; one without a short name as the source writes it. */
export const internationalLabel = (tournament) =>
  INTERNATIONAL_LABELS[tournament] || tournament || "International";

/**
 * The week strip: each day the national teams' results first, in the API's order (their two sides' Elo; during an
 * international break they are the week's news), then the clubs' by their weight; eight a day, the four latest days
 * of both lists. The visitor's country (home-priority.js, `leagues`: its competitions, null without one): under
 * "location" its results lead the clubs of each day, before the cut; under "importance" it only breaks ties.
 */
export function weekTicker(
  results,
  internationals = [],
  ranks = new Map(),
  { leagues = null, priority = HOME_PRIORITY, favourites = null } = {},
) {
  // Effect 1 (preference-effects.js): a favourite club's result leads its day, then the priority's order.
  const clubOrder = preferenceOrder({
    favourite: (m) => involvesFavourite(m, favourites),
    local: (m) => isLocal(m, leagues),
    weight: (a, b) => matchWeight(b, ranks) - matchWeight(a, ranks),
    priority,
  });
  const days = new Map();
  const day = (key) =>
    days.get(key) ||
    days.set(key, { day: key, nations: [], clubs: [] }).get(key);
  for (const m of internationals)
    day(m.date).nations.push({ ...m, national: true });
  for (const m of results) day(matchDay(m)).clubs.push(m);
  return [...days.values()]
    .sort((a, b) => (a.day < b.day ? 1 : -1))
    .slice(0, 4)
    .map(({ day, nations, clubs }) => ({
      day,
      matches: [...nations, ...clubs.sort(clubOrder)].slice(0, 8),
    }));
}

// Statuses after which a match is no longer under way, whatever its kick-off.
const OVER = new Set([
  "finished",
  "postponed",
  "canceled",
  "abandoned",
  "awarded",
]);
/**
 * A match of the strip that is not a result, at `now`: "upcoming" while its kick-off is ahead and the feed has not
 * started it (the « À l'affiche » rule, home-upcoming.js), then "live" when the feed says in_play or, the feed still
 * saying not started, during the live window after kick-off (live-client.js); else null (over, or stale).
 */
export function tickState(record, now) {
  if (ahead(record, now)) return "upcoming";
  const status = record?.fixture?.status;
  if (status === "in_play") return "live";
  if (OVER.has(status) || !Number.isFinite(record?.time)) return null;
  return record.time < now && now <= record.time + LIVE_SPAN_MS ? "live" : null;
}

/**
 * The home's strip (« le bandeau »), results and matches to come (doc "Accueil", « Le bandeau »). `upcoming`:
 * { billboard, matches, local, window } (the common read's billboard and billboardWindow, the favourites' matches of
 * the personal read, the country's candidates of localMatches), or null (archived season, older API).
 * - Nothing to come or in play: exactly weekTicker's days (newest first), no anchor: the strip of before.
 * - Otherwise days oldest first: weekTicker's result days, as they are; then, from today to the window's end, the
 *   matches in play and to come, one record per fixture (billboard first, then favourites', then the country's; a
 *   match among the results keeps its results record), up to 8 a day chosen by the one rule (preferenceOrder:
 *   favourite clubs, then the country under `priority`, then the served weight), shown after the day's results:
 *   in play first, then by kick-off, then weight. `anchor`: the id of the first tick that is not finished.
 */
export function scoreboardTicker(
  results,
  internationals = [],
  ranks = new Map(),
  {
    leagues = null,
    priority = HOME_PRIORITY,
    favourites = null,
    upcoming = null,
    now = Date.now(),
  } = {},
) {
  const past = weekTicker(results, internationals, ranks, {
    leagues,
    priority,
    favourites,
  });
  const none = { days: past, anchor: null, ahead: false };
  if (!upcoming || !Array.isArray(upcoming.billboard)) return none;
  const today = parisDay(now);
  const end =
    upcoming.window?.end ||
    upcoming.billboard.reduce(
      (last, m) => (typeof m?.day === "string" && m.day > last ? m.day : last),
      today,
    );
  const known = new Set(
    [...(results || []), ...(internationals || [])].map((m) => m.id),
  );
  const seen = new Set(),
    byDay = new Map();
  for (const m of [
    ...upcoming.billboard,
    ...(upcoming.matches || []),
    ...(upcoming.local || []),
  ]) {
    const id = m?.fixture?.id;
    if (id == null || seen.has(id)) continue;
    seen.add(id);
    if (known.has(id)) continue;
    const tick = tickState(m, now);
    if (!tick) continue;
    const day = typeof m.day === "string" ? m.day : parisDay(m.time);
    if (day > end || (tick === "upcoming" && day < today)) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ ...m, id, tick });
  }
  if (!byDay.size) return none;
  const heavier = (a, b) => (b.weight ?? 0) - (a.weight ?? 0);
  const isTopLeague = (m) => TOP_TICKER_LEAGUES.has(leagueOf(m.fixture || m));
  const isLocalTop = (m) => isLocal(m, leagues) && isTopLeague(m);
  const isLiveTop = (m) => m.tick === "live" && isTopLeague(m);
  const isFav = (m) => involvesFavourite(m, favourites);
  const rule = preferenceOrder({
    favourite: isFav,
    local: (m) => isLocal(m, leagues),
    weight: heavier,
    priority,
  });
  // PL-78 / P3-4: strict weak ordering (total preorder per day). On a live day under "location" priority:
  // favourites -> local Top-7/UEFA -> live Top-7/UEFA -> local lower-tier (live or upcoming) -> rest,
  // so neither live nor upcoming local tier-2 matches (e.g. Ligue 2) displace live Big-5/Top-7/UEFA matches.
  const liveLocationTier = (m) =>
    isFav(m)
      ? 0
      : isLocalTop(m)
        ? 1
        : isLiveTop(m)
          ? 2
          : isLocal(m, leagues)
            ? 3
            : 4;
  const choiceForDay = (list) => {
    const useLiveLocation =
      priority === "location" && list.some((m) => m.tick === "live");
    if (!useLiveLocation) {
      return (a, b) =>
        rule(a, b) ||
        a.time - b.time ||
        String(a.id).localeCompare(String(b.id));
    }
    return (a, b) =>
      liveLocationTier(a) - liveLocationTier(b) ||
      heavier(a, b) ||
      a.time - b.time ||
      String(a.id).localeCompare(String(b.id));
  };
  const shown = (a, b) =>
    Number(b.tick === "live") - Number(a.tick === "live") ||
    a.time - b.time ||
    heavier(a, b) ||
    String(a.id).localeCompare(String(b.id));
  const days = new Map(
    past.map((d) => [d.day, { day: d.day, matches: [...d.matches] }]),
  );
  for (const [day, list] of byDay) {
    const picked = list.sort(choiceForDay(list)).slice(0, 8).sort(shown);
    if (days.has(day)) days.get(day).matches.push(...picked);
    else days.set(day, { day, matches: picked });
  }
  const ordered = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
  const anchor =
    ordered.flatMap((d) => d.matches).find((m) => m.tick)?.id ?? null;
  return { days: ordered, anchor, ahead: true };
}

/** A strip tick's 1X2 percentages, from the record itself or its fixture. */
export function tickForecast(m) {
  const own = matchForecast(m?.forecast);
  const forecast = own || matchForecast(m?.fixture?.forecast);
  return forecast
    ? forecastPercentages(
        forecast,
        own ? m.forecast.isLive : m.fixture.forecast.isLive,
      )
    : null;
}

const shotSide = (shot, match) =>
  shot.teamId === match.home?.id
    ? "home"
    : shot.teamId === match.away?.id
      ? "away"
      : null;
/**
 * Cumulative expected goals of both teams over the match and the goals on
 * that line. An own goal adds no xG and counts for the other side.
 */
export function xgTimeline(match) {
  const shots = [...(match?.shots || [])]
    .filter((s) => shotSide(s, match) && Number.isFinite(s.minute))
    .sort((a, b) => a.minute - b.minute);
  const lines = { home: [[0, 0]], away: [[0, 0]] },
    total = { home: 0, away: 0 },
    scored = [],
    events = [];
  for (const shot of shots) {
    const side = shotSide(shot, match),
      minute = Math.max(0, shot.minute);
    if (!shot.isOwnGoal && Number.isFinite(shot.xg)) {
      lines[side].push([minute, total[side]]);
      total[side] += shot.xg;
      lines[side].push([minute, total[side]]);
      events.push({
        id: shot.id || "",
        side,
        minute,
        xg: shot.xg,
        total: total[side],
        player: shot.playerName || "",
        playerId: shot.playerId || "",
        outcome: shotOutcome(shot),
      });
    }
    if (shot.isGoal || shot.isOwnGoal) {
      const scorer = shot.isOwnGoal
        ? side === "home"
          ? "away"
          : "home"
        : side;
      scored.push([
        shot,
        {
          side: scorer,
          minute,
          player: shot.playerName || "",
          playerId: shot.playerId || "",
          shotId: shot.id || "",
          ownGoal: Boolean(shot.isOwnGoal),
          penalty: shot.situation === "Penalty",
          xg: total[scorer],
        },
      ]);
    }
  }
  const end = Math.max(90, ...shots.map((s) => s.minute));
  lines.home.push([end, total.home]);
  lines.away.push([end, total.away]);
  // The line follows the axis, which is the minute; the scorers follow the match.
  const goals = scored
    .sort(([a], [b]) => byClock(a, b))
    .map(([, goal]) => goal);
  return { lines, total, goals, events, end };
}
const SITUATIONS = {
  RegularPlay: "Jeu placé",
  FastBreak: "Contre-attaque",
  SetPiece: "Coup de pied arrêté",
  FromCorner: "Sur corner",
  FreeKick: "Coup franc direct",
  Penalty: "Penalty",
};
const BODY_PARTS = {
  RightFoot: "pied droit",
  LeftFoot: "pied gauche",
  Header: "de la tête",
  OtherBodyParts: "autre surface",
};
export function shotOutcome(shot, t) {
  if (shot.isOwnGoal) return t ? t("home.shotOwn") : "Contre son camp";
  if (shot.isGoal) return t ? t("common.goal") : "But";
  if (shot.type === "Post") return t ? t("home.shotPost") : "Sur le poteau";
  if (
    shot.isBlocked ||
    (shot.type === "AttemptSaved" && shot.isOnTarget === false)
  )
    return t ? t("home.shotBlocked") : "Contré";
  if (shot.type === "AttemptSaved" || shot.isOnTarget)
    return t ? t("home.shotSaved") : "Arrêté";
  return t ? t("home.shotOff") : "Non cadré";
}

const SHOT_BODY = {
  RightFoot: "chart.body.rightFoot",
  LeftFoot: "chart.body.leftFoot",
  Header: "chart.body.header",
  OtherBodyParts: "chart.body.other",
};
const SHOT_SITUATION = {
  RegularPlay: "chart.sit.regularPlay",
  FromCorner: "chart.sit.corner",
  SetPiece: "chart.sit.setPiece",
  FastBreak: "chart.sit.fastBreak",
  FreeKick: "chart.sit.freeKick",
  ThrowInSetPiece: "chart.sit.throwIn",
  Penalty: "chart.sit.penalty",
  IndividualPlay: "chart.sit.individual",
};

/** One event identity for the list, pitch and xG trace. A shot can have a
 * position but no xG, or xG but no position. Never invent the missing value.
 * Running scores require a complete set of goals, including own goals. */
export function homeShotReview(match, t, td) {
  const seen = new Set();
  const played = (match.shots || []).filter((s) => placeOf(s) !== "penalties");
  const shots = played.map((s, i) => {
    let id = String(s.id ?? "");
    if (!id || seen.has(id)) id = "local-" + i;
    while (seen.has(id)) id += "-";
    seen.add(id);
    return id === s.id ? s : { ...s, id };
  });
  const normalized = { ...match, shots };
  const timeline = xgTimeline(normalized);
  const mapped = new Map(shotMapPoints(normalized).map((p) => [p.id, p]));
  const score = { home: 0, away: 0 };
  const xg = { home: 0, away: 0 },
    xgAt = new Map();
  const rows = shots
    .filter((s) => shotSide(s, match))
    .sort(byClock)
    .map((s) => {
      const side = shotSide(s, match);
      const beneficiary = s.isOwnGoal
        ? side === "home"
          ? "away"
          : "home"
        : side;
      const goal = Boolean(s.isGoal || s.isOwnGoal);
      if (goal) score[beneficiary]++;
      if (!s.isOwnGoal && Number.isFinite(s.xg)) xg[side] += s.xg;
      xgAt.set(s.id, { ...xg });
      return {
        ...mapped.get(s.id),
        id: s.id,
        side,
        goal,
        minute: s.minute,
        minuteAdded: s.minuteAdded,
        period: s.period ?? null,
        player: s.playerName,
        playerId: s.playerId,
        body:
          td && SHOT_BODY[s.shotType]
            ? td(SHOT_BODY[s.shotType])
            : BODY_PARTS[s.shotType] || "",
        situation:
          td && SHOT_SITUATION[s.situation]
            ? td(SHOT_SITUATION[s.situation])
            : SITUATIONS[s.situation] || "",
        outcome: shotOutcome(s, t),
        xg: !s.isOwnGoal && Number.isFinite(s.xg) ? s.xg : null,
        score: score.home + "–" + score.away,
      };
    });
  const complete =
    score.home === match.home.score &&
    score.away === match.away.score &&
    rows.every((s) => Number.isFinite(s.minute));
  const byId = new Map(rows.map((s) => [s.id, s]));
  for (const event of timeline.events) {
    const row = byId.get(event.id);
    event.outcome = row.outcome;
    event.minuteAdded = row.minuteAdded;
    event.period = row.period;
    // Both sides' xG once this shot is taken: the line follows the minutes, not the match.
    event.sofar = xgAt.get(event.id);
  }
  for (const goal of timeline.goals) {
    const row = byId.get(goal.shotId);
    goal.minuteAdded = row.minuteAdded;
    goal.period = row.period;
  }
  if (!complete) for (const s of rows) s.score = null;
  return { timeline, rows };
}

/** The half-time score of a review's rows; null when the goals do not make the final score or one has no known half. */
export function halfTimeScore(rows) {
  const goals = rows.filter((row) => row.goal);
  if (
    !rows[0]?.score ||
    goals.some((row) => !halfOf(row) && !(row.minute > 90))
  )
    return null;
  return goals.filter((row) => halfOf(row) === "first").at(-1)?.score ?? "0–0";
}

/** Keep plotted shot coordinates within the 105 × 68 m pitch rectangle (FAILURE_MODES § 90). */
export const onPitch = (x, y) => [
  Math.min(105, Math.max(0, x)),
  Math.min(68, Math.max(0, y)),
];

/** Shots placed on one pitch: the home team attacks left, the visitors right.
 * In acting_ltr, y = 0 is the attacker's right touchline and y = 68 the left; SVG y grows downward,
 * so home (attacking left) maps (x, y) → (105 - x, y) and away (attacking right) maps (x, y) → (x, 68 - y). */
export function shotMapPoints(match) {
  return (match?.shots || [])
    .filter(
      (s) =>
        !s.isOwnGoal &&
        shotSide(s, match) &&
        Number.isFinite(s.x) &&
        Number.isFinite(s.y),
    )
    .map((s) => {
      const home = shotSide(s, match) === "home",
        flip = (x, y) => onPitch(...(home ? [105 - x, y] : [x, 68 - y])),
        [x, y] = flip(s.x, s.y);
      // The real end of the shot: where it was blocked, else where it crossed the goal line.
      const end =
        s.isBlocked &&
        Number.isFinite(s.blockedX) &&
        Number.isFinite(s.blockedY)
          ? flip(s.blockedX, s.blockedY)
          : Number.isFinite(s.goalCrossedY)
            ? flip(105, s.goalCrossedY)
            : null;
      const trajectory = shotTrajectoryPath(s, { flip });
      return {
        side: home ? "home" : "away",
        x,
        y,
        end,
        trajectory,
        measured: Boolean(end),
        height:
          Number.isFinite(s.goalCrossedZ) && !s.isBlocked
            ? s.goalCrossedZ
            : null,
        xg: Number.isFinite(s.xg) ? s.xg : 0,
        agoneticXgot: Number.isFinite(s.agoneticXgot) ? s.agoneticXgot : null,
        goal: Boolean(s.isGoal),
        minute: s.minute,
        player: s.playerName || "",
        playerId: s.playerId || "",
        id: s.id || "",
        outcome: shotOutcome(s),
        situation: SITUATIONS[s.situation] || "",
        body: BODY_PARTS[s.shotType] || "",
        curveLabel: shotCurveLabel(s),
        verticalLabel: s.verticalLabel ?? s.vertical_label ?? null,
        shotTechnique: s.shotTechnique ?? s.shot_technique ?? null,
        isDeflected: Boolean(s.isDeflected ?? s.is_deflected),
        swerveSignedM: Number.isFinite(s.swerveSignedM)
          ? s.swerveSignedM
          : Number.isFinite(s.swerve_signed_m)
            ? s.swerve_signed_m
            : null,
      };
    });
}

const INTERNATIONAL = new Set(["INT", "INT-2", "UEFA", "WORLD"]);
/**
 * A season shows its own games. Calendar-year leagues keep their year label,
 * but an international tournament of another label, such as the World Cup
 * played before a split season, belongs to the previous season.
 */
export function inSeason(row, season) {
  return (
    !season ||
    !row?.season ||
    row.season === season ||
    !INTERNATIONAL.has(row.country)
  );
}

/** Within a day, personal European games precede personal domestic games. */
export const upcomingDayOrder = (a, b) =>
  a.day.localeCompare(b.day) ||
  b.personal - a.personal ||
  b.europePriority - a.europePriority ||
  a.time - b.time ||
  a.fixture.id.localeCompare(b.fixture.id);

/** Agonetic grades of a player's last games of the season, oldest first. */
export function recentGrades(appearances, playerId, season, count = 6) {
  return (appearances || [])
    .filter(
      (row) =>
        row.playerId === playerId &&
        row.minutes > 0 &&
        Number.isFinite(row.grade) &&
        inSeason(row, season),
    )
    .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    .slice(-count);
}
