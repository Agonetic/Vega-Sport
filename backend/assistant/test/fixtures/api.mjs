/**
 * The read API as the tools see it, played from a few invented answers in its real shapes (test/tools-contract.test.mjs
 * holds the same tools against the real handler). Every field a tool must never repeat carries INTERDIT.
 */
export const FORBIDDEN = "INTERDIT";
const image = `https://cdn.test/${FORBIDDEN}.webp`;
const club = (id, name) => ({ id, name, image_url: image, imageUrl: image });
export const PARIS = club("t_aaaaa1", "Paris"),
  LYON = club("t_aaaaa2", "Lyon"),
  LILLE = club("t_aaaaa3", "Lille");
const LIGUE_1 = { id: "l_3FJFUl", name: "Ligue 1", image_url: image };
const fixture = (id, date, status, home, away, scores = [null, null]) => ({
  id, season: "2026/2027", date, time_utc: `${date}T19:45:00Z`, status, round_name: "10", home_team: home, away_team: away, league: LIGUE_1,
  score_home: scores[0], score_away: scores[1], score_penalty_home: null, score_penalty_away: null, odds: { home: FORBIDDEN },
});
const FIXTURES = [
  fixture("m_aaaaa1", "2026-11-07", "finished", PARIS, LYON, [2, 0]),
  fixture("m_aaaaa2", "2026-11-14", "finished", LILLE, PARIS, [1, 1]),
  fixture("m_aaaaa3", "2026-12-28", "not_started", PARIS, LILLE),
];
const competition = (id, name, country, seasons, extra = {}) => ({ id, name, country, imageUrl: image, seasons, ...extra });
const MANIFEST = {
  defaultSeason: "2026/2027",
  seasons: [
    { id: "2026/2027", chunks: [] },
    { id: "2025/2026", chunks: [{ leagueId: "l_4WcUp1", meta: { startDate: "2026-06-11" } }] },
  ],
  competitions: [
    competition(LIGUE_1.id, "Ligue 1", "FRA", ["2026/2027", "2025/2026"]),
    competition("l_bundes", "Bundesliga", "GER", ["2026/2027"]),
    competition("l_austri", "Bundesliga", "AUT", ["2026/2027"]),
    competition("l_superA", "Super League", "SUI", ["2026/2027"]),
    competition("l_superB", "Super League", "GRE", ["2026/2027"]),
    competition("l_4WcUp1", "World Cup", "INT", ["2026", "2022"]),
  ],
};
const appearance = (matchId, date, extra) => ({ matchId, date, league: "Ligue 1", team: "Paris", minutes: 90, starter: true, goals: 1, assists: 0, xg: 0.62, xa: 0.1, shots: 3, gradeZ: 0.5, grade: 57.1, ...extra });
const side = (team, score, xg) => ({ ...team, score, xg, shots: 12, possession: 55, coach: `Coach ${team.name}`, coachImage: image });
const nation = (id, name) => ({ id, name, imageUrl: image });
const FRANCE = nation("t_2ysHaw", "France"),
  SPAIN = nation("t_486gYN", "Spain"),
  BRAZIL = nation("t_BrAzil", "Brazil");
const international = (id, date, status, edition, home, away, scores = [null, null]) => ({ id, date, season: "2026/2027", competition: "Nations League", edition, round: "Groupe", status, home, away, homeScore: scores[0], awayScore: scores[1], homePenalties: null, awayPenalties: null });
const player = (id, name, extra) => ({ id, name, team: "Paris", position: "Avant-centre", photo: image, marketValue: FORBIDDEN, matches: 12, profile: { minutes: 1010, foot: FORBIDDEN }, ...extra });

const listed = (id, name, league, rank) => ({ id, name, league, imageUrl: image, power: { rank, score: 96.1, elo: 1903.2, eloChange: 4.1 } });
const plain = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const DIRECTORY = [
  listed(PARIS.id, "Paris", "Ligue 1", 1),
  listed("t_aaaaa4", "Amateurs Lyon Sud", "Coupe de France", 900),
  listed(LYON.id, "Olympique Lyonnais", "Ligue 1", 64),
  listed("t_aaaaa5", "Pavillyon FC", "Coupe de France", 20),
  listed("t_aaaaa6", "Club Atlético de Madrid", "LaLiga", 16),
  listed("t_aaaaa7", "Atlético Goianiense", "Serie B", 8),
  listed("t_aaaaa8", "Olympique de Marseille", "Ligue 1", 53),
];

/** path -> body, or a function of the query. */
export const ANSWERS = {
  "/api/dashboard/manifest": MANIFEST,
  "/api/search": (q) => ({
    players: /durand/i.test(q.get("q")) ? [{ id: "p_aaaaa1", name: "Élie Durand", meta: "Paris", rank: 1, image }] : [],
    clubs: /paris/i.test(q.get("q")) ? [{ id: PARIS.id, name: "Paris", meta: "Ligue 1", rank: 0, image }] : /^lyon$/i.test(q.get("q")) ? [{ id: "t_aaaaa4", name: "Amateurs Lyon Sud", meta: "Coupe de France", rank: 2, image }] : [],
    playersHasMore: false,
  }),
  "/api/nations": { data: { season: "2026/2027", ranked: 2, nations: [{ ...SPAIN, elo: 1768, ranking: { rank: 1, elo: 1768.08, eloChange: 10.7 } }, { ...FRANCE, elo: 1701, ranking: { rank: 2, elo: 1701.08, eloChange: 11.2 } }] } },
  "/api/nations/t_2ysHaw": {
    data: {
      ...FRANCE, season: "2026/2027", ranked: 54, ranking: { rank: 2, elo: 1701.08, eloChange: 11.2 }, record: { played: 6, wins: 4, draws: 1, losses: 1, goalsFor: 10, goalsAgainst: 6 },
      matches: [
        international("m_nation", "2026-11-15", "finished", "", FRANCE, BRAZIL, [2, 1]),
        international(null, "2026-11-18", "finished", "openligadb:nations-league:2026/2027", SPAIN, FRANCE, [0, 3]),
        international(null, "2027-03-28", "not_started", "openligadb:nations-league:2026/2027", FRANCE, SPAIN),
      ],
      tournaments: [{ tournament: "world-cup", label: "Coupe du monde 1998", year: 1998, stage: "Vainqueur", matches: 7, games: [international(null, "1998-07-12", "finished", "open-cups:world-cup-history:1998", BRAZIL, FRANCE, [0, 3])] }],
      players: { competition: "Coupe du monde 2026", rows: [{ id: "p_maigna", name: "Mike Maignan", imageUrl: image, matches: 8, minutes: 720, goals: 0, assists: 0, club: { id: "t_milan1", name: "Milan", imageUrl: image } }] },
    },
  },
  "/api/players/p_aaaaa1": { data: { id: "p_aaaaa1", name: "Élie Durand", image_url: image, birth_date: "2001-04-03T00:00:00Z", height_cm: 184, market_value: FORBIDDEN, contract_until: FORBIDDEN, preferred_foot: FORBIDDEN } },
  "/api/read/player": {
    data: {
      appearances: [appearance("m_aaaaa1", "2026-11-07"), appearance("m_aaaaa2", "2026-11-14", { goals: 0, xg: null, gradeZ: null, grade: null, minutes: 30, starter: false })],
      matches: [
        { id: "m_aaaaa1", home: side(PARIS, 2, 1.9), away: side(LYON, 0, 0.4) },
        { id: "m_aaaaa2", home: side(LILLE, 1, 0.8), away: side(PARIS, 1, 1.1) },
      ],
    },
  },
  "/api/rankings/level/player": { player: { position: "Avant-centre", score: 88.4, rank: 12, positionRank: 3, positionCount: 140, provisional: false } },
  "/api/rankings/level": (q) => ({ total: 2, rows: [{ playerId: "p_aaaaa1", name: "Élie Durand", team: "Paris", position: "Avant-centre", score: 88.4, rank: 12, positionRank: q.get("position") ? 3 : null, minutes: 1010, provisional: true, provisionalReason: "league", image }] }),
  "/api/rankings/power": { rows: [{ rank: 1, teamId: PARIS.id, name: "Paris", country: "FRA", score: 96.1, elo: 1903.2, eloChange: 4.1, crest: image }, { rank: 2, teamId: LYON.id, name: "Lyon", country: "FRA", score: 81, elo: 1702, eloChange: -3 }] },
  "/api/rankings/award": { total: 1, rows: [{ rank: 1, playerId: "p_aaaaa1", name: "Élie Durand", team: "Paris", position: "Avant-centre", score: 91.2, individualScore: 55, collectiveScore: 27, fairPlayScore: 9, image }] },
  "/api/rankings/match": { grades: [{ playerId: "p_aaaaa1", name: "Élie Durand", team: "Paris", grade: 78.2, minutes: 90, goals: 1, assists: 0, image }] },
  "/api/read/club": (q) => ({
    data: {
      teams: [PARIS, LYON, LILLE], competitions: [{ id: LIGUE_1.id, name: "Ligue 1", country: "FRA", imageUrl: image }], fixtures: q.get("team") === PARIS.id ? FIXTURES : [],
      matches: [{ id: "m_aaaaa1", date: "2026-11-07", status: "finished", home: side(PARIS, 2, 1.9), away: side(LYON, 0, 0.4) }],
    },
  }),
  "/api/read/clubs": (q) => ({ data: { clubs: DIRECTORY.filter((c) => !q.has("q") || plain(c.name).includes(plain(q.get("q")))) } }),
  "/api/read/players": (q) => ({ data: { players: Array.from({ length: Number(q.get("limit")) + 5 }, (_, i) => player(`p_rank${String(i).padStart(2, "0")}`, `Joueur ${i + 1}`, { [q.get("sort")]: 20 - i / 3 })) }, pagination: { total: 512 } }),
  "/api/player-form": { data: { as_of: "2026-11-14", up: [{ id: "p_aaaaa1", name: "Élie Durand", team: PARIS, position: "Avant-centre", grade_last: 71, grade_before: 52, delta: 19, image }], down: [] } },
  "/api/standings": { season: "2026/2027", fetchedAt: "2026-11-20T05:00:00Z", source: "Vega", tables: [{ name: "Ligue 1", rows: [{ position: 1, id: PARIS.id, name: "Paris", crest: image, points: 26, played: 11, wins: 8, draws: 2, losses: 1, goalsFor: 25, goalsAgainst: 9, difference: 16 }] }] },
  "/api/fixtures": (q) => ({ data: { matches: FIXTURES.filter((f) => (q.get("status") === "upcoming" ? f.status === "not_started" : q.get("status") === "played" ? f.status === "finished" : true) && (!q.get("from") || f.date >= q.get("from"))) }, pagination: { nextCursor: null } }),
  "/api/matches/m_aaaaa1": { data: { ...FIXTURES[0], stadium: "Parc des Princes", referee: "Clément Turpin" } },
  "/api/matches/m_aaaaa1/events": { data: { events: [{ minute: 45, minute_added: 2, team_id: PARIS.id, event_type: "goal", player: { id: "p_aaaaa1", name: "Élie Durand", image_url: image }, is_penalty: true, is_own_goal: false }, { minute: 60, team_id: LYON.id, event_type: "substitution", player: { name: FORBIDDEN } }] } },
  "/api/matches/m_aaaaa1/stats": { data: { periods: [{ period: "All", groups: [{ items: [{ key: "expected_goals", home: 1.9, away: 0.4 }, { key: "unknown", home: FORBIDDEN, away: 1 }] }] }] } },
  "/api/matches/m_aaaaa1/lineups": { data: { home: { formation: "4-3-3", coach: { name: "Coach Paris" }, starters: [{ name: "Élie Durand", image_url: image }], subs: [] }, away: { formation: "4-4-2", starters: [], subs: [] } } },
  "/api/matches/m_aaaaa3": { data: { ...FIXTURES[2], stadium: "Parc des Princes" } },
  "/api/forecasts/match": (q) => (q.get("match") === "m_aaaaa3" ? { match: "m_aaaaa3", forecast: { home: 0.6551, draw: 0.2034, away: 0.1416, homeGoals: 2.1, awayGoals: 0.86, grid: [[0.05, 0.04], [0.11, 0.09]] }, bookmakers: FORBIDDEN, model: { version: "forecast-v2" } } : null),
  "/api/forecasts/season": { season: "2026/2027", format: "league", model: { version: "forecast-v2" }, teams: [{ id: PARIS.id, name: "Paris", crest: image, played: 11, points: 26, projectedPoints: 78.2, places: [0.8, 0.1, 0.05, 0.05] }] },
};

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
/** The API's own refusal of a path: 404 as it answers it. */
const missing = () => json({ error: { code: "NOT_FOUND" } }, 404);

/** A `fetch` over ANSWERS that keeps what it was asked. `instead(url, n)`: another answer, for a failure. */
export function fakeApi({ instead = () => null } = {}) {
  const asked = [];
  const fetch = async (address, options) => {
    const url = new URL(address);
    asked.push({ path: url.pathname, query: url.searchParams, pass: options.headers["x-vega-pass"], options });
    const other = await instead(url, asked.length);
    if (other) return other;
    const answer = ANSWERS[url.pathname];
    const body = typeof answer === "function" ? answer(url.searchParams) : answer;
    return body ? json(body) : missing();
  };
  return { fetch, asked };
}

/** One call of each tool and more: what the answers of all of them must never hold is checked on these. */
export const CALLS = [
  ["rechercher", { texte: "durand" }],
  ["rechercher", { texte: "Paris" }],
  ["rechercher", { texte: "Lyon" }],
  ["fiche_joueur", { joueur: "p_aaaaa1" }],
  ["fiche_club", { club: "t_aaaaa1" }],
  ["fiche_selection", { selection: "France" }],
  ["match", { match: "m_aaaaa1" }],
  ["match", { match: "m_aaaaa3" }],
  ["calendrier", { competition: "Ligue 1" }],
  ["calendrier", { club: "t_aaaaa1", statut: "joues" }],
  ["calendrier", { club: "t_aaaaa1", adversaire: "t_aaaaa2" }],
  ["classement", { competition: "ligue 1" }],
  ["classement_agonetic", { liste: "joueurs", poste: "avant_centre" }],
  ["classement_agonetic", { liste: "clubs" }],
  ["classement_agonetic", { liste: "selections" }],
  ["meilleurs_joueurs", { statistique: "buts", limite: 20 }],
  ["meilleurs_joueurs", { statistique: "forme" }],
  ["prevision_match", { match: "m_aaaaa3" }],
  ["prevision_saison", { competition: "Ligue 1" }],
  ["ballon_or", {}],
];
