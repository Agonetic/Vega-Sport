/**
 * The first rows of the clubs' board, for the page's HTML: the browser reads the 570 KB they come from once all its
 * code has started.
 */
import { buildEuropePoolFromSummary } from "../../../shared/europe-pool.js";
import { DEFAULT_LANGUAGE, normalizeLanguage } from "../i18n/config.js";
import { loadServerDetails } from "../i18n/details-server.js";
import {
  CLUB_TABLE_TEXTS,
  firstClubsKey,
  ratedClubs,
  sortClubs,
} from "../services/club-board.js";
import { serverJson } from "./directory-bootstrap.js";
import { readBeside } from "./page-read.js";
import { currentSeason } from "./report-data.js";

// What a page made for the first time waits for them, from the start of its reads; the API gives up a read after 8 s.
const READ = Object.freeze({ waitMs: 300, budgetMs: 8000, keptS: 86_400 });
// A page kept by the hosting can be served much later: past this, the clubs have played again (a skeleton, as before).
const SHOWN_MS = 12 * 3600_000;
// The HTML draws 14 rows; a tall window has room for more.
const ROWS = 24;

/** The board's rows from its two reads, with what its table draws; null when they do not fill it. */
export function firstClubs(summary, ranking) {
  if (!summary?.clubs?.length || !ranking?.length) return null;
  const { clubs } = buildEuropePoolFromSummary(summary);
  const rows = sortClubs(ratedClubs(clubs, ranking), "score", -1)
    .slice(0, ROWS)
    .map(({ id, name, imageUrl, league, leaguePosition, ...club }) => {
      const { matches, w, d, l } = club.record;
      const { ppm, xg, xga } = club.values;
      return {
        id,
        name,
        imageUrl,
        league: { name: league.name },
        leaguePosition,
        record: { matches, w, d, l },
        values: { ppm, xg, xga },
        score: club.score,
      };
    });
  return rows.length === ROWS && rows.every((row) => row.score != null)
    ? { total: clubs.length, rows }
    : null;
}

/**
 * Starts the reads. The function returned adds the rows, and the table's texts in the page's language, to the page's
 * bootstrap: as it is, without them, when they are late, refused, or not those the page would show.
 */
export function readFirstClubs(lang, fetchJson = serverJson, now = Date.now()) {
  const season = currentSeason(new Date(now));
  const read = (path, query) =>
    readBeside(fetchJson, `${path}?${new URLSearchParams(query)}`, READ);
  const summary = read("/api/clubs/europe/summary", { season });
  const ranking = read("/api/rankings/power", {
    kind: "clubs",
    season,
    limit: "200",
  });
  const pageLang = normalizeLanguage(lang) || DEFAULT_LANGUAGE;
  const details = loadServerDetails(pageLang);
  return async (bootstrap) => {
    if (bootstrap?.resources?.manifest?.defaultSeason !== season)
      return bootstrap;
    try {
      const first = firstClubs(
        (await summary())?.data,
        (await ranking())?.rows,
      );
      const texts = await details;
      return first
        ? {
            ...bootstrap,
            resources: {
              ...bootstrap.resources,
              [firstClubsKey(season)]: {
                ...first,
                until: now + SHOWN_MS,
                lang: pageLang,
                texts: Object.fromEntries(
                  CLUB_TABLE_TEXTS.map((key) => [key, texts[key]]),
                ),
              },
            },
          }
        : bootstrap;
    } catch {
      return bootstrap;
    }
  };
}
