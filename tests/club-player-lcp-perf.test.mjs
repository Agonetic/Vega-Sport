import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as publications from "../dashboard/frontend/src/services/publication-change.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const requireLocal = createRequire(path.join(root, "dashboard/package.json"));
const React = requireLocal("react");
const { renderToStaticMarkup } = requireLocal("react-dom/server");
const babel = requireLocal("next/dist/compiled/babel/core");
const preset = requireLocal("next/dist/compiled/babel/preset-react");
const commonjs = requireLocal(
  "next/dist/compiled/babel/plugin-transform-modules-commonjs",
);
const SERVICES = path.join(root, "dashboard/frontend/src/services");
const COMPONENTS = path.join(root, "dashboard/frontend/src/components");

const SEASON = "2026/2027";
const GENERATION = "30209090";
const VERSION = "b17092b6a38a98ec";
const LEAGUE_VERSION = "ad4843b2c62f73bf";
const CLUB = "t_club01";
const RIVAL = "t_opp001";
const LEAGUE = { id: "l_1Isor4", name: "Bundesliga", country: "DEU" };
const CUP = { id: "l_0bfbkO", name: "Champions League", country: "UEFA" };
const OPPONENTS = Array.from(
  { length: 17 },
  (_, i) => `t_opp${String(i + 1).padStart(3, "0")}`,
);
const NAMES = Object.fromEntries([
  [CLUB, "Club Un"],
  ...OPPONENTS.map((id, i) => [id, `Adversaire ${i + 1}`]),
]);
const DAY = 86_400_000;
const NOW = Date.now();
const date = (offset) => new Date(NOW + offset * DAY).toISOString().slice(0, 10);

const MANIFEST = {
  storage: "aws-relational",
  publicationVersion: GENERATION,
  defaultSeason: SEASON,
  seasons: [{ id: SEASON }],
  capabilities: {
    compactReads: { club: true, clubs: true, league: true },
    playedLeague: true,
    europePoolSummary: true,
    versionedReads: { club: true, league: true },
  },
};

function statList(n) {
  const pair = (key, home, away) => ({ key, home, away });
  return [
    pair("expected_goals", 1.2 + (n % 5) / 10, 0.7 + (n % 3) / 10),
    pair("expected_goals_non_penalty", 1.1 + (n % 5) / 10, 0.6 + (n % 3) / 10),
    pair("expected_goals_on_target", 1.3 + (n % 4) / 10, 0.8 + (n % 3) / 10),
    pair("total_shots", 13 + (n % 4), 8 + (n % 3)),
    pair("ShotsOnTarget", 5, 3),
    pair("BallPossesion", 56, 44),
    pair("passes", 520, 400),
    pair("accurate_passes", 460, 330),
    pair("opposition_half_passes", 260, 160),
    pair("own_half_passes", 200, 170),
    pair("touches_opp_box", 28, 14),
    pair("duel_won", 52, 47),
    pair("corners", 6, 3),
  ];
}

function shotList(id, home, away, [hs, as]) {
  const shot = (teamId, k, goal) => ({
    id: `${id}:${teamId}:${k}`,
    teamId,
    minute: 5 + k * 7,
    isGoal: goal,
    isOwnGoal: false,
    situation: k % 3 ? "regular_play" : "set_piece",
    xg: 0.08 + (k % 4) / 20,
    x: 82 + (k % 10),
    y: 30 + (k % 20),
    isOnTarget: goal || k % 2 === 0,
  });
  return [
    ...Array.from({ length: 8 }, (_, k) => shot(home, k, k < hs)),
    ...Array.from({ length: 6 }, (_, k) => shot(away, k, k < as)),
  ];
}

function squadRows(matchId, clubId, leagueId, day) {
  return Array.from({ length: 14 }, (_, k) => {
    const playerId = `p_${clubId.slice(2)}${String(k + 1).padStart(2, "0")}`;
    return {
      id: `${matchId}:${playerId}`,
      playerId,
      teamId: clubId,
      matchId,
      leagueId,
      date: day,
      name: `Joueur ${k + 1}`,
      imageUrl: null,
      positionId: k === 0 ? 11 : k < 5 ? 1 : k < 9 ? 82 : 3,
      starter: k < 11,
      minutes: k < 11 ? 90 : 20,
      goals: k === 9 ? 1 : 0,
      assists: k === 7 ? 1 : 0,
      xg: k > 8 ? 0.3 : 0.02,
      xa: k > 5 ? 0.1 : 0,
      shots: k > 8 ? 2 : 0,
      grade: 6.8,
      statsReliable: true,
    };
  });
}

function makeSeasonFixtures(clubId) {
  const fixtures = [];
  for (let n = 1; n <= 36; n++) {
    const finished = n > 18;
    const rank = finished ? n - 18 : 19 - n;
    const opponent = OPPONENTS[n % OPPONENTS.length] === clubId
      ? CLUB
      : OPPONENTS[n % OPPONENTS.length];
    const home = n % 2 ? clubId : opponent;
    const away = home === clubId ? opponent : clubId;
    const id = `m_${clubId.slice(-2)}${String(n).padStart(4, "0")}`;
    const league = n % 6 === 0 ? CUP : LEAGUE;
    const score = finished ? [n % 3, (n * 5) % 4 === 0 ? 1 : 0] : null;
    const day = date(finished ? -4 * rank : 4 * rank);
    fixtures.push({
      id,
      home,
      away,
      league,
      day,
      status: finished ? "finished" : "not_started",
      score,
      round: n,
      stats: finished ? statList(n) : [],
      shots: finished ? shotList(id, home, away, score) : [],
      appearances: finished ? squadRows(id, clubId, league.id, day) : [],
      forecast: finished ? null : { home: 0.45, draw: 0.25, away: 0.3 },
    });
  }
  return fixtures;
}

function buildClubResponse(clubId, fixtures, { detail = "full", includes = new Set(), page = 1, limit = 100 } = {}) {
  const sorted = [...fixtures].sort(
    (a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id),
  );
  const shown = sorted.slice((page - 1) * limit, page * limit);
  const toFixture = (f) => ({
    id: f.id,
    season: SEASON,
    date: f.day,
    time_utc: `${f.day}T19:00:00Z`,
    status: f.status,
    round_name: String(f.round),
    has_playoff: false,
    home_team: { id: f.home, name: NAMES[f.home], image_url: null },
    away_team: { id: f.away, name: NAMES[f.away], image_url: null },
    league: { id: f.league.id, name: f.league.name, image_url: null },
    score_home: f.score?.[0] ?? null,
    score_away: f.score?.[1] ?? null,
    ...(f.forecast ? { forecast: f.forecast } : {}),
  });
  const toMatch = (f) => {
    const side = (name, i) => ({
      id: f[name],
      name: NAMES[f[name]],
      imageUrl: null,
      formation: f[name] === clubId ? "4-2-3-1" : "4-4-2",
      coach: f[name] === clubId ? "Coach Test" : null,
      score: f.score[i],
      xg: f.stats[0]?.[name] ?? null,
      shots: f.stats[3]?.[name] ?? null,
      lineupConfirmed: true,
      ownGoalsFor: 0,
      penaltyAttempts: 0,
    });
    return {
      id: f.id,
      season: SEASON,
      leagueId: f.league.id,
      league: f.league.name,
      country: f.league.country,
      date: f.day,
      timeUtc: `${f.day}T19:00:00Z`,
      status: "finished",
      roundName: String(f.round),
      hasPlayoff: false,
      stadium: f.home === clubId ? "Arena Test" : null,
      home: side("home", 0),
      away: side("away", 1),
      shots: includes.has("shots") ? f.shots : [],
      stats: f.stats,
      coverage: {
        teamStatsReliable: true,
        shots: f.shots.length > 0,
      },
      detailCollected: true,
      players: [],
    };
  };
  const teams = [...new Set(shown.flatMap((f) => [f.home, f.away]))]
    .sort()
    .map((id) => ({ id, name: NAMES[id], imageUrl: null, country: "DEU" }));
  const competitions = [...new Map(shown.map((f) => [f.league.id, f.league])).values()];
  return {
    data: {
      meta: {
        storage: "aws-relational",
        currentSeason: SEASON,
        actor: { kind: "club", id: clubId },
        actorScope: "all",
        detail,
        complete: true,
      },
      competitions,
      teams,
      fixtures: shown.map(toFixture),
      matches: shown.filter((f) => f.status === "finished").map(toMatch),
      appearances: includes.has("appearances") ? shown.flatMap((f) => f.appearances) : [],
    },
    meta: { generation: GENERATION, version: VERSION },
    pagination: {
      page,
      limit,
      total: sorted.length,
      pages: Math.max(1, Math.ceil(sorted.length / limit)),
      generation: GENERATION,
    },
  };
}

function loadClubScoutEnv({ apiFetch, context, hooks }) {
  const seenEffects = new Set();
  const ReactWithEffects = {
    ...React,
    ...hooks,
    useEffect(fn, deps) {
      const sig = `${fn.toString().slice(0, 60)}:${JSON.stringify(deps ?? [])}`;
      if (seenEffects.has(sig)) return;
      seenEffects.add(sig);
      fn();
    },
  };
  const network = {
    publicApiFetch: (url) => apiFetch(url),
    wasPublicApiThrottle: () => false,
  };
  const stubs = {
    "club-scout.js": {
      react: ReactWithEffects,
      "../hooks/FootballContext.jsx": { useFootball: () => context },
      "./publication-change.js": publications,
      "../data-url.js": { apiUrl: (p) => p },
      "./public-api-fetch.js": network,
    },
    "compact-reads.js": {
      "../data-url.js": { apiUrl: (p) => p },
      "./public-api-fetch.js": network,
    },
  };
  const cache = new Map();
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} };
    cache.set(file, mod);
    const code = babel.transformSync(fs.readFileSync(file, "utf8"), {
      presets: [[preset, { runtime: "classic" }]],
      plugins: [commonjs],
      babelrc: false,
      configFile: false,
      filename: file,
    }).code;
    const own = stubs[path.basename(file)] || {};
    vm.runInThisContext(
      "(function(require,module,exports,process){" + code + "\n})",
      { filename: file },
    )(
      (name) => {
        if (name in own) return own[name];
        if (name === "react") return React;
        if (!name.startsWith(".")) return requireLocal(name);
        return load(path.resolve(path.dirname(file), name));
      },
      mod,
      mod.exports,
      process,
    );
    return mod.exports;
  };
  return load(path.join(SERVICES, "club-scout.js"));
}

async function resolveHook(fn, maxTicks = 500) {
  let latest;
  const Probe = () => {
    latest = fn();
    return null;
  };
  for (let i = 0; i < maxTicks; i++) {
    renderToStaticMarkup(React.createElement(Probe));
    if (latest?.status === "ready" || latest?.status === "error") return latest;
    await new Promise((r) => setTimeout(r, 2));
  }
  assert.fail(`Hook never settled: ${JSON.stringify(latest)}`);
}

test("club base dossier (detail: false) reuses SSR summary with 0 /api/read/club calls and exact metric parity", async () => {
  const clubFixtures = makeSeasonFixtures(CLUB);
  const rivalFixtures = makeSeasonFixtures(RIVAL);
  const ssrSummary = buildClubResponse(CLUB, clubFixtures, { detail: "summary", limit: 100 }).data;
  const requests = [];

  const apiFetch = async (url) => {
    const u = new URL(url, "https://api.test");
    requests.push({ path: u.pathname, query: Object.fromEntries(u.searchParams) });
    if (u.pathname === "/api/read/clubs") {
      const clubs = [CLUB, ...OPPONENTS].map((id) => ({
        id,
        name: NAMES[id],
        imageUrl: null,
        country: "DEU",
      }));
      return Response.json({
        data: { clubs },
        meta: { generation: GENERATION },
        pagination: { page: 1, limit: 100, total: clubs.length, pages: 1, generation: GENERATION },
      });
    }
    if (u.pathname === "/api/read/league") {
      const finished = clubFixtures.filter((f) => f.league.id === LEAGUE.id && f.status === "finished");
      const body = buildClubResponse(CLUB, finished, { detail: "summary", limit: 100 });
      body.meta.version = LEAGUE_VERSION;
      return Response.json(body);
    }
    if (u.pathname === "/api/clubs/europe/summary") {
      return Response.json({
        data: {
          season: SEASON,
          builtAt: "2026-12-16T00:00:00Z",
          leagues: [LEAGUE],
          uefa: [CUP],
          clubs: [CLUB, ...OPPONENTS].map((id, i) => ({
            id,
            name: NAMES[id],
            imageUrl: null,
            country: "DEU",
            leagueId: LEAGUE.id,
            level: 1700 - i * 15,
            uefaCoefficient: 40,
            domestic: { played: 10, w: 6, d: 2, l: 2, gf: 20, ga: 10, points: 20 },
            european: {
              played: 12,
              w: 7,
              d: 3,
              l: 2,
              gf: 24,
              ga: 12,
              points: 24,
              values: { ppm: 2, xg: 1.5, xga: 0.9 },
              coverage: { ppm: 12, xg: 12, xga: 12 },
              matchIds: [],
            },
          })),
          levels: { [CLUB]: 1700, [RIVAL]: 1685, t_ext001: 1550 },
        },
      });
    }
    if (u.pathname === "/api/clubs/europe") {
      return Response.json({
        data: {
          season: SEASON,
          builtAt: "2026-12-16T00:00:00Z",
          leagues: [LEAGUE],
          uefa: [CUP],
          clubs: [{ id: CLUB, name: NAMES[CLUB], imageUrl: null, country: "DEU", leagueId: LEAGUE.id, level: 1700 }],
          levels: { [CLUB]: 1700, [RIVAL]: 1685, t_ext001: 1550 },
        },
      });
    }
    if (u.pathname === "/api/read/club") {
      const team = u.searchParams.get("team");
      const fixtures = team === RIVAL ? rivalFixtures : clubFixtures;
      const includes = new Set((u.searchParams.get("include") || "").split(",").filter(Boolean));
      const page = Number(u.searchParams.get("page") || 1);
      const limit = Number(u.searchParams.get("limit") || 25);
      return Response.json(
        buildClubResponse(team, fixtures, { detail: u.searchParams.get("detail") || "full", includes, page, limit }),
      );
    }
    return Response.json({ error: { message: "not found" } }, { status: 404 });
  };

  const context = { manifest: MANIFEST, season: SEASON, data: ssrSummary, loading: false, compactMode: true, entityId: CLUB };
  const scout = loadClubScoutEnv({ apiFetch, context });

  // 1. Start base dossier with SSR data (detail: false) -> starts league cohort & europe pool immediately, 0 /api/read/club calls!
  scout.startClubDossier(CLUB, context, { detail: false });
  const baseState = await resolveHook(() => scout.useClubDossier(CLUB, { detail: false }));
  assert.equal(baseState.status, "ready");
  assert.equal(baseState.dossier.detailed, false);
  assert.equal(
    requests.filter((r) => r.path === "/api/read/club").length,
    0,
    "base dossier must reuse SSR club summary with 0 /api/read/club fetches",
  );
  assert.ok(
    requests.some((r) => r.path === "/api/read/league"),
    "startClubDossier(detail: false) must kick off league cohort immediately",
  );
  assert.ok(
    requests.some((r) => r.path === "/api/clubs/europe/summary"),
    "startClubDossier(detail: false) must kick off Europe summary pool immediately",
  );

  // 2. useEuropeLevels reuses in-flight/cached europeLoad -> 0 /api/clubs/europe requests!
  const levelsState = await resolveHook(() => scout.useEuropeLevels(true));
  assert.equal(levelsState.status, "ready");
  assert.equal(levelsState.value.levels.get("t_ext001"), 1550);
  assert.equal(
    requests.filter((r) => r.path === "/api/clubs/europe").length,
    0,
    "useEuropeLevels must reuse europeLoad instead of duplicating /api/clubs/europe",
  );

  // 3. Rival comparison (detail: false) uses 1 compact detail=summary read, never include=appearances,shots!
  const beforeRival = requests.length;
  const rivalState = await resolveHook(() => scout.useClubDossier(RIVAL, { detail: false }));
  assert.equal(rivalState.status, "ready");
  const rivalClubCalls = requests.slice(beforeRival).filter((r) => r.path === "/api/read/club");
  assert.equal(rivalClubCalls.length, 1);
  assert.equal(rivalClubCalls[0].query.detail, "summary");
  assert.equal(rivalClubCalls[0].query.include, undefined);

  // 4. Upgrading primary club to full dossier (detail: true) reuses cached leagueCohort & matches base metrics identically!
  const beforeDetail = requests.length;
  const fullState = await resolveHook(() => scout.useClubDossier(CLUB, { detail: true }));
  assert.equal(fullState.status, "ready");
  assert.equal(fullState.dossier.detailed, true);
  assert.equal(
    requests.slice(beforeDetail).filter((r) => r.path === "/api/read/league" || r.path === "/api/read/clubs").length,
    0,
    "upgrading to detail dossier must reuse cached league cohort",
  );
  assert.ok(fullState.dossier.shotsAll.matches > 0);
  assert.equal(fullState.dossier.squad.profiles.length, 14);
  assert.deepEqual(baseState.dossier.self.values, fullState.dossier.self.values);
  assert.deepEqual(baseState.dossier.self.centiles, fullState.dossier.self.centiles);
  assert.deepEqual(baseState.dossier.self.ranks, fullState.dossier.self.ranks);
  assert.deepEqual(baseState.dossier.self.phases, fullState.dossier.self.phases);
  assert.deepEqual(baseState.dossier.formations, fullState.dossier.formations);
  assert.deepEqual(baseState.dossier.coverage, fullState.dossier.coverage);
  assert.deepEqual(
    baseState.dossier.upcoming.map((m) => [m.id, m.forecast]),
    fullState.dossier.upcoming.map((m) => [m.id, m.forecast]),
  );

  // 5. Once full dossier is cached, calling detail: false again returns the cached full dossier immediately!
  const revisit = await resolveHook(() => scout.useClubDossier(CLUB, { detail: false }));
  assert.equal(revisit.dossier.detailed, true);
});

test("useEuropeLevels falls back to /api/clubs/europe when europeLoad has not started or fails", async () => {
  const requests = [];
  let failSummary = false;
  const apiFetch = async (url) => {
    const u = new URL(url, "https://api.test");
    requests.push(u.pathname);
    if (u.pathname === "/api/clubs/europe/summary") {
      if (failSummary) return Response.json({ error: { message: "boom" } }, { status: 503 });
      return Response.json({
        data: { season: SEASON, builtAt: "2026-12-16T00:00:00Z", leagues: [], uefa: [], clubs: [], levels: { [CLUB]: 1700 } },
      });
    }
    if (u.pathname === "/api/clubs/europe") {
      return Response.json({
        data: { season: SEASON, builtAt: "2026-12-16T00:00:00Z", leagues: [], uefa: [], clubs: [], levels: { [CLUB]: 1700 } },
      });
    }
    return Response.json({}, { status: 404 });
  };

  // Player-page path: no europeLoad started -> hits lightweight /api/clubs/europe.
  const scoutA = loadClubScoutEnv({ apiFetch, context: { manifest: MANIFEST, season: SEASON } });
  const levelsA = await resolveHook(() => scoutA.useEuropeLevels(true));
  assert.equal(levelsA.status, "ready");
  assert.equal(levelsA.value.levels.get(CLUB), 1700);
  assert.deepEqual(requests, ["/api/clubs/europe"]);

  // Failing in-flight europeLoad -> useEuropeLevels still recovers via /api/clubs/europe!
  requests.length = 0;
  failSummary = true;
  const scoutB = loadClubScoutEnv({ apiFetch, context: { manifest: MANIFEST, season: SEASON } });
  renderToStaticMarkup(React.createElement(() => { scoutB.useEuropePool(true); return null; }));
  const levelsB = await resolveHook(() => scoutB.useEuropeLevels(true));
  assert.equal(levelsB.status, "ready");
  assert.equal(levelsB.value.levels.get(CLUB), 1700);
  assert.ok(requests.includes("/api/clubs/europe"));
});

// A stale manifest must recover once without leaking the API's pagination error.
// A second refusal must stop, and a ?v= link must neither drop its pin nor reuse
// the implicit read's recovered value, even if the manifest key is identical.
function levelProbe(t, responses) {
  const calls = [], slots = [];
  let cursor, refreshes = 0;
  t.after(publications.onPublicationChanged(() => refreshes++));
  const scout = loadClubScoutEnv({
    context: { manifest: MANIFEST, season: SEASON },
    // Keep state across the server renderer's fresh probes: unlike a successful
    // value, the hook's retry count and error are never stored in the shared cache.
    hooks: {
      useState(initial) {
        const slot = slots[cursor++] ??= {
          value: typeof initial === "function" ? initial() : initial,
        };
        return [slot.value, (value) => { slot.value = value; }];
      },
    },
    apiFetch: async (url) => {
      const { pathname, searchParams } = new URL(url, "https://api.test");
      calls.push([pathname, searchParams.get("season"), searchParams.get("generation")]);
      return responses.shift();
    },
  });
  return {
    calls,
    refreshes: () => refreshes,
    read: () => resolveHook(() => {
      cursor = 0;
      return scout.useEuropeLevels(true);
    }, 20),
  };
}

const staleLevels = () => Response.json({
  error: { code: "PUBLICATION_CHANGED", message: "Les données ont été actualisées. Rechargez la première page." },
}, { status: 409 });
const levelRequest = (generation) => ["/api/clubs/europe", SEASON, generation];

test("player levels recover a stale manifest once and keep explicit links isolated", async (t) => {
  const probe = levelProbe(t, [
    staleLevels(),
    Response.json({ data: { season: SEASON, generation: "30209091", leagues: [], clubs: [], levels: { [CLUB]: 1720 } } }),
    staleLevels(),
  ]);
  const current = await probe.read();
  assert.equal(current.status, "ready");
  assert.equal(current.value.levels.get(CLUB), 1720);
  assert.deepEqual(probe.calls, [levelRequest(GENERATION), levelRequest(null)]);
  assert.equal(probe.refreshes(), 1);

  t.after(publications.holdExplicitPublication(GENERATION));
  const pinned = await probe.read();
  assert.equal(pinned.status, "error");
  assert.equal(pinned.error, publications.PUBLICATION_UNAVAILABLE);
  assert.deepEqual(probe.calls, [levelRequest(GENERATION), levelRequest(null), levelRequest(GENERATION)]);
  assert.equal(probe.refreshes(), 1);
});

test("player levels stop after a failed recovery, without exposing the API's paging text", async (t) => {
  for (const second of [staleLevels(), Response.json({}, { status: 503 })]) {
    const probe = levelProbe(t, [staleLevels(), second]);
    const result = await probe.read();
    assert.equal(result.status, "error");
    assert.doesNotMatch(result.error, /Rechargez|actualisées/);
    assert.equal(typeof result.retry, "function");
    assert.deepEqual(probe.calls, [levelRequest(GENERATION), levelRequest(null)]);
    assert.equal(probe.refreshes(), 1);
  }
});

test("player levels keep the same generation for ordinary transient failures", async (t) => {
  const probe = levelProbe(t, [
    Response.json({}, { status: 503 }),
    Response.json({ data: { season: SEASON, generation: GENERATION, leagues: [], clubs: [], levels: { [CLUB]: 1720 } } }),
  ]);
  const result = await probe.read();
  assert.equal(result.status, "ready");
  assert.deepEqual(probe.calls, [levelRequest(GENERATION), levelRequest(GENERATION)]);
  assert.equal(probe.refreshes(), 0);
});

test("prepareEntityBootstrap seeds compact club power row so ClubHero avoids refetching /api/rankings/power", async () => {
  const { prepareEntityBootstrap } = await import(
    "../dashboard/frontend/src/server/entity-bootstrap.js"
  );
  const { clubPowerKey } = await import(
    "../dashboard/frontend/src/services/power-ranking.js"
  );
  const baseFetch = (powerPayload) => async (url) => {
    if (url.startsWith("/api/dashboard/manifest")) return MANIFEST;
    if (url.startsWith("/api/read/club?")) {
      return {
        data: {
          competitions: [LEAGUE],
          teams: [{ id: CLUB, name: "Club Un", country: "DEU" }],
          matches: [],
          fixtures: [],
          appearances: [],
        },
        meta: { generation: GENERATION },
        pagination: { page: 1, pages: 1, limit: 100, total: 0, generation: GENERATION },
      };
    }
    if (url.startsWith("/api/rankings/power?")) return powerPayload;
    return null;
  };

  // Ranked club -> seeds only the single club's compact fields, never the full 200-club list.
  const ranked = await prepareEntityBootstrap(
    "club",
    new URLSearchParams(`id=${CLUB}`),
    baseFetch({
      rows: [
        { teamId: CLUB, name: "Club Un", score: 84.3, elo: 1842.6, rank: 9, extraHugeBlob: "x".repeat(500) },
        { teamId: RIVAL, name: "Rival", score: 70.1, elo: 1620, rank: 40 },
      ],
    }),
    1700000000000,
  );
  const key = clubPowerKey(SEASON, CLUB);
  assert.deepEqual(ranked.resources[key], {
    teamId: CLUB,
    score: 84.3,
    elo: 1842.6,
    rank: 9,
  });
  assert.equal(ranked.resources[`power-ranking:clubs:${SEASON}`], undefined);

  // Unranked club (powerList succeeded, club outside top 200) -> seeds null so client does not refetch.
  const unranked = await prepareEntityBootstrap(
    "club",
    new URLSearchParams(`id=${CLUB}`),
    baseFetch({ rows: [{ teamId: RIVAL, score: 70.1, elo: 1620, rank: 40 }] }),
    1700000000000,
  );
  assert.equal(Object.hasOwn(unranked.resources, key), true);
  assert.equal(unranked.resources[key], null);

  // Failed powerList -> omits key so client falls back normally.
  const failed = await prepareEntityBootstrap(
    "club",
    new URLSearchParams(`id=${CLUB}`),
    baseFetch(null),
    1700000000000,
  );
  assert.equal(Object.hasOwn(failed.resources, key), false);
});

test("every trophy WebP asset in public/trophies has exact intrinsic dimensions in trophyArtDimensions", async () => {
  const { trophyArt, trophyArtDimensions } = await import(
    "../dashboard/frontend/src/services/trophy-art.js"
  );
  const dir = path.join(root, "dashboard/frontend/public/trophies");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".webp")).sort();
  assert.ok(files.length >= 20);
  for (const file of files) {
    const buf = fs.readFileSync(path.join(dir, file)).subarray(0, 40);
    const chunk = buf.subarray(12, 16).toString("ascii");
    let width, height;
    if (chunk === "VP8X") {
      width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    } else if (chunk === "VP8 ") {
      width = buf.readUInt16LE(26) & 0x3fff;
      height = buf.readUInt16LE(28) & 0x3fff;
    } else if (chunk === "VP8L") {
      const bits = buf.readUInt32LE(21);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    }
    const dims = trophyArtDimensions(`/trophies/${file}`);
    assert.deepEqual(dims, { width, height }, `dimensions for ${file}`);
  }
  const ligaPath = trophyArt({ title: "Liga", years: "2024/2025" });
  assert.deepEqual(trophyArtDimensions(ligaPath), { width: 180, height: 240 });
  assert.equal(trophyArtDimensions(null), null);
});

test("PlayerLevelStatus returns null while loading (zero CLS above player hero) and keeps error/outside messages", () => {
  const file = path.join(COMPONENTS, "PlayerRanking.jsx");
  const code = babel.transformSync(fs.readFileSync(file, "utf8"), {
    presets: [[preset, { runtime: "classic" }]],
    plugins: [commonjs],
    babelrc: false,
    configFile: false,
    filename: file,
  }).code;
  const mod = { exports: {} };
  const stubs = {
    react: React,
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: () => "#" }) },
    "../services/season-player.js": { seasonMetric: () => ({}) },
    "../services/scouting.js": { SCOUT_METRICS: {} },
    "../services/player-profile.js": { percentile: () => 50 },
    "../services/format.js": { number: String },
    "./RankingDialog.jsx": { RankingDialog: () => null },
    "./SettingsPicker.jsx": {
      __esModule: true,
      default: ({ label, text, display }) =>
        React.createElement("button", { "aria-label": `${label} : ${text}` }, display ?? text),
    },
    "../i18n/I18nProvider.jsx": { useI18n: () => ({ t: (k) => k, td: (k) => k, lang: "fr", locale: "fr-FR" }) },
    "../i18n/domain.js": { localizeMetricLabel: (k) => k },
    "../i18n/details-client.js": { formatLocalizedNumber: String, localizePeerGroup: () => "" },
    "./PlayerRanking.module.css": { __esModule: true, default: { summary: "summary" } },
  };
  vm.runInThisContext("(function(require,module,exports){" + code + "\n})", { filename: file })(
    (name) => stubs[name] ?? requireLocal(name),
    mod,
    mod.exports,
  );
  const { PlayerLevelStatus, PlayerLevelGroup } = mod.exports;

  // Loading state must not insert a banner above the hero (prevents CLS).
  assert.equal(
    renderToStaticMarkup(
      React.createElement(PlayerLevelStatus, {
        level: true,
        state: { status: "loading" },
        peers: null,
        team: { name: "FC Barcelona" },
      }),
    ),
    "",
  );
  // A terminal level error must name the actual fallback group and offer
  // retry, never leak the API's irrelevant request to reload a first page.
  const failed = { status: "error", error: "Rechargez la première page.", retry() {} };
  const errorHtml = renderToStaticMarkup(
    React.createElement(PlayerLevelStatus, {
      level: true, state: failed, peers: null, team: { name: "FC Barcelona" },
    }),
  );
  assert.doesNotMatch(errorHtml, /première page/);
  assert.match(errorHtml, /club\.ref\.unavailable/);
  assert.match(errorHtml, /button.*errors\.retry/);
  const pill = renderToStaticMarkup(
    React.createElement(PlayerLevelGroup, { level: true, state: failed }),
  );
  assert.match(pill, /player\.rank\.allClubs/);
  assert.doesNotMatch(pill, /comparableLevel/);
  assert.match(
    renderToStaticMarkup(
      React.createElement(PlayerLevelStatus, {
        level: true,
        state: { status: "ready" },
        peers: null,
        team: { name: "Club Hors Top 7" },
      }),
    ),
    /player\.rank\.outsideTop7/,
  );
  // Loading state is surfaced inside PlayerLevelGroup pill without shifting layout.
  const pillHtml = renderToStaticMarkup(
    React.createElement(PlayerLevelGroup, {
      level: true,
      onLevel: () => {},
      state: { status: "loading" },
    }),
  );
  assert.match(pillHtml, /club\.ref\.loadingEurope/);
});

test("PlayerHonours renders explicit width and height attributes on every trophy image", () => {
  const file = path.join(COMPONENTS, "PlayerHonours.jsx");
  const code = babel.transformSync(fs.readFileSync(file, "utf8"), {
    presets: [[preset, { runtime: "classic" }]],
    plugins: [commonjs],
    babelrc: false,
    configFile: false,
    filename: file,
  }).code;
  const trophyArtMod = { exports: {} };
  const trophyCode = babel.transformSync(
    fs.readFileSync(path.join(SERVICES, "trophy-art.js"), "utf8"),
    { presets: [[preset, { runtime: "classic" }]], plugins: [commonjs], babelrc: false, configFile: false },
  ).code;
  vm.runInThisContext("(function(require,module,exports){" + trophyCode + "\n})")(
    requireLocal,
    trophyArtMod,
    trophyArtMod.exports,
  );
  const mod = { exports: {} };
  const stubs = {
    react: React,
    "./UI.jsx": { Skeleton: () => null },
    "../services/resources.js": { useResource: () => ({ value: null, loading: false }) },
    "../services/player-honours.js": { playerHonoursResource: () => ["k", () => null] },
    "../services/trophy-art.js": trophyArtMod.exports,
    "./Icon.jsx": { __esModule: true, default: () => null },
    "../i18n/I18nProvider.jsx": { useI18n: () => ({ td: (k) => k }) },
    "../i18n/engine.js": { pluralKey: (k) => k },
    "../i18n/details-client.js": { localizeHonourGroup: (g) => g },
    "./PlayerHonours.module.css": { __esModule: true, default: { head: "head", heading: "heading", title: "title", count: "count", list: "list", art: "art", artFallback: "fb", what: "what" } },
  };
  vm.runInThisContext("(function(require,module,exports){" + code + "\n})", { filename: file })(
    (name) => stubs[name] ?? requireLocal(name),
    mod,
    mod.exports,
  );
  const PlayerHonours = mod.exports.default;
  const html = renderToStaticMarkup(
    React.createElement(PlayerHonours, {
      name: "Lamine Yamal",
      result: {
        loading: false,
        value: {
          groups: [
            {
              group: "Club",
              items: [
                { title: "Liga", years: "2024/2025", count: 1 },
                { title: "Copa del Rey", years: "2024/2025", count: 1 },
                { title: "Supercoupe d'Espagne", years: "2025", count: 1 },
              ],
            },
            {
              group: "Sélection",
              items: [
                { title: "Euro", years: "2024", count: 1 },
                { title: "Coupe du monde", years: "2026", count: 1 },
              ],
            },
          ],
        },
      },
    }),
  );
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(imgs.length, 5);
  for (const tag of imgs) {
    assert.match(tag, /\bwidth="\d+"/, `missing width on ${tag}`);
    assert.match(tag, /\bheight="\d+"/, `missing height on ${tag}`);
  }
});
