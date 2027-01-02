/**
 * Match forecasts and season projections (/api/forecasts/…): what the model built on the
 * clubs' strengths gives for a match still to play, and a league replayed to its end.
 */
import { withoutResult } from "./fixtures.js";
import { useResource, json } from "./resources.js";
import { nullOn404 } from "./resource-cache.js";
import { useHalves } from "../hooks/useHalves.js";
import { publicForecast, publicProjection } from "./public-half.js";
import { seasonLabel } from "../model.js";
import {
  minuteOutcome,
  regulationMinute,
  timeline,
} from "../../../shared/inplay.js";
import {
  forecastPercentages,
  matchForecast,
  lineupForecast,
  percentageLabel,
} from "./cup-matches.js";
import { clockOf, minuteOf, periodKey } from "./match-clock.js";
import { forecastKey, winProbabilityKey } from "./match-page-reads.js";
import {
  effectiveLiveMinute,
  inExtraTime,
  liveRunning,
  liveShootout,
  scorePair,
} from "./match-live.js";
import { useEffect, useReducer } from "react";

/** Canonical /api/forecasts/season URL with the site's season ("YYYY/YYYY"), or null if ineligible. */
export function seasonProjectionUrl(competitionId, season) {
  const normalized = seasonLabel(season);
  if (!competitionId || !/^\d{4}\/\d{4}$/.test(normalized || "")) return null;
  return (
    "/api/forecasts/season?" +
    new URLSearchParams({ competition: competitionId, season: normalized })
  );
}

/** The projection's shared read: its key and loader; `depth`, the reserved half with it. */
export function seasonProjectionResource(competitionId, season, depth = "") {
  const normalized = seasonLabel(season);
  const url = seasonProjectionUrl(competitionId, normalized);
  return [
    `season-projection:${competitionId || "none"}:${normalized || "none"}${depth && ":" + depth}`,
    ({ signal } = {}) =>
      url
        ? json(depth ? `${url}&depth=${depth}` : url, { signal }).catch(
            nullOn404,
          )
        : Promise.resolve(null),
  ];
}

/** A competition's projection, or null when none is available. */
export function useSeasonProjection(competitionId, season) {
  return useSeasonProjectionState(competitionId, season).value;
}

/** The same, with `settled`: true once it is known whether the league has one (asked, answered or refused). */
export function useSeasonProjectionState(competitionId, season) {
  const enabled = Boolean(seasonProjectionUrl(competitionId, season));
  const resource = useHalves(
    "finalPlaces",
    (depth) => seasonProjectionResource(competitionId, season, depth),
    publicProjection,
    enabled,
  );
  return {
    value: enabled && !resource.error ? (resource.value ?? null) : null,
    settled: !enabled || Boolean(resource.error) || !resource.loading,
  };
}

/** A match's forecast, or null without one (a match played, a team without a strength). */
export function useMatchForecast(matchId, enabled = true) {
  const on = Boolean(enabled && /^m_/.test(matchId || ""));
  const resource = useHalves(
    "matchScores",
    (depth) => [
      forecastKey(matchId, depth),
      ({ signal } = {}) =>
        json(
          "/api/forecasts/match?" +
            new URLSearchParams({ match: matchId, ...(depth && { depth }) }),
          { signal },
        ).catch(nullOn404),
    ],
    publicForecast,
    on,
  );
  return on && !resource.error ? (resource.value ?? null) : null;
}

/** A share as the site writes it: "—" for none, "< 1 %" below one, else a whole percentage. */
export function share(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  // A standalone half percent rounds up. In a three-way split it may not get a whole point.
  if (value >= 0.005 && value < 0.01) return "1 %";
  return `${percentageLabel(value)} %`;
}

/**
 * Three-way probabilities rounded via largest-remainder so displayed whole percentages always
 * sum to exactly 100 % (PL-77; prevents 95 % + 5 % + 1 % = 101 % or 33 % × 3 = 99 %).
 */
export function shareTriplet(home, draw, away, live = false) {
  const vals = [home, draw, away];
  if (vals.some((v) => !Number.isFinite(v) || v < 0)) {
    return { home: share(home), draw: share(draw), away: share(away) };
  }
  const total = vals[0] + vals[1] + vals[2];
  if (total <= 0) return { home: "—", draw: "—", away: "—" };
  const pct = forecastPercentages({ home, draw, away }, live);
  return {
    home: `${pct.home} %`,
    draw: `${pct.draw} %`,
    away: `${pct.away} %`,
  };
}

/** True only while a match has not kicked off yet: prevents post-kickoff 404s on /api/forecasts/odds (PL-76). */
export function isUpcomingForOdds(match, now = Date.now()) {
  if (!match || match.status !== "not_started" || withoutResult(match, now))
    return false;
  const kickoff = Date.parse(match.timeUtc || match.time_utc || "");
  return !Number.isFinite(kickoff) || kickoff > now;
}

function liveClock(live, events, extra, now, minMinute) {
  if (live.status === "half_time")
    return extra ? Math.max(90, Math.min(105, live.minute ?? 105)) : 45;
  const { minute, minuteAdded } = effectiveLiveMinute(live, now, { minMinute });
  // A confirmed event can arrive before the corresponding clock tick.
  const latest = Math.max(
    -1,
    ...events.map((e) =>
      extra ? e.minute : regulationMinute(e.minute, e.added),
    ),
  );
  if (minute === null && latest < 0) return null;
  if (extra) return Math.max(90, Math.min(120, Math.max(minute, latest)));
  const elapsed = Math.max(regulationMinute(minute, minuteAdded), latest);
  return live.period === "first_half" ? Math.min(elapsed, 45) : elapsed;
}

function hasShootoutScore(live) {
  return (
    Number.isInteger(live.penalties?.home) &&
    Number.isInteger(live.penalties?.away)
  );
}

/**
 * Live win/draw/loss probabilities for ticker and calendar cards (GH #399, LP-06):
 * carries the match's pre-match expected-goal rates (`rates: { home, away }`) forward with
 * the live feed's score, effective clock, period and red cards using the shared in-play
 * model (`dashboard/shared/inplay.js`) — exact numerical parity with `MatchWinProbability`
 * and zero per-match API requests.
 * - Returns `null` once finished, abandoned, or in a penalty shoot-out (1X2 settled).
 * - Returns `{ home, draw, away, isLive: false }` before kick-off or if rates/model are absent.
 * - Returns `{ home, draw, away, isLive: true }` while actively running with valid live scores.
 */
export function liveForecast(
  preMatch,
  rates,
  liveData,
  inplayModel,
  { now = null, minMinute = null, read } = {},
) {
  const base = matchForecast(preMatch);
  if (!base) return null;
  if (!liveData) return { ...base, isLive: false };
  if (
    liveData.status === "finished" ||
    liveData.status === "abandoned" ||
    liveData.period === "penalties" ||
    hasShootoutScore(liveData) ||
    liveData.events?.some((e) => !e.cancelled && e.period === "penalties")
  ) {
    return null;
  }
  if (!liveRunning(liveData)) return { ...base, isLive: false };
  const score = scorePair(liveData.score);
  if (!score) return { ...base, isLive: false };
  const rh = rates?.home;
  const ra = rates?.away;
  const profile = inplayModel?.profile;
  if (
    !Number.isFinite(rh) ||
    rh <= 0 ||
    !Number.isFinite(ra) ||
    ra <= 0 ||
    !Array.isArray(profile) ||
    profile.length !== 7 ||
    !Number.isFinite(inplayModel?.down) ||
    !Number.isFinite(inplayModel?.up)
  ) {
    return { ...base, isLive: false };
  }
  const extra = inExtraTime(liveData);
  const events = liveEvents(
    liveData.events || [],
    liveData.homeTeam,
    liveData.awayTeam,
  );
  const minute = liveClock(liveData, events, extra, now, minMinute);
  if (minute === null) return { ...base, isLive: false };
  let reds = scorePair(liveData.reds);
  if (!reds) {
    reds = [0, 0];
    for (const e of events) {
      if (e.kind === "red" && e.side) reds[e.side === "home" ? 0 : 1]++;
    }
  }
  const chances = minuteOutcome(
    rh,
    ra,
    minute,
    [...score, ...reds],
    inplayModel,
    inplayModel.rho ?? 0,
    extra,
    true,
    read,
  );
  if (!chances) return null;
  const [home, draw, away] = chances;
  return { home, draw, away, isLive: true };
}

// A side's deviation (the sum of its outfield starters' rates less its club's usual one) below
// which its eleven reads as its usual one, and from which it reads as clearly apart.
const ELEVEN_NEAR = 0.15,
  ELEVEN_FAR = 0.6;

/** How a side's confirmed eleven compares with its usual one. */
export function elevenWord(deviation) {
  const size = Math.abs(deviation);
  if (!(size >= ELEVEN_NEAR)) return "proche de son onze habituel";
  return `${size >= ELEVEN_FAR ? "nettement " : ""}${deviation > 0 ? "plus fort" : "moins fort"} que son onze habituel`;
}

/** A side's eleven in a few words for the forecast card (§ 70), and its tone: same, up or down. */
export function elevenTag(deviation) {
  const words = elevenWord(deviation)
    .replace("de son onze habituel", "de l'habituel")
    .replace("que son onze habituel", "que l'habituel");
  const size = Math.abs(deviation);
  return {
    words,
    tone: !(size >= ELEVEN_NEAR) ? "same" : deviation > 0 ? "up" : "down",
  };
}

/**
 * What a match's card shows: the forecast that read the two confirmed line-ups when the
 * answer carries one (with what each eleven is against its club's usual one, and the
 * forecast before the line-ups), else the forecast from the two strengths alone.
 */
export function matchForecastReading(answer, home, away) {
  if (!answer?.forecast) return null;
  const read = lineupForecast(answer);
  if (!read)
    return {
      forecast: answer.forecast,
      lineups: false,
      elevens: [],
      without: null,
      // The onze probable already moves the forecast in part (the API's `probableEleven`).
      probable: Boolean(answer.probableEleven),
    };
  return {
    forecast: read,
    lineups: true,
    elevens: [
      { side: "home", name: home, ...elevenTag(answer.lineups.home.deviation) },
      { side: "away", name: away, ...elevenTag(answer.lineups.away.deviation) },
    ],
    without: answer.forecast,
  };
}

const sum = (values) => values.reduce((total, value) => total + value, 0);

/** The table's rows, by projected points: the title, the first four places, the last three (null without the places, which
 * a plan opens), and the club's coming league matches when the answer carries them. */
export function projectionRows(projection) {
  const teams = projection?.teams || [];
  return teams.map((team) => {
    const places = team.places || [];
    return {
      id: team.id,
      name: team.name,
      imageUrl: team.imageUrl,
      played: team.played,
      points: team.points,
      projectedPoints: team.projectedPoints,
      place: team.place ?? null,
      title: places.length ? places[0] : null,
      topFour: places.length ? sum(places.slice(0, 4)) : null,
      bottomThree: places.length > 7 ? sum(places.slice(-3)) : null,
      next: team.next?.matches > 0 ? team.next : null,
      stages:
        projection.format === "league-phase" && team.stages
          ? cupStages(team.stages)
          : null,
    };
  });
}

const KNOCKOUT_ROUNDS = [
  ["r64", "32es"],
  ["r32", "16es"],
  ["r16", "8es"],
  ["qf", "Quarts"],
  ["sf", "Demies"],
  ["final", "Finale"],
  ["win", "Vainqueur"],
];

/**
 * Domestic knockout cups (124). Each club has its Elo and its opponent in the
 * current round. Later rounds get one column each. Likeliest winners first,
 * or strongest clubs first when the public view omits probabilities.
 */
export function knockoutRows(projection) {
  const teams = projection?.teams || [];
  if (!teams.length) return { rows: [], current: null, rounds: [] };
  const present = KNOCKOUT_ROUNDS.filter(([key]) =>
    teams.some((t) => Number(t.stages?.[key]) > 0),
  );
  const [current, ...later] = present.map(([key, label]) => ({ key, label }));
  const rows = teams
    .map((t) => ({
      id: t.id,
      name: t.name,
      imageUrl: t.imageUrl ?? null,
      elo: t.elo ?? null,
      opponent: t.opponent ?? null,
      stages: Object.fromEntries(
        KNOCKOUT_ROUNDS.map(([key]) => [key, Number(t.stages?.[key]) || 0]),
      ),
    }))
    .sort(
      (a, b) =>
        b.stages.win - a.stages.win ||
        b.stages.final - a.stages.final ||
        b.elo - a.elo ||
        String(a.name).localeCompare(String(b.name)),
    );
  return { rows, current: current ?? null, rounds: later };
}

// A UEFA cup's stages (122): the league phase's three outcomes, then each knockout round reached.
export const CUP_STAGES = [
  "top8",
  "playoff",
  "out",
  "r16",
  "qf",
  "sf",
  "final",
  "win",
];
const cupStages = (stages) =>
  Object.fromEntries(
    CUP_STAGES.map((stage) => [stage, Number(stages?.[stage]) || 0]),
  );

// The live feed's goals (any kind: each counts for the side whose score it raises) and dismissals.
const LIVE_GOALS = new Set(["goal", "own_goal", "penalty_goal"]);

function liveEvents(all, homeTeam, awayTeam) {
  const side = (id) =>
    id && id === homeTeam ? "home" : id && id === awayTeam ? "away" : null;
  const dismissedPlayers = new Map();
  const anonymous = [];
  const events = [];
  for (const e of all) {
    if (e.period === "penalties" || e.cancelled || e.minute == null) continue;
    const isGoal = LIVE_GOALS.has(e.type);
    const isRed = e.type === "red_card" || e.type === "second_yellow";
    if (!isGoal && !isRed) continue;
    let minute = e.period ? clockOf(e) : e.minute;
    const added = e.minuteAdded || e.minute_added || e.minute - minute;
    if (periodKey(e.period) === "extratime" && minute === 90) minute = 91;
    const event = {
      minute,
      added,
      kind: isRed ? "red" : "goal",
      side: side(e.teamId),
    };
    if (isRed) {
      const player = e.player ?? e.playerId;
      const card = {
        event,
        type: e.type,
        slot: `${e.teamId}:${minute}:${added}`,
      };
      if (player) {
        const key = `${e.teamId}:${player}`;
        const previous = dismissedPlayers.get(key);
        if (previous) {
          if (previous.type !== e.type) previous.paired = true;
          continue;
        }
        dismissedPlayers.set(key, card);
      } else anonymous.push(card);
    }
    events.push(event);
  }
  // Give named pairs priority, even when an anonymous red arrives first.
  if (!anonymous.length) return events;
  const unpaired = [...dismissedPlayers.values()].filter(
    (card) => !card.paired,
  );
  const companions = new Set();
  for (const card of anonymous) {
    const i = unpaired.findIndex(
      (c) => c.slot === card.slot && c.type !== card.type,
    );
    if (i < 0) unpaired.push(card);
    else {
      unpaired.splice(i, 1);
      companions.add(card.event);
    }
  }
  return events.filter((event) => !companions.has(event));
}

/** Carry the published rates forward with the feed. Hide a stale timeline while
 * the score and goal details disagree, including during a VAR reversal. */
export function withLive(
  answer,
  live,
  match,
  { now = null, minMinute = null } = {},
) {
  if (
    !answer ||
    !live ||
    !["in_play", "half_time", "finished"].includes(live.status)
  )
    return answer;
  const finished = live.status === "finished";
  const core = live.families?.events === "core";
  const unavailable = answer.points?.length > 1 ? null : answer;
  if (
    !answer.inplay ||
    !answer.rates ||
    (core && answer.status !== "in_play")
  ) {
    const score = answer.points?.at(-1)?.score;
    return score &&
      (score[0] !== live.score?.home || score[1] !== live.score?.away)
      ? unavailable
      : answer;
  }
  const all = live.events || [];
  const events = core
    ? answer.events || []
    : liveEvents(all, match?.home?.id, match?.away?.id);
  if (events.some((e) => !e.side)) return unavailable;
  const goals = (name) =>
    events.filter((e) => e.kind === "goal" && e.side === name).length;
  if (goals("home") !== live.score?.home || goals("away") !== live.score?.away)
    return unavailable;
  const shootout = liveShootout(live, match);
  const extra = inExtraTime(live);
  const last =
    finished || shootout
      ? extra
        ? 120
        : 90
      : (liveClock(live, events, extra, now, minMinute) ?? (extra ? 90 : 0));
  const model = answer.inplay.version
    ? answer.inplay
    : { ...answer.inplay, version: answer.model?.version };
  const running = !finished && !shootout;
  const points = timeline(
    answer.rates.home,
    answer.rates.away,
    events,
    model,
    answer.rho ?? 0,
    last,
    extra,
    { live: running, reds: running ? scorePair(live.reds) : null },
  );
  if (finished) {
    const end = points.at(-1),
      [h, a] = end.score;
    Object.assign(end, {
      home: h > a ? 1 : 0,
      draw: h === a ? 1 : 0,
      away: h < a ? 1 : 0,
    });
  }
  return {
    ...answer,
    status: finished ? "finished" : "in_play",
    points,
    events,
    live: true,
    extraTime: extra || undefined,
    shootout: Boolean(shootout),
    penalties: shootout?.totals ?? null,
  };
}

/** That read's key and loader, shared with the day's analysis. */
export const winProbabilityResource = (matchId) => [
  winProbabilityKey(matchId),
  ({ signal } = {}) =>
    json("/api/forecasts/live?" + new URLSearchParams({ match: matchId }), {
      signal,
    }).catch(nullOn404),
];

/** Whether the live model knows a match well enough for « Quand attaquer ? »: goal rates, and ninety minutes. */
export const hasBench = (live) =>
  !!live?.inplay?.profile &&
  Number.isFinite(live.rates?.home) &&
  Number.isFinite(live.rates?.away) &&
  !live.extraTime;

/** A finished or running match minute by minute, or null without one (a match to play, no goal timeline). */
export function useMatchWinProbability(matchId, enabled = true) {
  const on = Boolean(enabled && /^m_/.test(matchId || ""));
  const resource = useResource(...winProbabilityResource(matchId), on);
  return on && !resource.error ? (resource.value ?? null) : null;
}

/**
 * A match's probabilities as three lines over the minutes: `lines` with each goal a jump (the
 * minute before stands until the goal), `series` the real minutes the pointer stops at, each goal
 * with its minute as readers write it (`at`), the score it made and the scoring side's chances the
 * minute before and at the goal; goals of one minute share that change, shown on the last of them
 * when they are all one side's.
 * Null without at least two points.
 */
export function probabilityLines(answer, extra = answer?.extraTime === true) {
  const points = answer?.points || [];
  if (points.length < 2) return null;
  const running = answer.status === "in_play" && !extra && !answer.shootout;
  const events = (answer.events || [])
    .map((e) => {
      const end = extra ? 120 : 90;
      const added = e.added || Math.max(0, e.minute - end);
      return {
        ...e,
        added,
        minute: running
          ? regulationMinute(e.minute, added)
          : Math.min(e.minute, end),
        at: minuteOf({
          minute: e.minute,
          minuteAdded: added,
          period: e.minute > 90 && (extra ? "extra_time" : "second_half"),
        }),
      };
    })
    .sort((a, b) => a.minute - b.minute || a.added - b.added);
  const byMinute = new Map(points.map((p) => [p.minute, p]));
  const score = [0, 0];
  const goals = events
    .filter((event) => event.kind === "goal")
    .map((event) => {
      score[event.side === "home" ? 0 : 1]++;
      const before = byMinute.get(event.minute - 1),
        after = byMinute.get(event.minute);
      return {
        minute: event.minute,
        at: event.at,
        side: event.side,
        label: `${score[0]}–${score[1]}`,
        from: before && after ? before[event.side] : null,
        to: before && after ? after[event.side] : null,
      };
    });
  const jumps = new Set(
    goals.filter((goal) => goal.from != null).map((goal) => goal.minute),
  );
  for (const minute of jumps) {
    const shared = goals.filter((goal) => goal.minute === minute);
    if (new Set(shared.map((goal) => goal.side)).size === 1) shared.pop();
    for (const goal of shared) goal.from = goal.to = null;
  }
  const pick = (p) => ({
    minute: p.minute,
    home: p.home,
    draw: p.draw,
    away: p.away,
    score: p.score ?? null,
  });
  // A match that went to extra time (the API's answer or the live feed's): after the 90th the middle line
  // is no longer a draw but a level 120th minute, so the lines step at the 90th as they do at a goal.
  const lines = [];
  points.forEach((p, i) => {
    if (i && jumps.has(p.minute) && !(extra && p.minute === 91))
      lines.push({ ...pick(points[i - 1]), minute: p.minute });
    lines.push(pick(p));
    if (extra && p.minute === 90 && points[i + 1])
      lines.push({ ...pick(points[i + 1]), minute: 90 });
  });
  return {
    lines,
    series: points.map(pick),
    goals,
    reds: events
      .filter((event) => event.kind === "red")
      .map(({ minute, at, side }) => ({ minute, at, side })),
    span: extra ? 120 : Math.max(90, points.at(-1).minute),
    extra,
    shootout: Boolean(answer.shootout || answer.penalties),
    penalties: answer.penalties ?? null,
    start: points[0],
    end: points.at(-1),
    live: answer.status === "in_play" ? points.at(-1) : null,
    // The kick-off's shares come from the forecast that read the two confirmed line-ups.
    lineups: answer.lineups === true,
  };
}

/** A coming match's bookmakers' odds and Agonetic's fair odds (/api/forecasts/odds), or null without any. */
export function useMatchOdds(match, enabled = isUpcomingForOdds(match)) {
  const matchId = match?.id;
  const home = match?.home?.id,
    away = match?.away?.id;
  const kickoff = Date.parse(match?.timeUtc || match?.time_utc || "");
  const on = Boolean(
    enabled &&
    /^m_/.test(matchId || "") &&
    home &&
    away &&
    home !== away &&
    kickoff > Date.now(),
  );
  const resource = useResource(
    `match-odds:${matchId}:${match?.leagueId}:${match?.season}:${home}:${away}:${kickoff}`,
    ({ signal } = {}) =>
      json("/api/forecasts/odds?" + new URLSearchParams({ match: matchId }), {
        signal,
      }).catch(nullOn404),
    on,
  );
  const odds = on && !resource.error ? resource.value : null;
  const expires = Math.min(kickoff, Date.parse(odds?.expiresAt || ""));
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!Number.isFinite(expires)) return;
    let timer;
    const expire = () => {
      const delay = expires - Date.now();
      if (delay > 0) timer = setTimeout(expire, Math.min(delay, 2147483647));
      else refresh();
    };
    expire();
    return () => clearTimeout(timer);
  }, [expires]);
  // The page and the prices can be read on either side of a fixture correction.
  return odds &&
    odds.match === matchId &&
    odds.homeId === home &&
    odds.awayId === away &&
    Date.parse(odds.kickoffAt) === kickoff &&
    expires > Date.now()
    ? odds
    : null;
}
