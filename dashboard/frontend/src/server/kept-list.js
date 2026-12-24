// The lists the site keeps ready for its tools (app/api/finds, app/api/styles; docs/FAILURE_MODES_TOOLS.md,
// SP-6 to SP-10): static answers, renewed behind the reader.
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
import { edgeKeyHeaders } from "./api-edge-key.js";

const origin = process.env.NEXT_PUBLIC_API_ORIGIN || API_ORIGIN;
const BUDGET_MS = 9000;
const LEAGUES = EUROPE_FOCUS.slice(0, 5);

const reader = () => {
  const signal = AbortSignal.timeout(BUDGET_MS);
  return (address) =>
    fetch(new URL(address, origin), {
      headers: { Accept: "application/json", ...edgeKeyHeaders() },
      signal,
    });
};
async function json(response) {
  const answer = await response;
  if (!answer.ok) throw new Error(`API ${answer.status}`);
  return answer.json();
}

/** The players of a role; null when the address asks for none. */
export async function keptFinds(season, role) {
  const asked = asksFor(season, role);
  if (!asked) return null;
  const body = await json(reader()(findsQuery(asked.season, asked.role)));
  return pack(body?.data?.players, asked.role);
}

/** The clubs' styles and levels; null when the address asks for no season. */
export async function keptStyles(asked) {
  const season = seasonAsked(asked);
  if (!season) return null;
  const fetcher = reader(),
    manifest = await json(fetcher("/api/dashboard/manifest")),
    publication = publicationOf({ manifest, season });
  if (!publication.whole) throw new Error("No league read");
  return packStyles(
    await Promise.all(
      LEAGUES.map((league) =>
        readLeagueCohort(league, publication, () => {}, { fetcher }),
      ),
    ),
    LEAGUES,
  );
}

/** A kept list as its route answers it. */
export async function keptAnswer(list) {
  try {
    const kept = await list;
    return kept
      ? Response.json(kept)
      : Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    // Thrown, the last list stays in place. A build has none, and must not fail for it: the browser then asks
    // the API itself until the next renewal.
    if (process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD)
      return Response.json({ failed: true });
    throw error;
  }
}
