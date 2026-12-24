// The clubs of « Styles de jeu »: seven measures and a level each, worked out once by the site for everyone
// (app/api/styles, docs/FAILURE_MODES_TOOLS.md SP-10).
import { leagueLevels } from "./club-evolution.js";

export const STYLE_KEYS = [
  "possession",
  "fieldTilt",
  "directness",
  "ppda",
  "crosses",
  "setShare",
  "defActions",
];

/** What the map is drawn from (style-atlas.js), out of the leagues' cohorts. */
export const styleEntries = (cohorts) =>
  cohorts.flatMap(({ league, clubs }) => {
    const { level } = leagueLevels(clubs);
    return clubs.map(({ id, name, imageUrl, values }) => ({
      club: { id, name, imageUrl, league: { id: league.id }, values },
      level: level.get(id),
    }));
  });

/** `leagues`: all of those the map compares; none may be missing. */
export function packStyles(cohorts, leagues) {
  if (
    !leagues.every(
      (l) => cohorts?.find((c) => c.league.id === l.id)?.clubs.length,
    )
  )
    throw Object.assign(new Error("No clubs"), { absent: true });
  return {
    clubs: styleEntries(cohorts).map(({ club, level }) => [
      club.id,
      club.name,
      club.imageUrl,
      club.league.id,
      level,
      ...STYLE_KEYS.map((key) => club.values[key]),
    ]),
  };
}

export function unpackStyles(body) {
  if (!body?.clubs?.length) throw new Error("No clubs");
  return body.clubs.map(([id, name, imageUrl, league, level, ...values]) => ({
    club: {
      id,
      name,
      imageUrl,
      league: { id: league },
      values: Object.fromEntries(STYLE_KEYS.map((key, i) => [key, values[i]])),
    },
    level,
  }));
}
