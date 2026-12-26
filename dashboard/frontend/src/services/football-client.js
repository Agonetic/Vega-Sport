import { publicApiFetch } from "./public-api-fetch.js";
import { fixtureScope } from "./api-routes.js";
import { apiUrl } from "../data-url.js";
import { completeFixtures } from "./fixture-pages.js";
import { cupWorkerSnapshot } from "./cup-worker-client.js";
import { SAUDI_PRO_LEAGUE, reconcileSaudiFixtures } from "./saudi-fixtures.js";
import { createResourceCache } from "./resource-cache.js";
import {
  matchReadSource,
  matchResourceKey,
  readMatchResource,
  validateMatchPublication,
} from "./match-resources.js";
/** Data access only: no view builders, document selectors or event delegation. */
let clientSequence = 0;
export class FootballDataClient {
  constructor({ data, manifest, redraw = () => {} }) {
    this.id = ++clientSequence;
    Object.assign(this, { data, redraw });
    this.manifest = manifest || {
      storage: data.meta.storage,
      publicationVersion: data.meta.generation,
      retrievedAt: data.meta.retrievedAt,
    };
    this.catalog = data.competitions;
    this.configured = false;
    this.fixtures = new Map();
    this.fixtureIndex = new Map();
    this.payloads = new Map();
    this.payloadKeys = new Map();
    this.endpointReads = createResourceCache();
  }
  async request(path, { signal } = {}) {
    const scope = fixtureScope(path);
    if (scope)
      return {
        data: {
          matches: await completeFixtures(scope, {
            signal,
            manifest: this.manifest,
          }),
        },
      };
    const endpoint = path.startsWith("matches/")
      ? `/api/${path}`
      : `/api/pitchapi/${path}`;
    const response = await publicApiFetch(apiUrl(endpoint), {
      headers: { Accept: "application/json" },
      signal,
    });
    let body;
    try {
      body = await response.json();
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.name === "AbortError") throw error;
      const unavailable = new Error(
        "La connexion aux données est momentanément indisponible.",
      );
      unavailable.status = response.status;
      throw unavailable;
    }
    if (!response.ok || body.error) {
      const error = new Error(
        body.error?.message || "Les données ne sont pas disponibles.",
      );
      error.code = body.error?.code;
      error.status = response.status;
      throw error;
    }
    return body;
  }
  localFixtures(leagueId, season) {
    if (Array.isArray(this.data.fixtures))
      return this.data.fixtures.filter(
        (m) =>
          (!leagueId || m.league?.id === leagueId) &&
          (!season || m.season === season),
      );
    return this.data.matches
      .filter(
        (m) =>
          (!leagueId || m.leagueId === leagueId) &&
          (!season || m.season === season),
      )
      .map((m) => ({
        id: m.id,
        date: m.date,
        time_utc: m.timeUtc,
        status: m.status,
        home_team: { ...m.home, image_url: m.home.imageUrl },
        away_team: { ...m.away, image_url: m.away.imageUrl },
        score_home: m.home.score,
        score_away: m.away.score,
        league: { id: m.leagueId, name: m.league },
        season: m.season,
      }));
  }
  async loadFixtures({ signal } = {}) {
    const { competitionId, season } = this;
    const league =
      this.catalog.find((x) => x.id === competitionId) || this.competition;
    const key = `${competitionId}:${season}`;
    if (this.fixtures.has(key)) return;
    this.fixtures.set(key, { loading: true });
    let result;
    if (this.useCupSnapshot) {
      try {
        const saved = await cupWorkerSnapshot(
          "native",
          competitionId,
          season,
          null,
          { signal },
        );
        result = {
          matches: saved.matches,
          rounds: saved.rounds || {},
          source: "snapshot",
          editionArtwork: saved.editionArtwork,
        };
      } catch (error) {
        if (error.name === "AbortError") {
          this.fixtures.delete(key);
          throw error;
        }
        /* Older editions can still use the provider or local archive. */
      }
    }
    if (!result) {
      try {
        if (!this.configured)
          throw new Error("Les données en direct ne sont pas disponibles.");
        const matches = await completeFixtures(
          { league: league.id, season },
          { signal, manifest: this.manifest },
        );
        result = {
          matches: matches.map((match) => ({
            ...match,
            league: match.league || {
              id: league.id,
              name: league.name,
            },
            season: match.season ?? season,
          })),
          source: "api",
          editionArtwork: matches.find(
            (match) => match.season === String(season),
          )?.editionArtwork,
        };
      } catch (error) {
        if (error.name === "AbortError") {
          this.fixtures.delete(key);
          throw error;
        }
        result = {
          matches: this.localFixtures(competitionId, season),
          source: "snapshot",
          error: error.message,
        };
      }
    }
    if (competitionId === SAUDI_PRO_LEAGUE)
      result.matches = reconcileSaudiFixtures(result.matches);
    for (const match of result.matches) this.fixtureIndex.set(match.id, match);
    this.fixtures.set(key, result);
    this.redraw();
  }
  resourceKey(kind, subject, ...parameters) {
    return matchResourceKey(this.manifest, kind, subject, ...parameters);
  }
  async endpointResponse(match, section, { signal } = {}) {
    try {
      const payload = await this.request(
        `matches/${match.id}${section === "match" ? "" : `/${section}`}`,
        { signal },
      );
      signal?.throwIfAborted();
      return { data: payload.data, source: "api" };
    } catch (error) {
      // Every family has its route: a 404 is a family this match does not have, and
      // asked again it would say the same (FAILURE_MODES_OPTIMISATIONS.md GH129-g).
      if (error.status === 404) error.code ||= "NOT_COLLECTED";
      throw error;
    }
  }
  /** Forgets the details of a match that it did not have (a 404 kept for the visit): the end of the match brings them. */
  forgetAbsent(id) {
    for (const [key, entry] of this.payloads)
      if (entry.error && key.startsWith(`${id}:`)) {
        this.payloads.delete(key);
        this.payloadKeys.delete(key);
      }
  }
  async ensureEndpoint(match, section, force = false, { signal } = {}) {
    signal?.throwIfAborted();
    validateMatchPublication(this.manifest, match);
    const key = `${match.id}:${section}`;
    const responseKey = this.resourceKey(
      "family",
      match,
      section,
      matchReadSource(this.manifest, this.configured),
    );
    if (
      this.payloads.has(key) &&
      this.payloads.get(key).error &&
      this.payloadKeys.get(key) === responseKey &&
      !force
    )
      return this.payloads.get(key);
    // Different widgets can need the same family. Only the last reader leaving
    // may cancel shared work.
    return this.endpointReads.read(
      responseKey,
      async ({ signal: sharedSignal }) => {
        const previous = this.payloads.get(key);
        const previousKey = this.payloadKeys.get(key);
        const pending = { loading: true };
        const restore = () => {
          if (this.payloads.get(key) !== pending) return;
          if (previous && !previous.loading) {
            this.payloads.set(key, previous);
            this.payloadKeys.set(key, previousKey);
          } else {
            this.payloads.delete(key);
            this.payloadKeys.delete(key);
          }
        };
        this.payloads.set(key, pending);
        this.payloadKeys.set(key, responseKey);
        sharedSignal.addEventListener("abort", restore, { once: true });
        try {
          sharedSignal.throwIfAborted();
          const entry = await readMatchResource(
            this.fetcher || fetch,
            responseKey,
            ({ signal: responseSignal }) =>
              this.endpointResponse(match, section, {
                signal: responseSignal,
              }),
            { signal: sharedSignal, force },
          );
          sharedSignal.throwIfAborted();
          // The requesting client must receive its own payload entry even
          // when another route/client populated the shared response cache.
          if (this.payloads.get(key) === pending) this.payloads.set(key, entry);
          this.redraw();
          return entry;
        } catch (error) {
          if (sharedSignal.aborted || error?.name === "AbortError") {
            restore();
            throw sharedSignal.reason || error;
          }
          const entry = { error: error.message, code: error.code };
          if (this.payloads.get(key) === pending) this.payloads.set(key, entry);
          this.redraw();
          return entry;
        } finally {
          sharedSignal.removeEventListener("abort", restore);
        }
      },
      { signal, age: 0 },
    );
  }
  normalizedRemote(match) {
    return {
      id: match.id,
      leagueId: match.league?.id || match.leagueId,
      league:
        typeof match.league === "string" ? match.league : match.league?.name,
      season: match.season,
      ...(match.editionArtwork && { editionArtwork: match.editionArtwork }),
      home: {
        ...match.home_team,
        imageUrl: match.home_team?.image_url,
        score: match.score_home,
      },
      away: {
        ...match.away_team,
        imageUrl: match.away_team?.image_url,
        score: match.score_away,
      },
      date: match.date,
      timeUtc: match.time_utc,
      status: match.status,
      coverage: {},
      shots: [],
      stats: [],
      warnings: [],
    };
  }
}
