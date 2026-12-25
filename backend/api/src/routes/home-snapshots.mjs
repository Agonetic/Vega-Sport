/**
 * The homes everyone opens, kept ready (migration 270, docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md): what the worker
 * (backend/vega/home_snapshots.py) asks the read API to keep. The read API reads them itself, as vega_read and with the code it
 * serves with, so the worker's image holds none of its files (GH158-a) and a kept home is the live answer, no other. The read
 * of a kept home is home.mjs's.
 */
import { europeFocusIds } from "../../../../dashboard/shared/competition-scope.js";
import { REPRESENTATION } from "../data-versions.mjs";
import { reject, send, validateParams } from "../http.mjs";
import { composeHome, HOME_MAX_BYTES, HOME_SNAPSHOT_RENEW_MS, homeScopeKey, homeVersion } from "./home.mjs";
import { keyMatches } from "./ops.mjs";
import { createSystemRoute } from "./system.mjs";

// What the envelope needs of the publication (publication.mjs, readResponse) and the answer's time to live.
const META = ["generation", "published_at", "source_retrieved_at", "latest_source_retrieved_at", "start_date", "end_date", "partition_count", "missing_watermarks", "next_change"];

/** The scopes kept ready, as the site asks for them (home-bootstrap.js): the season it opens on and the one before, for
 * every competition and for Top 7 Europe + UEFA. */
export function homeSnapshotScopes(manifest) {
  const season = manifest?.defaultSeason;
  if (!season) return [];
  const before = manifest.seasons.map((s) => s.id).filter((id) => id.length === season.length && id < season).sort().pop();
  const europe = [...europeFocusIds(manifest)].sort();
  return [season, ...(before ? [before] : [])].flatMap((id) => [null, europe].map((leagueIds) => ({ scope: { season: id, leagueIds }, archive: id !== season })));
}

/**
 * GET /api/ops/home-snapshots/{n}: the nth scope, read live, for the worker that keeps it. Without `body`, the home held is
 * still the current one: only its date is to be written. Behind the status page's key and never cached (api.yaml: /api/ops/*
 * forwards the key alone, no query), so that nobody else can ask for a home past the distribution's copy.
 */
export function createHomeSnapshotRoute(read, { key = null, clock = Date.now } = {}) {
  const manifestOf = createSystemRoute(read, clock);
  return async (req, path, params) => {
    const [, index] = /^\/api\/ops\/home-snapshots\/([0-3])$/.exec(path) || [];
    if (index === undefined) return null;
    if (!key) reject(404, "Ressource introuvable.");
    if (!keyMatches(req.headers.get("x-vega-ops-key"), key)) reject(401, "Clé d'accès requise.", "UNAUTHORIZED");
    if (req.method !== "GET") reject(405, "Méthode non autorisée.");
    validateParams(params, []);
    const named = "/api/dashboard/manifest";
    const manifest = await (await manifestOf(new Request(new URL(named, req.url)), named, new URLSearchParams())).json();
    const scopes = homeSnapshotScopes(manifest),
      filters = scopes[Number(index)];
    if (!filters) reject(404, "Ressource introuvable.");
    const now = clock();
    const { version, editions, kept } = await homeVersion(read, filters, now, { snapshot: true });
    const head = { scopes: scopes.length, key: homeScopeKey(filters), form: REPRESENTATION, version, at: new Date(now).toISOString() };
    const current = kept?.version === version;
    if (current && now - Date.parse(kept.read) < HOME_SNAPSHOT_RENEW_MS) return send(req, head);
    try {
      const { snapshot, data } = await composeHome(read, filters, new URLSearchParams(), now, editions);
      const body = JSON.stringify({ meta: Object.fromEntries(META.map((name) => [name, snapshot[name] ?? null])), data });
      if (Buffer.byteLength(body) > HOME_MAX_BYTES) reject(413, "Page trop volumineuse.");
      return send(req, { ...head, body });
    } catch (error) {
      // Its hourly renewal failed: the version is still the current one, the home held goes on.
      if (!current) throw error;
      console.error("read failed", error.code || error.name, path);
      return send(req, head);
    }
  };
}
