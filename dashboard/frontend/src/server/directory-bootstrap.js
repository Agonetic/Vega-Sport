// Server-side ISR bootstrap for strategic directory & ranking pages (OPT-3A).
// Seeds exact client `useResource` keys so cold SSR HTML paints real content without loading skeletons,
// while failing gracefully to `null` during offline builds or transient API outages.
import { awardRows } from "../services/award-rows.js";
import { PAGE_SIZE } from "../services/directory-report.js";
import { API_ORIGIN } from "../api-origin.js";
import { edgeKeyHeaders } from "./api-edge-key.js";
import { runWithDeadline } from "./bootstrap-deadline.js";
import {
  KEPT_GRACE_MS,
  pageReader,
  pageReads,
  readBeside,
} from "./page-read.js";
import { currentSeason } from "./report-data.js";
import {
  calendarPlace,
  seasonBounds,
  weekFilters,
} from "../services/calendar-week.js";
import { parisDay } from "../services/fixtures.js";
import { seasonLabel } from "../services/format.js";
import { archiveSeasons } from "../../../shared/archive.js";
import {
  clubsReadParams,
  compactGeneration,
  compactQuery,
  playerReadParams,
  supportsCompactRead,
} from "../services/compact-reads.js";
import { EMPTY_ADVANCED } from "../services/advanced-filters.js";
import {
  PLAYER_RANKINGS,
  playerDirectoryRanking,
} from "../services/player-leaderboard.js";
import { slimBootstrapManifest } from "../services/bootstrap-manifest.js";
import {
  FEATURED_EUROPE_IDS,
  openingSeason,
} from "../services/competition-selector.js";
import {
  SIMPLE_LEAGUES,
  standingsKey,
  standingsOfSeason,
} from "../services/competition-standings.js";
import { WORLD_CUP_ID } from "../services/cup-catalog.js";
import { SPORTSCORE_LEAGUES } from "../services/sportscore-standings.js";
import { leagueColumns, leagueColumnsKey } from "../services/season-board.js";
import { shownUntil } from "./shown-until.js";

const breakoutEntries = (body) =>
  (body?.rows || []).map((row) => ({ ...row, score: row.percentile }));
const normalizeLevelBody = (body) =>
  body
    ? {
        ...body,
        role: body.position ?? body.role ?? null,
        rows: (body.rows || []).map((r) => ({
          ...r,
          role: r.positionKey ?? r.role ?? null,
          roleRank: r.positionRank ?? r.roleRank ?? null,
        })),
      }
    : null;

const origin = process.env.NEXT_PUBLIC_API_ORIGIN || API_ORIGIN;
const BOOTSTRAP_BUDGET_MS = 1600;
// 2 × 100 matches (WEEK_LIMIT).
const CALENDAR_BOOTSTRAP_PAGES = 2;

const ROUTE_PATH = Object.freeze({
  "power-ranking": "/power-ranking",
  "classement-joueurs": "/classement-joueurs",
  competitions: "/competitions",
  nations: "/nations",
  matchs: "/matchs",
  archives: "/archives",
  clubs: "/clubs",
  joueurs: "/joueurs",
});

const serverJson = pageReader({
  origin,
  headers: edgeKeyHeaders,
  budgetMs: BOOTSTRAP_BUDGET_MS,
  revalidate: 300,
});

const quiet = (promise) => promise.catch(() => null);

/* What the page of one nation (/nations?id=) or of one league (/competitions?id=) opens on. */
// What a page made for the first time waits for it, from the start of its reads; the API gives up a read after 8 s.
const OWN_READ = Object.freeze({ waitMs: 200, budgetMs: 8000, keptS: 86_400 });
// Which columns a league's table has, and when its next match ends: neither changes within the hour.
const SEASON_READ = Object.freeze({ ...OWN_READ, revalidate: 3600 });
// Twice the largest nation of December 2026 (France, 200,000 characters).
const OWN_LARGEST = 400_000;

/** Only the leagues whose page opens on a table: a cup's page reads another body under the same key. */
function ownPath(kind, id, season) {
  if (kind === "nations")
    return `/api/nations/${id}?${new URLSearchParams({ season })}`;
  const league =
    kind === "competitions" &&
    (SPORTSCORE_LEAGUES[id] || SIMPLE_LEAGUES.has(id)) &&
    id !== WORLD_CUP_ID &&
    !FEATURED_EUROPE_IDS.includes(id);
  return league ? `/api/standings?competition=${id}` : null;
}

/** What the page of one nation or league opens on, or null when it is not what the page would show. `read()`: the body
 * asked at `ownPath`. The browser asks again as its code starts (time 0), and shows none of it past `until`. */
async function ownResources(
  kind,
  id,
  read,
  { manifest, season, asked, now, fetchJson },
) {
  const own = (key, value, matches, more) => ({
    resources: { [key]: value, ...more },
    resourceTimes: { [key]: 0 },
    resourceUntil: { [key]: shownUntil(matches, now) },
  });
  if (kind === "nations") {
    const nation = (await read())?.data;
    return season === asked &&
      nation?.id === id &&
      nation.season === season &&
      nation.matches?.length &&
      JSON.stringify(nation).length <= OWN_LARGEST
      ? own(`nation:${id}:${season}`, nation, nation.matches)
      : null;
  }
  const league = manifest.competitions?.find((item) => item.id === id);
  // The page reads a season other than the latest at another address.
  const latest = league?.seasons?.[0];
  if (
    !latest ||
    openingSeason(league, manifest, season, parisDay(now)) !== latest
  )
    return null;
  // As the browser asks for them (fixture-pages.js, forecasts.js).
  const [body, calendar, projected] = await Promise.all([
    read(),
    ...[
      `/api/fixtures/season?${new URLSearchParams({ league: id, season: String(latest).replace("-", "/"), detail: "nav" })}`,
      `/api/forecasts/season?${new URLSearchParams({ competition: id, season: seasonLabel(latest) })}`,
    ].map((path) => readBeside(fetchJson, path, SEASON_READ)()),
  ]);
  const matches = calendar?.data?.matches;
  // Without the season or the answer about its forecast, the table would open on columns it then changes.
  return matches?.length &&
    projected !== undefined &&
    standingsOfSeason(body, latest)?.tables?.some((table) => table.rows?.length)
    ? own(standingsKey(id, latest, manifest), body, matches, {
        [leagueColumnsKey(id, latest)]: leagueColumns(
          matches,
          body.tables[0].rows,
          projected,
        ),
      })
    : null;
}

async function readCalendarWeekServer(filters, fetchJson, signal) {
  if (!filters) return null;
  const matches = [];
  let cursor = null;
  let generation = null;
  let complete = false;
  for (let page = 0; page < CALENDAR_BOOTSTRAP_PAGES; page++) {
    const params = new URLSearchParams(filters);
    if (cursor) params.set("cursor", cursor);
    const body = await quiet(
      fetchJson(`/api/fixtures?${params.toString()}`, {
        revalidate: 120,
        signal,
      }),
    );
    if (!body?.data?.matches || !body?.pagination) return null;
    if (generation !== null && body.pagination.generation !== generation)
      return null;
    generation = body.pagination.generation;
    matches.push(...body.data.matches);
    cursor = body.pagination.nextCursor;
    if (!cursor) {
      complete = true;
      break;
    }
  }
  if (!matches.length && !complete) return null;
  const last = matches.at(-1)?.date || null;
  return { matches, complete, generation, last };
}

export async function prepareDirectoryBootstrap(
  kind,
  fetchJson = serverJson,
  now = Date.now(),
  // `rows: false`: the season and its competitions, without what the directory lists (a tool's page).
  // `id`: the nation or the competition whose own page this is.
  { timeoutMs, rows = true, id = "" } = {},
) {
  const page = ROUTE_PATH[kind];
  if (!page) return null;
  const effectiveTimeout =
    timeoutMs !== undefined
      ? timeoutMs
      : fetchJson === serverJson
        ? BOOTSTRAP_BUDGET_MS
        : 0;
  const { read: readJson, madeAt } = pageReads(fetchJson, now);
  try {
    const made = await runWithDeadline(
      async (signal) => {
        const canSpeculate = fetchJson === serverJson;
        const optimisticSeason = currentSeason(new Date(now));

        // 1-RTT parallel fetch: fire manifest alongside season-known directory queries.
        const manifestPromise = readJson("/api/dashboard/manifest", {
          revalidate: 60,
          signal,
        });
        const path = id && ownPath(kind, id, optimisticSeason);
        const own = path && readBeside(fetchJson, path, OWN_READ);
        let speculative = null;
        if (canSpeculate) {
          if (kind === "power-ranking") {
            speculative = Promise.all([
              quiet(
                readJson(
                  "/api/rankings/level?" +
                    new URLSearchParams({
                      season: optimisticSeason,
                      universe: "men",
                      limit: "50",
                      page: "1",
                    }),
                  { revalidate: 300, signal },
                ),
              ),
              quiet(
                readJson(
                  "/api/rankings/power?" +
                    new URLSearchParams({
                      kind: "clubs",
                      season: optimisticSeason,
                      limit: "200",
                    }),
                  { revalidate: 300, signal },
                ),
              ),
            ]);
          } else if (kind === "classement-joueurs") {
            speculative = Promise.all([
              quiet(
                readJson(
                  "/api/rankings/award?" +
                    new URLSearchParams({
                      season: optimisticSeason,
                      limit: "30",
                    }),
                  { revalidate: 300, signal },
                ),
              ),
              quiet(
                readJson(
                  "/api/rankings/breakouts?" +
                    new URLSearchParams({ season: optimisticSeason }),
                  { revalidate: 300, signal },
                ),
              ),
            ]);
          } else if (kind === "nations") {
            speculative = quiet(
              readJson(
                `/api/nations?${new URLSearchParams({ season: optimisticSeason })}`,
                {
                  revalidate: 300,
                  signal,
                },
              ),
            );
          } else if (kind === "archives") {
            speculative = Promise.all([
              quiet(
                readJson("/api/archives/index?kind=results", {
                  revalidate: 3600,
                  signal,
                }),
              ),
              quiet(
                readJson("/api/archives/index?kind=goals", {
                  revalidate: 3600,
                  signal,
                }),
              ),
            ]);
          }
        }

        const manifest = await manifestPromise;
        if (!manifest || typeof manifest !== "object") return null;

        const season = manifest.defaultSeason || optimisticSeason;
        const generation =
          manifest.publicationVersion || manifest.scouting?.sourceDigest || "";
        const resources = {
          manifest: slimBootstrapManifest(manifest, {
            activeSeason: season,
            keepClubCountries: kind === "clubs" || kind === "competitions",
          }),
        };
        if (!rows) return { resources, state: { page, season } };
        const opening =
          own &&
          quiet(
            ownResources(kind, id, own, {
              manifest,
              season,
              asked: optimisticSeason,
              now,
              fetchJson,
            }),
          );

        if (kind === "power-ranking") {
          const [playersBody, clubsBody] =
            speculative && season === optimisticSeason
              ? await speculative
              : await Promise.all([
                  quiet(
                    readJson(
                      "/api/rankings/level?" +
                        new URLSearchParams({
                          season,
                          universe: "men",
                          limit: "50",
                          page: "1",
                        }),
                      { revalidate: 300, signal },
                    ),
                  ),
                  quiet(
                    readJson(
                      "/api/rankings/power?" +
                        new URLSearchParams({
                          kind: "clubs",
                          season,
                          limit: "200",
                        }),
                      { revalidate: 300, signal },
                    ),
                  ),
                ]);
          if (playersBody) {
            resources[`power-ranking:all:${season}:men:all:1`] =
              normalizeLevelBody(playersBody);
          }
          if (clubsBody?.rows) {
            resources[`power-ranking:clubs:${season}`] = clubsBody.rows;
          }
        } else if (kind === "classement-joueurs") {
          let rawAward, breakoutsBody;
          if (speculative && season === optimisticSeason) {
            [rawAward, breakoutsBody] = await speculative;
          } else {
            [rawAward, breakoutsBody] = await Promise.all([
              quiet(
                readJson(
                  "/api/rankings/award?" +
                    new URLSearchParams({ season, limit: "30" }),
                  { revalidate: 300, signal },
                ),
              ),
              quiet(
                readJson(
                  "/api/rankings/breakouts?" + new URLSearchParams({ season }),
                  { revalidate: 300, signal },
                ),
              ),
            ]);
          }
          const awardBody = rawAward?.rows
            ? { rows: awardRows(rawAward) }
            : await quiet(
                readJson(
                  "/api/rankings/level?" +
                    new URLSearchParams({
                      season,
                      universe: "men",
                      limit: "30",
                    }),
                  { revalidate: 300, signal },
                ),
              ).then((fallback) =>
                fallback?.rows
                  ? {
                      rows: fallback.rows.map((row) => ({
                        ...row,
                        rankingSource: "level",
                      })),
                    }
                  : null,
              );
          if (awardBody?.rows) {
            resources[`power-ranking:players:${season}`] = awardBody.rows;
          }
          if (breakoutsBody) {
            resources[`power-ranking:breakouts:${season}`] =
              breakoutEntries(breakoutsBody);
          }
        } else if (kind === "nations") {
          const nationsBody =
            speculative && season === optimisticSeason
              ? await speculative
              : await quiet(
                  readJson(`/api/nations?${new URLSearchParams({ season })}`, {
                    revalidate: 300,
                    signal,
                  }),
                );
          if (nationsBody?.data) {
            resources[`nations:${season}`] = nationsBody.data;
          }
        } else if (kind === "competitions") {
          const cups = await quiet(
            readJson("/api/cup-index?kind=supplemental", {
              revalidate: 300,
              signal,
            }),
          );
          if (cups) resources["supplemental-cup-index"] = cups;
        } else if (kind === "matchs") {
          const bounds = seasonBounds(manifest, season);
          const place = calendarPlace({ today: parisDay(now), bounds });
          const filters = weekFilters({
            manifest,
            season,
            focus: "europe",
            league: "all",
            query: "",
            range: place.week,
          });
          if (filters) {
            const weekData = await readCalendarWeekServer(
              filters,
              readJson,
              signal,
            );
            if (weekData) {
              resources[
                `calendar-week:${generation}:${JSON.stringify(filters)}:0`
              ] = weekData;
            }
          }
        } else if (kind === "archives") {
          const [resultsIndex, goalsIndex] = speculative
            ? await speculative
            : await Promise.all([
                quiet(
                  readJson("/api/archives/index?kind=results", {
                    revalidate: 3600,
                    signal,
                  }),
                ),
                quiet(
                  readJson("/api/archives/index?kind=goals", {
                    revalidate: 3600,
                    signal,
                  }),
                ),
              ]);
          if (resultsIndex || goalsIndex) {
            resources[`archive:indexes:${generation}`] = archiveSeasons(
              resultsIndex,
              goalsIndex,
            );
          }
        } else if (kind === "clubs") {
          if (supportsCompactRead(manifest, "clubs")) {
            const params = clubsReadParams(manifest, { season });
            const { versioned: versionedClubs, ...named } = params;
            const compactGen = params.generation;
            const httpQuery = compactQuery({
              ...named,
              ...(versionedClubs ? { generation: undefined } : {}),
              ...(manifest.capabilities?.resolvedMedia ? { media: 1 } : {}),
            });
            const body = await quiet(
              readJson(`/api/read/clubs?${httpQuery}`, {
                revalidate: 300,
                signal,
              }),
            );
            if (body?.data) {
              if (versionedClubs && compactGen && body.meta) {
                body.meta = { ...body.meta, generation: String(compactGen) };
              }
              resources[`compact:clubs:${compactQuery(params)}:`] = body;
              if (body.media)
                return {
                  resources,
                  state: { page, season },
                  media: body.media,
                };
            }
          }
        } else if (kind === "joueurs") {
          if (supportsCompactRead(manifest, "players")) {
            const compactGen = compactGeneration(manifest);
            const filters = {
              query: "",
              league: "all",
              leagues: [],
              minutes: 1,
              basis: "perMatch",
              ranking: "",
              match: "all",
              advanced: EMPTY_ADVANCED,
            };
            const ranking = playerDirectoryRanking(filters, true, true);
            const sort = PLAYER_RANKINGS[ranking]?.sort || {
              key: "grade",
              direction: "desc",
            };
            const params = playerReadParams(
              { manifest, season, focus: "europe", filters },
              { sort, ranking, page: 1, limit: PAGE_SIZE },
            );
            const clock = params.generation ? "" : compactGen;
            const httpQuery = compactQuery({
              ...params,
              ...(manifest.capabilities?.resolvedMedia ? { media: 1 } : {}),
            });
            const body = await quiet(
              readJson(`/api/read/players?${httpQuery}`, {
                revalidate: 300,
                signal,
              }),
            );
            if (body?.data) {
              resources[`compact:players:${compactQuery(params)}:${clock}`] =
                body;
              if (body.media)
                return {
                  resources,
                  state: { page, season },
                  media: body.media,
                };
            }
          }
        }

        const seeded = await opening;
        return {
          ...seeded,
          resources: { ...resources, ...seeded?.resources },
          state: { page, season },
        };
      },
      effectiveTimeout,
      null,
      { graceMs: KEPT_GRACE_MS },
    );
    return made && { ...made, now, createdAt: madeAt() };
  } catch {
    return null;
  }
}
