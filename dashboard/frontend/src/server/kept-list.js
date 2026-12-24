// The lists the site keeps ready for its tools (app/api/finds, app/api/styles; docs/FAILURE_MODES_TOOLS.md,
// SP-6 to SP-14): static answers, renewed behind the reader.
//
// Anyone can ask for any address: what is read is bounded by the seasons the API publishes, a failure is not
// tried again at once, and the reads go without the server's own key, under the API's limit.
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import { API_ORIGIN } from "../api-origin.js";
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { publicationOf, readLeagueCohort } from "../services/club-scout.js";
import {
  asksFor,
  findsQuery,
  pack,
  seasonAsked,
} from "../services/finds-list.js";
import { packStyles } from "../services/styles-list.js";

const origin = process.env.NEXT_PUBLIC_API_ORIGIN || API_ORIGIN;
const BUDGET_MS = 9000,
  PAUSE_MS = 60_000;
const LEAGUES = EUROPE_FOCUS.slice(0, 5);

const reader = () => {
  const signal = AbortSignal.timeout(BUDGET_MS);
  return (address, options) =>
    fetch(new URL(address, origin), {
      ...options,
      headers: { Accept: "application/json" },
      signal,
    });
};
async function json(answer) {
  const response = await answer;
  if (!response.ok)
    throw Object.assign(new Error(`API ${response.status}`), {
      status: response.status,
    });
  return response.json();
}

const running = new Map(),
  failed = new Map();
/** One read at a time for a name, and none for a minute after a failure. The names are few: see keptAnswer. */
function once(name, now, read) {
  if (now < (failed.get(name) || 0))
    return Promise.reject(new Error(`${name}: failed a moment ago`));
  if (!running.has(name))
    running.set(
      name,
      read()
        .catch((error) => {
          if (!isAbsent(error)) failed.set(name, now + PAUSE_MS);
          throw error;
        })
        .finally(() => running.delete(name)),
    );
  return running.get(name);
}
/** The API answered, and there is nobody to list: as good an answer as a list. */
const isAbsent = (error) =>
  error?.absent === true || error?.status === 400 || error?.status === 404;

const readFindsList = async (season, role) =>
  pack((await json(reader()(findsQuery(season, role))))?.data?.players, role);

async function readStylesList(season, manifest) {
  const publication = publicationOf({ manifest, season });
  if (!publication.whole) throw new Error("No league read");
  const fetcher = reader();
  return packStyles(
    await Promise.all(
      LEAGUES.map((league) =>
        readLeagueCohort(league, publication, () => {}, { fetcher }),
      ),
    ),
    LEAGUES,
  );
}

/** The players of a role (`role` named), or the clubs' styles. Null: nothing the site could keep. */
async function read({ season: text, role }, now) {
  const season = seasonAsked(text);
  if (!season || (role !== undefined && !asksFor(text, role))) return null;
  const manifest = await once("manifest", now, () =>
    json(reader()("/api/dashboard/manifest", { next: { revalidate: 300 } })),
  );
  if (!manifest.seasons?.some((s) => s.id === season)) return null;
  return once(`${season} ${role || "styles"}`, now, () =>
    role ? readFindsList(season, role) : readStylesList(season, manifest),
  ).catch((error) => (isAbsent(error) ? null : Promise.reject(error)));
}

/** A kept list as its route answers it. */
export async function keptAnswer(asked, { clock = Date.now } = {}) {
  try {
    const list = await read(asked, clock());
    return list
      ? Response.json(list)
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    // Thrown, the last list stays in place. A build has none, and must not fail for it: the browser then asks
    // the API itself until the next renewal.
    if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD)
      return Response.json({ failed: true });
    throw error;
  }
}
