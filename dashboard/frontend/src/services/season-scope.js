/** The archive test and the short name of a competition, on their own: a player's page and the rankings read them without
 * the code of the home (home-insights.js, which gives them too). */
import { parisDay } from "./fixtures.js";
const SHORT_NAMES = {
  l_4WFCIZ: "PL",
  l_0ErfuF: "LIGA",
  l_1Isor4: "BUN",
  l_0ALvwF: "SA",
  l_3FJFUl: "L1",
  l_4QexZg: "POR",
  l_4H43wr: "ERE",
  l_0bfbkO: "LDC",
  l_38d9HA: "LE",
  l_2WZ2tt: "LC",
};
export const shortCompetition = (id, name = "") =>
  SHORT_NAMES[id] ||
  String(name)
    .replace(/[^A-Za-zÀ-ÿ0-9 ]/g, "")
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 4)
    .toUpperCase();
/** A calendar-year season may still be active beside a split-year season. */
export function archiveSeason(season, defaultSeason, now) {
  return Boolean(
    season &&
    defaultSeason &&
    season < defaultSeason &&
    season !== parisDay(now).slice(0, 4),
  );
}
