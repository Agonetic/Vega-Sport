/**
 * The tables of the leagues that split and have no usable official source, worked out from their matches
 * (docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md, D). The calendar tells the phases: every club meets
 * every other `meetings` times, then each plays its own group, all its points kept.
 */
export const SPLIT_LEAGUES = Object.freeze({
  // Cyprus: a double round-robin, then the first six and the others apart.
  l_v0000286: { meetings: 2, stages: ["regular", "playoffs"], groups: ["Championship Round", "Relegation Round"] },
  // Malta: an opening and a closing round, each a single round-robin and then two groups of six.
  l_v0000310: { meetings: 1, halves: ["apertura", "clausura"], groups: ["Championship Round", "Relegation Round"] },
  // New Zealand: regional leagues, then the national championship, a single round-robin and its final.
  l_v0000314: { meetings: 1, championship: true },
});

const pairOf = (m) => (m.home.id < m.away.id ? `${m.home.id}|${m.away.id}` : `${m.away.id}|${m.home.id}`);
const clubsOf = (matches) => new Map(matches.flatMap((m) => [[m.home.id, m.home], [m.away.id, m.away]]));
const settled = (m) => (m.status === "finished" || m.status === "awarded") && Number.isInteger(m.home.score) && Number.isInteger(m.away.score);

/** The rows of the clubs of `among` over `matches`, ranked by points, goal difference and goals, from `first`. */
function ranked(matches, among, first = 1) {
  const rows = new Map([...among].map(([id, club]) => [id, { id, name: club.name, imageUrl: club.imageUrl ?? null, uefaId: null, played: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, points: 0 }]));
  for (const m of matches) {
    if (!settled(m)) continue;
    for (const [side, other] of [[m.home, m.away], [m.away, m.home]]) {
      const row = rows.get(side.id);
      if (!row) continue;
      row.played += 1;
      row.goalsFor += side.score;
      row.goalsAgainst += other.score;
      if (side.score > other.score) (row.wins += 1), (row.points += 3);
      else if (side.score === other.score) (row.draws += 1), (row.points += 1);
      else row.losses += 1;
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, difference: row.goalsFor - row.goalsAgainst }))
    .sort((a, b) => b.points - a.points || b.difference - a.difference || b.goalsFor - a.goalsFor || a.name.localeCompare(b.name, "en"))
    .map((row, n) => ({ ...row, position: first + n }));
}

/** The first `meetings` matches of every pair, null when the calendar does not hold them all. */
function roundRobin(matches, meetings) {
  const met = new Map(), clubs = clubsOf(matches), phase = matches.filter((m) => {
    const key = pairOf(m), n = met.get(key) ?? 0;
    met.set(key, n + 1);
    return n < meetings;
  });
  return phase.length === (meetings * clubs.size * (clubs.size - 1)) / 2 ? phase : null;
}

/** The matches that follow a round-robin while each club stays in its group: until a pair meets again or two groups meet. */
function groupPhase(matches, size) {
  const group = new Map(), met = new Set(), phase = [], find = (id) => group.get(id) ?? [id];
  for (const m of matches) {
    const joined = [...new Set([...find(m.home.id), ...find(m.away.id)])];
    if (joined.length > size || met.has(pairOf(m) + m.home.id)) break;
    met.add(pairOf(m) + m.home.id);
    for (const id of joined) group.set(id, joined);
    phase.push(m);
  }
  return { phase, groups: [...new Set(group.values())] };
}

/** One championship: its round-robin, and the group phase once drawn. Null when the calendar does not follow the format. */
function championship(matches, meetings, halves = false) {
  const first = roundRobin(matches, meetings);
  if (!first) return null;
  const clubs = clubsOf(first), rest = matches.filter((m) => !first.includes(m));
  // In a season of two halves, a group meets once and the next half follows; else the group phase is all that is left.
  const once = [];
  if (halves) {
    const met = new Set();
    for (const m of rest) {
      if (met.has(pairOf(m))) break;
      met.add(pairOf(m));
      once.push(m);
    }
  }
  const { phase, groups } = groupPhase(halves ? once : rest, Math.max(6, clubs.size - 6));
  const whole = groups.length === 2 && groups[0].length + groups[1].length === clubs.size;
  return { clubs, first, second: whole ? phase : [], groups: whole ? groups : [], rest: whole ? rest.slice(phase.length) : rest };
}

function tablesOf({ clubs, first, second, groups }, names, stage, regular) {
  const table = (name, rows, of) => ({ name, rows, ...(of && { stage: of }) });
  const whole = ranked(first, clubs);
  if (!groups.length || !second.some(settled)) return [table("", whole, regular ?? stage)];
  // The group of the leader first; the places go on from one group to the next.
  const place = new Map(whole.map((row) => [row.id, row.position]));
  const ordered = [...groups].sort((a, b) => Math.min(...a.map((id) => place.get(id))) - Math.min(...b.map((id) => place.get(id))));
  let from = 1;
  const split = ordered.map((ids, n) => {
    const rows = ranked([...first, ...second], new Map(ids.map((id) => [id, clubs.get(id)])), from);
    from += rows.length;
    return table(names[n], rows, stage);
  });
  return regular ? [...split, table("", whole, regular)] : split;
}

/**
 * The tables of a season of `league`, the running phase first, as /api/standings gives them; null when its matches do not
 * follow the known format, or when a result is missing for more than a week (nothing is then shown). `matches`: [{day, status,
 * home: {id, name, imageUrl, score}, away}], `today`: "2026-12-24".
 */
export function splitTables(league, matches, today) {
  const format = SPLIT_LEAGUES[league];
  if (!format) return null;
  const played = matches.filter((m) => m.status !== "canceled").sort((a, b) => a.day.localeCompare(b.day) || String(a.id).localeCompare(String(b.id)));
  const week = new Date(Date.parse(today) - 7 * 86_400_000).toISOString().slice(0, 10);
  if (!played.some(settled) || played.some((m) => m.day < week && !settled(m) && m.status !== "postponed")) return null;
  if (format.championship) {
    // The last matches of the season that make a whole round-robin, with or without its final.
    for (const day of new Set(played.map((m) => m.day))) {
      const late = played.filter((m) => m.day >= day);
      for (const phase of [late, late.slice(0, -1)]) {
        const clubs = clubsOf(phase);
        if (clubs.size > 5 && phase.length === (clubs.size * (clubs.size - 1)) / 2 && new Set(phase.map(pairOf)).size === phase.length)
          return phase.some(settled) ? [{ name: "", rows: ranked(phase, clubs) }] : null;
      }
    }
    return null;
  }
  if (!format.halves) {
    const found = championship(played, format.meetings);
    return found && tablesOf(found, format.groups, format.stages[1], format.stages[0]);
  }
  const opening = championship(played, format.meetings, true);
  if (!opening) return null;
  const closing = opening.groups.length && opening.rest.some(settled) ? championship(opening.rest, format.meetings, true) : null;
  if (opening.rest.some(settled) && opening.groups.length && !closing) return null;
  return [...(closing ? tablesOf(closing, format.groups, format.halves[1]) : []), ...tablesOf(opening, format.groups, format.halves[0])];
}
