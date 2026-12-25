// What a person follows, and what the site knows about it (docs/COMPTES_SITE.md, section 12, F1 to F9).
// Pure: reads only, never throws.
import { cleanEntry } from "./research-storage.js";

const KINDS = ["clubs", "players", "nations"];
const FORM = 5;
const PLAYED = 6;
/** Under these minutes a match has no grade, as on the rest of the site. */
const GRADE_MINUTES = 20;
/** A chance is worth telling from here. */
const TOLD = 0.01;
const finite = Number.isFinite;
const list = (value) => (Array.isArray(value) ? value : []);
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** { clubs, players, nations }: each favourite once, whatever the lists that hold it (F1). */
export function followed(research) {
  const out = Object.fromEntries(KINDS.map((kind) => [kind, new Map()]));
  for (const one of list(research?.lists))
    for (const entry of list(one?.entries))
      if (entry?.id && !out[entry.kind]?.has(entry.id))
        out[entry.kind]?.set(entry.id, entry);
  return Object.fromEntries(
    KINDS.map((kind) => [kind, [...out[kind].values()]]),
  );
}

/** The lists without that favourite; the lists given stay as they are, for « Annuler ». */
export const unfollow = (research, kind, id) => ({
  ...research,
  lists: list(research?.lists).map((one) => ({
    ...one,
    entries: list(one?.entries).filter(
      (entry) => !(entry?.kind === kind && entry.id === id),
    ),
  })),
});

/** « Annuler »: that favourite back at its place in the lists that held it before; what was starred since stays (F1). */
export const restore = (research, before, kind, id) => ({
  ...research,
  lists: list(research?.lists).map((one) => {
    const is = (entry) => entry?.kind === kind && entry.id === id;
    const former = list(before.find((old) => old.id === one.id)?.entries),
      place = former.findIndex(is);
    return place < 0 || one.entries.some(is)
      ? one
      : {
          ...one,
          entries: [
            ...one.entries.slice(0, place),
            former[place],
            ...one.entries.slice(place),
          ],
        };
  }),
});

/** The favourite added to the current list, or the same lists when it is already in one (V4). */
export function follow(research, value) {
  const entry = value && cleanEntry(value);
  if (
    !entry?.id ||
    !KINDS.includes(entry.kind) ||
    followed(research)[entry.kind].some((one) => one.id === entry.id)
  )
    return research;
  const active = research.lists.some((one) => one.id === research.activeList)
    ? research.activeList
    : research.lists[0]?.id;
  return {
    ...research,
    lists: research.lists.map((one) =>
      one.id === active ? { ...one, entries: [...one.entries, entry] } : one,
    ),
  };
}

/** A published forecast, or null when its three shares do not make one match (F5). */
function chancesOf(forecast) {
  const { home, draw, away } = forecast || {};
  const shares = [home, draw, away];
  return shares.every((p) => finite(p) && p >= 0 && p <= 1) &&
    Math.abs(sum(shares) - 1) < 0.01
    ? { home, draw, away }
    : null;
}

/** The followed teams' next matches from /api/read/home-favourites, each once, soonest first (F2). */
export function upcomingMatches(personal, ids) {
  const seen = new Map();
  for (const { fixture, time } of list(personal?.upcoming)) {
    const side = (team) => ({
      id: team?.id,
      name: team?.name || "",
      imageUrl: team?.image_url || null,
      own: ids.has(team?.id),
    });
    const home = side(fixture?.home_team),
      away = side(fixture?.away_team);
    if (!fixture?.id || !(home.own || away.own)) continue;
    seen.set(fixture.id, {
      id: fixture.id,
      time,
      league: fixture.league?.id || null,
      leagueName: fixture.league?.name || "",
      home,
      away,
      chances: chancesOf(fixture.forecast),
    });
  }
  return [...seen.values()].sort((a, b) => a.time - b.time);
}

/** The chances of each final place, or null when they do not make one season. */
const placesOf = (places, size) =>
  Array.isArray(places) &&
  places.length >= size &&
  places.every((p) => finite(p) && p >= 0 && p <= 1) &&
  Math.abs(sum(places) - 1) < 0.01
    ? places
    : null;

/** One club's season from its league's calendar, official table and projection, or null without its league (F3). */
export function clubFigures(id, { matches, table, projection } = {}) {
  const own = list(matches)
    .filter((m) => m.home_team?.id === id || m.away_team?.id === id)
    .sort((a, b) => (a.time_utc || a.date).localeCompare(b.time_utc || b.date))
    .map((m) => {
      const home = m.home_team.id === id,
        [us, them] = home ? ["home", "away"] : ["away", "home"],
        odds = chancesOf(m.forecast);
      return {
        id: m.id,
        date: m.date,
        status: m.status,
        home,
        opponent: m[`${them}_team`],
        gf: m[`score_${us}`],
        ga: m[`score_${them}`],
        shares: odds && [odds[us], odds.draw, odds[them]],
      };
    });
  const row = list(table).find((one) => one.id === id);
  if (!own.length && !row) return null;
  const teams = list(projection?.teams),
    team = teams.find((one) => one.id === id),
    places = placesOf(team?.places, teams.length);
  return {
    rank: row?.position ?? null,
    points: row?.points ?? null,
    places,
    title: places ? places[0] : null,
    top4: places?.length > 4 ? sum(places.slice(0, 4)) : null,
    projected: team?.projectedPoints ?? null,
    form: own
      .filter((m) => m.status === "finished" && m.gf != null)
      .slice(-FORM)
      .map((m) => ({
        id: m.id,
        result: m.gf > m.ga ? "W" : m.gf < m.ga ? "L" : "D",
        score: `${m.gf}–${m.ga}`,
        opponent: m.opponent?.name || "",
      })),
    next: own.filter((m) => m.status === "not_started"),
  };
}

/** The chance that says most about a season: the title, the last three places, else the first four. */
export function outlookOf(figures) {
  const places = figures?.places;
  if (!places?.length) return null;
  if (places[0] >= 0.08) return { kind: "title", chance: places[0] };
  const low = sum(places.slice(-3));
  return places.length > 7 && low > 0.12
    ? { kind: "bottom3", chance: low }
    : { kind: "top4", chance: sum(places.slice(0, 4)) };
}

/** A player's last matches played, oldest first, from /api/read/player (F6). */
export function recentGrades(body, playerId) {
  const fixtures = new Map(list(body?.fixtures).map((f) => [f.id, f]));
  return list(body?.appearances)
    .filter((a) => a.playerId === playerId && a.minutes > 0)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, PLAYED)
    .reverse()
    .map((a) => {
      const { home_team: home, away_team: away } =
        fixtures.get(a.matchId) || {};
      return {
        id: a.matchId,
        date: a.date,
        league: a.leagueId ?? null,
        opponent: (home?.id === a.teamId ? away : home)?.name || "",
        grade: finite(a.grade) && a.minutes >= GRADE_MINUTES ? a.grade : null,
      };
    });
}

const ABSENCES = new Set(["injury", "illness", "suspension"]);

/** The absence he has today, or null; one without an end is over once he played after its first day (F7). */
export const absenceNow = (injuries, played, today) =>
  list(injuries).find(
    ({ kind, start, end }) =>
      ABSENCES.has(kind) &&
      start <= today &&
      (end ? end >= today : !played.some(({ date }) => date > start)),
  ) ?? null;

/** The three figures of the top, each null when nothing known makes it (F8). */
export function highlights({ matches, clubs, players }) {
  const best = (items, value) =>
    items.reduce(
      (top, item) => (!top || value(item) > value(top) ? item : top),
      null,
    );
  return {
    match: matches.find((m) => m.home.own && m.away.own) ?? matches[0] ?? null,
    title: best(
      clubs.filter((c) => c.figures?.title >= TOLD),
      (c) => c.figures.title,
    ),
    grade: best(
      players.flatMap((player) =>
        list(player.grades)
          .filter((match) => match.grade != null)
          .map((match) => ({ player, match })),
      ),
      ({ match }) => match.grade,
    ),
  };
}
