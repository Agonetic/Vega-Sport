/* Where a player fits: his role index against the regulars at his position
 * in every club of a league.
 *
 * Index: the same role for everyone, or each player's best in overview mode,
 * ranked against every player of the same position group in the cohort read
 * (Top 7 Europe + UEFA by default).
 * Squad level: minutes-weighted index of the club's regulars at that
 * position, the most used players, as many as a usual line-up fields.
 * Clubs come from the published clubs read, players from the cohort read. */
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { roleAssessments } from "./scouting.js";

/** Index points either side of the squad level that still read « au niveau ». */
export const LEVEL_MARGIN = 5;
/** Below this many minutes a verdict can still move a lot. */
export const SHORT_SAMPLE_MINUTES = 900;
/** Regulars counted per position group in a usual line-up. */
export const REGULARS = { G: 1, D: 4, M: 3, O: 3 };

export const TIERS = [
  { id: "above", label: "Au-dessus du niveau de l’effectif" },
  { id: "level", label: "Au niveau de l’effectif" },
  { id: "below", label: "En dessous du niveau de l’effectif" },
  { id: "unknown", label: "Effectif non mesurable" },
];

/** Best role index, distinct from the published season score. */
export function vegaIndex(profile, cohorts) {
  const best = roleAssessments(profile, cohorts).find(
    (role) => role.value != null,
  );
  return best ? { value: best.value, label: best.label, id: best.id } : null;
}

/** The seven Top 7 championships published for the season, in focus order. */
export function projectionLeagues(manifest, season) {
  const published = new Set(
    (manifest?.seasons || [])
      .find((item) => item.id === season)
      ?.chunks?.map((chunk) => chunk.leagueId) || [],
  );
  return EUROPE_FOCUS.filter(
    (league) => league.country !== "UEFA" && published.has(league.id),
  );
}

/** Championship of a club from the clubs read (its counted competitions). */
export function clubLeagueId(club, leagueIds) {
  return (
    Object.keys(club?.competitionCounts || {}).find((id) =>
      leagueIds.has(id),
    ) || null
  );
}

/** Championship of the player: his club's, else the first one he played in. */
export function homeLeagueId(clubs, profile, teamId, leagues) {
  const ids = new Set(leagues.map((league) => league.id));
  const own = clubLeagueId(
    clubs.find((club) => club.id === teamId),
    ids,
  );
  if (own) return own;
  return (profile.leagueIds || []).find((id) => ids.has(id)) || null;
}

const clubOf = (peer) => peer.latest?.teamId || peer.teamIds?.at(-1) || null;

/**
 * The clubs of one championship sorted into tiers, each with its players at
 * the position and the player's place among them.
 */
export function levelCompatibility({
  profile,
  cohorts,
  clubs,
  teamId,
  roleId,
}) {
  const group = profile.role?.group;
  const peers = cohorts.groups.get(group)?.profiles || [];
  const evaluate = (player) => {
    if (!roleId) return vegaIndex(player, cohorts);
    return (
      roleAssessments(player, cohorts).find(
        (role) => role.id === roleId && role.value != null,
      ) ?? null
    );
  };
  const own = evaluate(profile);
  const value = own?.value ?? null;

  const byClub = new Map();
  for (const peer of peers) {
    if (peer.id === profile.id) continue;
    const club = clubOf(peer);
    if (!club) continue;
    if (!byClub.has(club)) byClub.set(club, []);
    byClub.get(club).push(peer);
  }
  const rows = clubs
    .filter((club) => club.id !== teamId)
    .map((club) => {
      const members = byClub.get(club.id) || [];
      const squad = members
        .map((peer) => ({
          id: peer.id,
          name: peer.name,
          minutes: peer.minutes,
          index: evaluate(peer),
        }))
        .filter((row) => row.index)
        .sort((a, b) => b.minutes - a.minutes);
      const regulars = squad.slice(0, REGULARS[group] || 3);
      const weight = regulars.reduce((sum, row) => sum + row.minutes, 0);
      const level = weight
        ? regulars.reduce(
            (sum, row) => sum + row.index.value * row.minutes,
            0,
          ) / weight
        : null;
      const gap = level == null || value == null ? null : value - level;
      return {
        id: club.id,
        name: club.name,
        imageUrl: club.imageUrl,
        squad,
        missing: members.length - squad.length,
        regulars: new Set(regulars.map((row) => row.id)),
        level,
        gap,
        tier:
          gap == null
            ? "unknown"
            : gap > LEVEL_MARGIN
              ? "above"
              : gap < -LEVEL_MARGIN
                ? "below"
                : "level",
        short:
          regulars.length > 0 &&
          weight / regulars.length < SHORT_SAMPLE_MINUTES,
        place:
          value == null
            ? null
            : squad.filter((row) => row.index.value > value).length + 1,
        depth: squad.length + 1,
      };
    })
    .sort(
      (a, b) =>
        (b.gap ?? -Infinity) - (a.gap ?? -Infinity) ||
        a.name.localeCompare(b.name, "fr"),
    );
  return {
    own,
    group,
    short: profile.minutes < SHORT_SAMPLE_MINUTES,
    clubs: rows,
    tiers: TIERS.map((tier) => ({
      ...tier,
      clubs: rows.filter((club) => club.tier === tier.id),
    })).filter((tier) => tier.clubs.length || tier.id !== "unknown"),
  };
}

// Use the same regulars and minutes weights as the club-level index,
// including for the mean of the players' individual passing percentages.
export function roleComparison(own, club) {
  const regulars = club.squad.filter((p) => club.regulars.has(p.id));
  if (!own?.parts || !regulars.length) return null;
  const distance = (p) =>
    own.parts.reduce(
      (d, part, i) => d + Math.abs(part.score - p.index.parts[i].score),
      0,
    );
  const closest = regulars.reduce((a, b) =>
    distance(a) <= distance(b) ? a : b,
  );
  const minutes = regulars.reduce((sum, p) => sum + p.minutes, 0);
  const parts = own.parts.map((part, i) => {
    const average =
      regulars.reduce((sum, p) => sum + p.index.parts[i].value * p.minutes, 0) /
      minutes;
    return {
      key: part.key,
      player: part.value,
      rival: closest.index.parts[i].value,
      average,
    };
  });
  // A complementary profile must supply a relative strength the player
  // lacks and have a relative weakness on another axis of the same role.
  const complement = regulars
    .filter((p) => p.id !== closest.id)
    .flatMap((p) => {
      const gaps = own.parts
        .map((part, i) => ({
          key: part.key,
          gap: p.index.parts[i].score - part.score,
        }))
        .sort((a, b) => b.gap - a.gap);
      const strength = gaps[0],
        weakness = gaps.at(-1);
      const margin = Math.min(strength.gap, -weakness.gap);
      return margin > LEVEL_MARGIN
        ? [
            {
              name: p.name,
              strength: strength.key,
              weakness: weakness.key,
              margin,
            },
          ]
        : [];
    })
    .sort((a, b) => b.margin - a.margin)[0];
  return { closest, parts, complement };
}
