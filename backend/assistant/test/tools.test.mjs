// The tools on invented answers (fixtures/api.mjs): what they give, what they refuse, what they never give.
// Failure modes: FAILURE_MODES.md, sections 1 (A) and 6 (E). The same tools on the real handler: tools-contract.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLinks } from "../src/agent/links.mjs";
import { pageSeason } from "../../../dashboard/frontend/src/services/club-season.js";
import { scoreGrid } from "../../../dashboard/shared/inplay.js";
import { eventsBody, lineupsBody, probableLineupsBody } from "../../api/src/match-families.mjs";
import { createKeyring, verifyPass } from "../../account/src/pass.mjs";
import { createApi, ReadRefusal } from "../src/tools/api.mjs";
import { z } from "zod";
import { AGENT_TOOLS, OWN_TOOLS } from "../src/agent/tools.mjs";
import { inputSchemaOf, runTool, TOOLS } from "../src/tools/index.mjs";
import { competitionOf, createCatalogue, nationOf, seasonOf, ToolRefusal } from "../src/tools/scope.mjs";
import { ANSWERS, CALLS, fakeApi, FORBIDDEN, json } from "./fixtures/api.mjs";

const NOW = 1_798_100_000; // 2026-12-24
const keyring = createKeyring({ current: "k1", keys: { k1: Buffer.alloc(32, 7) } });
const ORIGIN = "https://read.test";
function setup({ level = 2, instead, redistributes = false, signal, ...options } = {}) {
  const server = fakeApi({ instead });
  const api = createApi({ origin: ORIGIN, keyring, fetch: server.fetch, clock: () => NOW, ...options });
  return { ...server, context: { read: api.reader({ accountId: "acc-1", level, signal }), catalogue: createCatalogue(), today: "2026-12-24", redistributes } };
}
const run = async (name, input, options) => runTool(name, input, setup(options).context);

/** The lengths of every list in a value. */
const lengths = (value) => (value === null || typeof value !== "object" ? [] : [...(Array.isArray(value) ? [value.length] : []), ...Object.values(value).flatMap(lengths)]);

test("every tool answers, in twenty rows and a few kilobytes at most", async () => {
  assert.equal(Object.keys(TOOLS).length, 18);
  assert.deepEqual([...new Set(CALLS.map(([name]) => name))].sort(), Object.keys(TOOLS).sort());
  for (const [name, input] of CALLS) {
    const { ok, value } = await run(name, input);
    assert.ok(ok, `${name}: ${JSON.stringify(value)}`);
    assert.ok(JSON.stringify(value).length < 8000, name);
    assert.ok(Math.max(0, ...lengths(value)) <= 20, name);
  }
});

test("what they say is what the reads hold", async () => {
  const player = (await run("fiche_joueur", { joueur: "p_aaaaa1" })).value;
  assert.deepEqual(player.saison_total, { matchs: 2, titularisations: 1, minutes: 120, buts: 1, passes_decisives: 0, xg: 0.62, xa: 0.2, tirs: 6, recuperations: 7, note_agonetic: 57.1 });
  assert.deepEqual(player.derniers_matchs[0], { match: "m_aaaaa2", date: "2026-11-14", rencontre: "Lille 1-1 Paris", minutes: 30, buts: 0, passes_decisives: 0, page: "/matchs/?id=m_aaaaa2" });
  const club = (await run("fiche_club", { club: "t_aaaaa1" })).value;
  assert.deepEqual(club.competitions[0].bilan, { joues: 2, victoires: 1, nuls: 1, defaites: 0, buts_pour: 3, buts_contre: 1 });
  assert.equal(club.entraineur, "Coach Paris");
  const match = (await run("match", { match: "m_aaaaa1" })).value;
  assert.equal(match.score, "2-0");
  assert.deepEqual(match.evenements, [{ minute: "45+2", type: "but", equipe: "Paris", joueur: "Élie Durand", id: "p_aaaaa1", penalty: true }]);
  assert.deepEqual(match.statistiques, { xg: { domicile: 1.9, exterieur: 0.4 } });
  const coming = (await run("match", { match: "m_aaaaa3" })).value;
  assert.equal(coming.score, undefined);
  assert.equal(coming.confrontations.bilan_pour, "Paris");
  const forecast = (await run("prevision_match", { match: "m_aaaaa3" })).value;
  assert.deepEqual(forecast.chances_pourcent, { domicile: 65.5, nul: 20.3, exterieur: 14.2 });
  assert.deepEqual(forecast.scores_probables[0], { score: "1-0", pourcent: 11 });
  assert.equal((await run("prevision_match", { match: "m_aaaaa1" })).value.remarque, "Pas de prévision d'Agonetic pour ce match.");
  assert.deepEqual((await run("prevision_saison", { competition: "Ligue 1" })).value.clubs[0].chances_pourcent, { champion: 80, podium: 95, cinq_premiers: 100, trois_derniers: 20 });
  assert.equal((await run("classement_agonetic", { liste: "joueurs", poste: "avant_centre" })).value.lignes[0].provisoire, "niveau de son championnat encore mal mesuré");
});

test("a season of more than 25 matches is counted whole", async () => {
  const season = Array.from({ length: 52 }, (_, i) => ({ matchId: `m_long${String(i).padStart(2, "0")}`, date: `2026-${String(12 - Math.floor(i / 28)).padStart(2, "0")}-${String(28 - (i % 28)).padStart(2, "0")}`, league: "Premier League", team: "Liverpool", minutes: 90, goals: 1 }));
  // As the read itself: 25 matches a page unless asked for more, the total beside them.
  const paged = (url) => (url.pathname === "/api/read/player" ? json({ data: { appearances: season.slice(0, Number(url.searchParams.get("limit") ?? 25)), fixtures: season.map((a) => ({ id: a.matchId, status: "finished" })), matches: [] }, pagination: { total: 52 } }) : null);
  const { value } = await run("fiche_joueur", { joueur: "p_aaaaa1" }, { instead: paged });
  assert.deepEqual([value.saison_total.matchs, value.saison_total.buts], [52, 52]);
});

test("the next matches start today, the played ones from the latest", async () => {
  const { context, asked } = setup();
  await runTool("calendrier", { competition: "Ligue 1" }, context);
  const next = asked.at(-1).query;
  assert.equal(next.get("status"), "upcoming");
  assert.equal(next.get("from"), "2026-12-24");
  assert.equal(next.get("order"), "asc");
  const { value } = await runTool("calendrier", { club: "t_aaaaa1", statut: "joues" }, context);
  assert.deepEqual(value.matchs.map((m) => m.match), ["m_aaaaa2", "m_aaaaa1"]);
  // The read gives a day's matches by identifier: the first to kick off is the next one all the same.
  const at = (id, time) => ({ id, date: "2026-12-26", time_utc: time && `2026-12-26T${time}:00Z`, status: "not_started" });
  const sameDay = (url) => (url.pathname === "/api/fixtures" ? json({ data: { matches: [at("m_unknwn", null), at("m_fulham", "15:00"), at("m_villa1", "12:30"), at("m_newcas", "20:00")].slice(0, Number(url.searchParams.get("limit"))) }, pagination: { nextCursor: null } }) : null);
  const day = (await run("calendrier", { competition: "Ligue 1", limite: 2 }, { instead: sameDay })).value;
  assert.deepEqual([day.matchs.map((m) => m.match), typeof day.suite], [["m_villa1", "m_fulham"], "string"]);
});

test("a name people use finds its competition; a shared one is given back with its candidates", () => {
  const known = ANSWERS["/api/dashboard/manifest"];
  assert.equal(competitionOf(known, "Bundesliga").country, "GER");
  assert.equal(competitionOf(known, "coupe du monde").id, "l_4WcUp1");
  assert.equal(competitionOf(known, "LIGUE 1").id, "l_3FJFUl");
  assert.throws(() => competitionOf(known, "super league"), (error) => error instanceof ToolRefusal && error.details.competitions.length === 2);
  assert.throws(() => competitionOf(known, "Ligue des étoiles"), (error) => error instanceof ToolRefusal && error.details.competitions.length === known.competitions.length);
  assert.equal(seasonOf(known, "2026").label, "2026/2027");
  assert.equal(seasonOf(known, "2026", competitionOf(known, "mondial")).label, "2025/2026", "a summer's World Cup is filed in the season it ends");
});

test("A10 a club's name gives the strongest club first, whatever the alphabet and the words people use", async () => {
  const clubs = async (texte, options) => (await run("rechercher", { texte }, options)).value.clubs?.map((c) => c.id) ?? [];
  assert.deepEqual(await clubs("Lyon"), ["t_aaaaa2", "t_aaaaa4"], "not the one that holds the letters inside a word");
  assert.deepEqual(await clubs("OM"), ["t_aaaaa8"]);
  assert.deepEqual(await clubs("Atlético Madrid"), ["t_aaaaa6"], "both words before one, the stronger club or not");
  assert.deepEqual(await clubs("Xyz Lyonnais FC"), ["t_aaaaa2"]);
  assert.deepEqual(await clubs("Inconnu Total"), []);
  const { context, asked } = setup();
  await runTool("rechercher", { texte: "Durand" }, context);
  assert.ok(asked.every((a) => a.path !== "/api/read/clubs"), "a person is found without the clubs' directory");
  const down = (url) => url.pathname === "/api/read/clubs" && json({}, 503);
  assert.deepEqual(await clubs("Lyon", { instead: down }), ["t_aaaaa4"], "without the directory, the search's own");
  assert.equal((await run("rechercher", { texte: "OM" }, { instead: down })).ok, false, "never « no such club » for a read that failed");
});

test("A15 a player or a club is read by its name, in the same call", async () => {
  const same = async (name, named, known) => assert.deepEqual((await run(name, named)).value, (await run(name, known)).value, name);
  await same("fiche_joueur", { joueur: "Élie Durand" }, { joueur: "p_aaaaa1" });
  await same("fiche_club", { club: "Paris" }, { club: "t_aaaaa1" });
  await same("meilleurs_joueurs", { statistique: "buts", club: "paris" }, { statistique: "buts", club: "t_aaaaa1" });
  await same("calendrier", { club: "Paris", statut: "joues" }, { club: "t_aaaaa1", statut: "joues" });
  const { context, asked } = setup();
  await runTool("calendrier", { club: "Paris", adversaire: "Lyon" }, context);
  assert.equal(asked.at(-1).query.get("teams"), "t_aaaaa1,t_aaaaa2");
});

test("A15 a name several players share is never read for one of them", async () => {
  const people = (...rows) => (url) => url.pathname === "/api/search" && json({ players: rows.map(([id, name, rank, meta = "Paris"]) => ({ id, name, rank, meta })), clubs: [], playersHasMore: false });
  const [paris, genoa] = [["p_aaaaa1", "Vitinha", 0], ["p_aaaaa2", "Vítinha", 0, "Genoa"]];
  const ask = (joueur, ...rows) => run("fiche_joueur", { joueur }, { instead: people(...rows) });
  const shared = await ask("Vitinha", paris, genoa);
  assert.equal(shared.ok, false);
  assert.deepEqual(shared.value.joueurs, [{ id: "p_aaaaa1", nom: "Vitinha", club: "Paris" }, { id: "p_aaaaa2", nom: "Vítinha", club: "Genoa" }]);
  // One whose whole name it is, beside others who only carry it: he is read, and they are told.
  const alone = await ask("Vitinha", paris, ["p_aaaaa3", "Vitinha Costa", 1, "Porto"]);
  assert.deepEqual([alone.ok, alone.value.id, alone.value.homonymes], [true, "p_aaaaa1", [{ id: "p_aaaaa3", nom: "Vitinha Costa", club: "Porto" }]]);
  // A well-known player is listed before the one whose whole name it is: both could be meant.
  const known = await ask("Vitinha", ["p_aaaaa3", "Vitinha Ferreira", 1], paris);
  assert.deepEqual([known.ok, known.value.joueurs?.map((p) => p.id)], [false, ["p_aaaaa3", "p_aaaaa1"]]);
  // « P. Martin » alone answers « Paul Martin » by its initial: it may be Pierre.
  assert.equal((await ask("Paul Martin", ["p_aaaaa1", "P. Martin", 2])).ok, false);
  assert.equal((await ask("Martin Paris", ["p_aaaaa1", "P. Martin", 2])).ok, true, "the club asked with the name is his");
  assert.match((await run("fiche_joueur", { joueur: "Personne" })).value.erreur, /Aucun joueur de ce nom en 2026\/2027/);
});

test("A15 the club a question gives tells the namesakes apart, whatever people call it", async () => {
  const asked = [];
  const paris = { id: "p_aaaaa1", name: "Vitinha", rank: 0, meta: "Paris Saint-Germain" };
  const others = [{ id: "p_aaaaa2", name: "Vítinha", rank: 0, meta: "Genoa" }, { id: "p_aaaaa3", name: "Vitinha", rank: 0, meta: "" }];
  // The one asked for is not among the first the search lists: it is asked again with his club.
  const instead = (listed) => (url) => {
    if (url.pathname !== "/api/search") return null;
    asked.push(url.searchParams.get("q"));
    return json({ players: url.searchParams.get("q") === "Vitinha" ? listed : [paris], clubs: [], playersHasMore: listed.length < 3 });
  };
  const ask = (club, listed = [...others, paris]) => run("fiche_joueur", { joueur: "Vitinha", club }, { instead: instead(listed) });
  for (const club of ["Paris Saint-Germain FC", "Paris Saint-Germain", "PSG"]) assert.equal((await ask(club)).value.id, "p_aaaaa1", club);
  assert.equal((await ask("Porto")).ok, false, "a club none of them plays for names nobody");
  asked.length = 0;
  assert.equal((await ask("PSG", others)).value.id, "p_aaaaa1");
  assert.deepEqual(asked, ["Vitinha", "Vitinha Paris Saint-Germain"]);
});

test("A19 a list of matches and a ranking give the page of their competition: the model made one up", async () => {
  const page = "/competitions/?id=l_3FJFUl";
  for (const [name, input] of [["calendrier", {}], ["meilleurs_joueurs", { statistique: "buts" }], ["meilleurs_joueurs", { statistique: "forme" }]]) {
    const one = (await run(name, name === "calendrier" ? { ...input, competition: "Ligue 1" } : { ...input, competitions: ["Ligue 1"] })).value;
    assert.equal(one.page, page, name);
    assert.equal((await run(name, name === "calendrier" ? { club: "Paris" } : input)).value.page, undefined, name);
  }
});

test("A20 a figure that means nothing alone says what it is", async () => {
  const club = (await run("classement_agonetic", { liste: "clubs" })).value.lignes[0];
  assert.ok("variation_elo_depuis_le_debut_de_saison" in club, JSON.stringify(club));
});

test("A16 the men's club is meant unless the question says otherwise: the women's have a ranking of their own", async () => {
  const listed = [["t_women1", "Chelsea FC Women", "Women's Super League", 1], ["t_men001", "Chelsea FC", "Premier League", 16]];
  const instead = (url) => {
    if (url.pathname === "/api/search") return json({ players: [], clubs: [], playersHasMore: false });
    if (url.pathname === "/api/read/clubs") return json({ data: { clubs: listed.map(([id, name, league, rank]) => ({ id, name, league, power: { rank } })) } });
  };
  const first = async (texte) => (await run("rechercher", { texte }, { instead })).value.clubs[0].id;
  assert.equal(await first("Chelsea"), "t_men001");
  for (const texte of ["Chelsea Women", "Chelsea féminines", "Chelsea femenino"]) assert.equal(await first(texte), "t_women1", texte);
});

test("A17 a match is found by its clubs: the last, the next, the one of a day", async () => {
  const found = async (input, name = "match") => {
    const { ok, value } = await run(name, input);
    return ok ? (value.id ?? value.match) : value.erreur;
  };
  assert.equal(await found({ club: "Paris", quand: "prochain" }), "m_aaaaa3");
  assert.equal(await found({ club: "Paris" }, "prevision_match"), "m_aaaaa3");
  assert.equal(await found({ club: "Paris", date: "2026-11-07" }), "m_aaaaa1");
  assert.equal(await found({ club: "Paris", adversaire: "Lyon", date: "2026-11-07" }), "m_aaaaa1");
  assert.match(await found({ club: "Paris", date: "2026-11-08" }), /Aucun match pour ces critères/);
  assert.match(await found({ club: "Paris", quand: "en_cours" }), /Aucun match pour ces critères/);
  assert.match(await found({}), /au moins un club/);
  for (const club of ["France", "Espagne", "Spain"]) assert.match(await found({ club }), /équipe nationale : appeler fiche_selection/, "never « Racing Club de France »");
  const { context, asked } = setup();
  await runTool("match", { club: "Paris" }, context);
  assert.ok(asked.some((a) => a.path === "/api/matches/m_aaaaa2"), "the last one played");
});

test("A18 a reader never waits for a catalogue that was already read this hour", async () => {
  let now = 0, count = 0;
  const catalogue = createCatalogue({ now: () => now });
  const read = async () => ({ defaultSeason: `season ${(count += 1)}`, seasons: [], competitions: [], clubsAhead: null });
  const season = async (reading = read) => (await catalogue(reading)).defaultSeason;
  assert.equal(await season(), "season 1");
  now = 6 * 60_000;
  assert.equal(await season(() => Promise.reject(new Error("down"))), "season 1", "a refresh that fails is nobody's problem");
  await new Promise(setImmediate);
  assert.equal(await season(), "season 1", "answered with the one held, the next one on its way");
  await new Promise(setImmediate);
  assert.equal(await season(), "season 2");
  now += 61 * 60_000;
  assert.equal(await season(), "season 3", "too old: waited for");
});

test("A1 the pass is signed at the reader's own level, for the account", async () => {
  for (const level of [1, 2, 3, 4]) {
    const { context, asked } = setup({ level });
    await runTool("ballon_or", {}, context);
    for (const { pass } of asked) {
      const found = verifyPass(pass, keyring, NOW);
      assert.equal(found.ok, true);
      assert.equal(found.level, level);
    }
  }
});

test("A2 a read the plan does not open is refused, and says so", async () => {
  const closed = (url) => url.pathname === "/api/rankings/level" && json({ error: { code: "PLAN_REQUIRED", minimumLevel: 2 } }, 403);
  assert.deepEqual(await run("classement_agonetic", { liste: "joueurs" }, { level: 1, instead: closed }), { ok: false, value: { erreur: "Donnée réservée à l'offre Plus.", reserve: true } });
});

test("A13 a free account gets the public half, is told what a plan adds, and never asks for it", async () => {
  const [match, season, player] = [["prevision_match", { match: "m_aaaaa3" }], ["prevision_saison", { competition: "Ligue 1" }], ["fiche_joueur", { joueur: "p_aaaaa1" }]];
  const free = async ([name, input]) => {
    const { context, asked } = setup({ level: 1 });
    const { ok, value } = await runTool(name, input, context);
    assert.ok(ok, JSON.stringify(value));
    assert.ok(asked.every(({ query }) => !query.has("depth")), name);
    assert.match(value.reserve, /réservé à l'offre Plus\.$/);
    return value;
  };
  const forecast = await free(match);
  assert.deepEqual(forecast.chances_pourcent, { domicile: 65.5, nul: 20.3, exterieur: 14.2 });
  for (const key of ["buts_attendus", "score_le_plus_probable", "scores_probables", "scores_groupes"]) assert.ok(!(key in forecast), key);
  const [paris] = (await free(season)).clubs;
  assert.deepEqual([paris.points_projetes, paris.place_la_plus_frequente, "chances_pourcent" in paris], [78.2, 1, false]);
  const totals = (await free(player)).saison_total;
  assert.deepEqual([totals.buts, "recuperations" in totals], [1, false]);
  for (const [name, input] of [match, season, player]) {
    const { context, asked } = setup({ level: 2 });
    assert.equal((await runTool(name, input, context)).value.reserve, undefined, name);
    assert.ok(asked.some(({ query }) => query.get("depth") === "full"), name);
  }
});

test("A14 a statistic that a plan opens is asked in full, so the gate alone decides", async () => {
  const depthOf = async (statistique) => {
    const { context, asked } = setup({ level: 1 });
    await runTool("meilleurs_joueurs", { statistique }, context);
    return asked.find((a) => a.path === "/api/read/players").query.get("depth");
  };
  for (const statistique of ["buts", "xg", "note_agonetic", "reussite_devant_le_but", "arrets"]) assert.equal(await depthOf(statistique), null, statistique);
  for (const statistique of ["recuperations", "xg_hors_penalty", "fautes_commises"]) assert.equal(await depthOf(statistique), "full", statistique);
});

test("A3 a busy base is asked once more, never twice", async () => {
  let failures = 1;
  const flaky = setup({ instead: (url) => (url.pathname === "/api/rankings/award" && failures-- > 0 ? json({}, 503) : null) });
  assert.equal((await runTool("ballon_or", {}, flaky.context)).ok, true);
  const down = setup({ instead: (url) => (url.pathname === "/api/rankings/award" ? json({}, 503) : null) });
  assert.deepEqual(await runTool("ballon_or", {}, down.context), { ok: false, value: { erreur: "Donnée momentanément indisponible. Réessayer dans un instant." } });
  assert.equal(down.asked.filter((a) => a.path === "/api/rankings/award").length, 2);
});

test("A4 an answer too large, too slow, or not JSON is a read that failed", async () => {
  const page = () => new Response("<html>", { status: 200 });
  assert.equal((await run("ballon_or", {}, { instead: (url) => (url.pathname === "/api/rankings/award" ? page() : null) })).ok, false);
  assert.equal((await run("ballon_or", {}, { maxBytes: 40 })).ok, false);
  const never = (_, options) => new Promise((resolve, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason)));
  const slow = createApi({ origin: ORIGIN, keyring, fetch: never, clock: () => NOW, timeoutMs: 20 }).reader({ accountId: "a", level: 1 });
  const alive = setInterval(() => {}, 1000);
  await assert.rejects(slow("/api/status"), (error) => error instanceof ReadRefusal && error.kind === "busy");
  clearInterval(alive);
});

test("A5 cancellation keeps an in-flight error and stops the retry", async () => {
  const stop = new AbortController();
  let attempts = 0;
  const { context } = setup({
    signal: stop.signal,
    instead: () => {
      attempts++;
      stop.abort(new Error("left"));
      return Promise.reject(new Error("aborted"));
    },
  });
  await assert.rejects(runTool("ballon_or", {}, context), /aborted/);
  assert.equal(attempts, 1);
});

test("A5 a question cancelled before the first read sends no request", async () => {
  const stop = new AbortController();
  stop.abort(new Error("left"));
  const { context } = setup({ signal: stop.signal, instead: () => assert.fail("request after cancellation") });
  await assert.rejects(runTool("ballon_or", {}, context), (error) => error === stop.signal.reason);
});

test("A6 the reads go to one exact origin, with no redirect followed and no path of the model's", async () => {
  for (const origin of ["http://read.test", "https://read.test/", "https://user@read.test"]) assert.throws(() => createApi({ origin, keyring }));
  const { context, asked } = setup();
  await runTool("fiche_joueur", { joueur: "p_aaaaa1" }, context);
  assert.ok(asked.length > 2 && asked.every(({ options }) => options.redirect === "error"));
  await assert.rejects(context.read("https://elsewhere.test/api/x"), ReadRefusal);
  await assert.rejects(context.read("/api/../account"), ReadRefusal);
});

test("A10 a national team is found in each of the site's languages: a refusal costs one more turn", async () => {
  for (const selection of ["France", "Francia", "Frankreich", "Frankrijk", "França", "Франция"])
    assert.equal((await run("fiche_selection", { selection })).value.nom, "France", selection);
  const home = [{ id: "t_eng001", name: "England" }, { id: "t_sco001", name: "Scotland" }, { id: "t_usa001", name: "USA" }, { id: "t_rus001", name: "Russia" }];
  for (const [text, id] of [["Inglaterra", "t_eng001"], ["Schottland", "t_sco001"], ["Estados Unidos", "t_usa001"], ["Rusia", "t_rus001"], ["Шотландия", "t_sco001"], ["Atlántida", undefined]])
    assert.equal(nationOf(home, text)?.id, id, text);
});

test("A7 what does not exist is said, not made up", async () => {
  assert.deepEqual(await run("fiche_joueur", { joueur: "p_zzzzzz" }), { ok: false, value: { erreur: "Agonetic n'a pas cette donnée." } });
  assert.deepEqual(await run("fiche_selection", { selection: "Atlantide" }), { ok: false, value: { erreur: "Sélection inconnue d'Agonetic." } });
  assert.equal((await run("classement", { competition: "Ligue 1", saison: "1998/1999" })).value.saisons.length, 2);
});

test("A8 an input outside the schema never reaches a read", async () => {
  for (const [name, input] of [
    ["match", { match: "../../ops" }],
    ["fiche_joueur", { joueur: "p_aaaaa1", colonnes: "*" }],
    ["meilleurs_joueurs", { statistique: "valeur_marchande" }],
    ["ballon_or", { limite: 500 }],
    ["calendrier", { du: "hier" }],
    ["effacer", {}],
    ["constructor", {}],
  ]) {
    const { context, asked } = setup();
    assert.equal((await runTool(name, input, context)).ok, false, name);
    assert.equal(asked.length, 0, name);
  }
});

test("A6 a text given for a name is only ever searched", async () => {
  for (const [name, input] of [["fiche_joueur", { joueur: "../../ops" }], ["fiche_club", { club: "/api/ops?x=1" }], ["match", { club: "t_../ops" }]]) {
    const { context, asked } = setup();
    assert.equal((await runTool(name, input, context)).ok, false, name);
    assert.deepEqual(asked.filter((a) => !["/api/dashboard/manifest", "/api/search", "/api/read/clubs"].includes(a.path)), [], name);
  }
});

test("A9 the schemas are closed, and every field of them is described or named", () => {
  for (const [name, tool] of Object.entries(TOOLS)) {
    const schema = inputSchemaOf(tool);
    assert.equal(schema.additionalProperties, false, name);
    assert.equal(schema.type, "object", name);
    assert.ok(tool.description.length > 60 && tool.title, name);
  }
});

test("E1 no price, contract, foot, photo, crest or provider's address leaves a tool", async () => {
  for (const redistributes of [false, true])
    for (const [name, input] of CALLS) {
      const text = JSON.stringify((await run(name, input, { redistributes })).value);
      assert.ok(!text.includes(FORBIDDEN), `${name}: ${text}`);
      assert.ok(!/https?:|image|crest|photo/i.test(text), `${name}: ${text}`);
    }
});

test("E2 no tool reads a route of the excluded sources", async () => {
  const { context, asked } = setup();
  for (const [name, input] of CALLS) await runTool(name, input, context);
  for (const { path, query } of asked) {
    assert.ok(!/odds|archives|transfer|market|contract|injur|absen|associations|ops|crest/.test(path), path);
    assert.equal(query.get("whole"), null);
    assert.ok(Number(query.get("limit") ?? 0) <= 200, path);
  }
});

test("E3 a source that asks for a credit has it in the site, and stays out of the MCP server", async () => {
  const shown = (await run("fiche_selection", { selection: "France" })).value;
  assert.deepEqual(shown.sources, ["OpenLigaDB (ODbL)", "OpenFootball ; The Fjelstul World Cup Database (© 2023 Joshua C. Fjelstul, CC BY-SA 4.0)"]);
  assert.equal(shown.derniers_matchs.length, 2);
  assert.equal(shown.grands_tournois.length, 1);
  const handed = (await run("fiche_selection", { selection: "France" }, { redistributes: true })).value;
  assert.deepEqual(handed.derniers_matchs.map((m) => m.match), ["m_nation"]);
  for (const key of ["prochains_matchs", "grands_tournois", "sources"]) assert.equal(handed[key], undefined, key);
});

test("the standings use the catalogue's exact key, projections the site's year pair", async (t) => {
  for (const [native, value, canonical] of [
    ["2026-2027", undefined, "2026/2027"], ["2026-2027", "2026/27", "2026/2027"],
    ["2026/2027", "2026-27", "2026/2027"], ["2026", "2026", "2026/2027"],
    ["2026 Canada-Mexico-USA", "2026 Canada-Mexico-USA", "2026/2027"],
  ]) {
    await t.test(native + " as " + value, async () => {
      const known = ANSWERS["/api/dashboard/manifest"];
      const instead = (url) => {
        if (url.pathname === "/api/dashboard/manifest") return json({ ...known, competitions: [{ ...known.competitions[0], seasons: [native] }] });
        if (url.pathname === "/api/standings") return json({ season: native, tables: [
          { stage: "apertura", name: "Groupe A", rows: [{ position: 1, name: "Sud" }] },
          { stage: "clausura", name: "Groupe A", rows: [{ position: 1, name: "Nord" }] },
        ] });
      };
      for (const redistributes of [true, false]) {
        const { asked, context } = setup({ instead, redistributes });
        const input = { competition: "Ligue 1", saison: value };
        const table = await runTool("classement", input, context);
        assert.equal(asked.find((r) => r.path === "/api/standings")?.query.get("season"), native, JSON.stringify(table));
        assert.deepEqual(table.value.tableaux.map((r) => [r.stage, r.nom, r.clubs[0].club]), [["apertura", "Groupe A", "Sud"], ["clausura", "Groupe A", "Nord"]]);
        const projection = await runTool("prevision_saison", input, context);
        assert.equal(asked.find((r) => r.path === "/api/forecasts/season")?.query.get("season"), canonical, JSON.stringify(projection));
        assert.ok(projection.ok);
      }
    });
  }
});
test("no season is silently corrected to another year", async () => {
  for (const saison of ["2026-2025", "2026/26", "2026/28", "2026/027", "1998/1999", "2026 Trophée"]) {
    const { asked, context } = setup();
    for (const name of ["classement", "prevision_saison"]) assert.ok(!(await runTool(name, { competition: "Ligue 1", saison }, context)).ok, saison);
    assert.ok(asked.every((r) => r.path === "/api/dashboard/manifest"));
  }
});

test("every forecast club and the playoff and elimination chances are reachable", async () => {
  const teams = Array.from({ length: 36 }, (_, i) => ({
    name: "Club " + (i + 1), id: "t_" + String(i).padStart(6, "0"), stages: { win: (36 - i) / 666, playoff: 0.6, out: i ? 0.25 : 0 },
  }));
  const instead = (url) => url.pathname === "/api/forecasts/season" && json({ format: "league-phase", season: "2025/2026", teams });
  const first = (await run("prevision_saison", { competition: "Ligue 1", saison: "2025/26" }, { instead })).value;
  assert.deepEqual([first.clubs_total, first.clubs.length, first.page_suivante], [36, 20, 2]);
  assert.equal(first.clubs[0].chances_pourcent.elimination, 0);
  const rest = (await run("prevision_saison", { competition: "Ligue 1", saison: "2025/26", page: first.page_suivante }, { instead })).value;
  assert.deepEqual([rest.clubs_total, rest.clubs.length, rest.page_suivante], [36, 16, undefined]);
  assert.deepEqual([...first.clubs, ...rest.clubs].map((r) => r.id), teams.map((r) => r.id));
  const odds = rest.clubs.at(-1).chances_pourcent;
  assert.deepEqual([odds.barrages, odds.elimination], [60, 25]);
  const last = await run("prevision_saison", { competition: "Ligue 1", limite: 1, page: 36 }, { instead });
  assert.equal(last.value.clubs[0].club, "Club 36");
});

test("unsupported filters return an explanation before reading any list", async () => {
  for (const criteria of [{ page: 2 }, { minutes_minimum: 6000 }, { base: "par_90" }, { ordre: "croissant" }, { poste: "milieu" }]) {
    const { asked, context } = setup();
    const res = await runTool("meilleurs_joueurs", { statistique: "forme", ...criteria }, context);
    assert.equal(res.ok, false, JSON.stringify(criteria));
    assert.match(res.value.erreur, /forme/i);
    assert.equal(asked.some((r) => r.path === "/api/player-form"), false);
  }
  for (const liste of ["clubs", "selections"]) assert.equal((await run("classement_agonetic", { liste, poste: "gardien" })).ok, false);
});

test("the reader lands in the requested season from every historical link even after the answer streams", async () => {
  for (const [name, input] of [...CALLS, ["rechercher", { texte: "France" }], ["rechercher", { texte: "Ligue 1" }]]) {
    if (["match", "prevision_match", "calendrier", "simuler_saison", "simuler_transfert"].includes(name)) continue;
    const { ok, value } = await run(name, { ...input, saison: "2025/26" });
    assert.ok(ok, JSON.stringify(value));
    const links = createLinks();
    links.learn(value);
    function follow(obj) {
      if (!obj || typeof obj !== "object") return 0;
      const nested = Object.values(obj).reduce((n, item) => n + follow(item), 0);
      if (!obj.page || obj.page.startsWith("/matchs/")) return nested;
      const asked = new URL(obj.page, "https://site.test").searchParams.get("season");
      assert.equal(pageSeason(ANSWERS["/api/dashboard/manifest"], { asked }), "2025/2026", name + " " + obj.page);
      const text = "[Fiche](" + obj.page + ")";
      assert.equal(links.push(text.slice(0, 10)) + links.push(text.slice(10)) + links.end(), text);
      return nested + 1;
    }
    assert.ok(follow(value) > 0, name);
  }
});

test("complete the boundary day before taking the first or the latest kickoffs", async () => {
  for (const statut of ["a_venir", "joues"]) {
    const time = statut === "joues" ? "23:00" : "09:00";
    const match = ANSWERS["/api/matches/m_aaaaa3"].data;
    const row = (i, hour) => ({ ...match, id: "m_" + String(i).padStart(6, "0"), time_utc: match.date + "T" + hour + ":00Z" });
    const first = Array.from({ length: 100 }, (_, i) => row(i, "18:00"));
    const instead = (url) => {
      if (url.pathname !== "/api/fixtures") return;
      const next = url.searchParams.get("cursor") === "c1";
      return json({ data: { matches: next ? [row(100, time)] : first }, pagination: { nextCursor: next ? null : "c1" } });
    };
    const result = await run("calendrier", { statut, limite: 1 }, { instead });
    assert.equal(result.value.matchs[0].heure_utc, time);
    assert.ok(result.value.suite);
    const broken = (url) => url.pathname === "/api/fixtures" && json({ data: { matches: first }, pagination: { nextCursor: "c1" } });
    assert.equal((await run("calendrier", { statut, limite: 1 }, { instead: broken })).ok, false);
  }
});

test("a season pins the publication and cannot silently omit, repeat or mix pages", async () => {
  for (const bad of [null, "empty", "overlap", "generation", "total"]) {
    const match = ANSWERS["/api/matches/m_aaaaa1"].data;
    const row = (i) => ({ ...match, id: "m_" + String(i).padStart(6, "0") });
    const first = Array.from({ length: 100 }, (_, i) => row(i));
    const instead = (url) => {
      if (url.pathname !== "/api/read/club") return;
      const q = url.searchParams, page = Number(q.get("page"));
      if (page > 1) assert.equal(q.get("generation"), "42");
      const fixtures = page === 1 ? first : bad === "empty" ? [] : [row(bad === "overlap" ? 0 : 100)];
      const { data } = ANSWERS["/api/read/club"](q);
      return json({ data: { ...data, fixtures }, meta: { generation: page > 1 && bad === "generation" ? "43" : "42" },
        pagination: { page, pages: 2, limit: 100, total: page > 1 && bad === "total" ? 102 : 101 } });
    };
    const result = await run("fiche_club", { club: "t_aaaaa1" }, { instead });
    if (bad) assert.equal(result.ok, false, bad);
    else assert.equal(result.value.competitions[0].bilan.joues, 101);
  }
});

test("a list whose first page the edge kept from an older publication is read again from the start, twice at most", async () => {
  const match = ANSWERS["/api/matches/m_aaaaa1"].data, rows = Array.from({ length: 101 }, (_, i) => ({ ...match, id: "m_" + String(i).padStart(6, "0") }));
  for (const stale of [1, 2, 3]) {
    // The edge holds the first page of `stale` sizes under publication 42; the base is at 43.
    const kept = new Set(Array.from({ length: stale }, (_, i) => 100 - i)), asked = [];
    const instead = (url) => {
      const q = url.searchParams, limit = Number(q.get("limit")), pin = q.get("generation") ?? q.get("cursor")?.split(".")[0];
      if (!["/api/read/club", "/api/fixtures"].includes(url.pathname)) return;
      asked.push(limit);
      if (pin && pin !== "43") return json({ error: { code: "PUBLICATION_CHANGED" } }, 409);
      const generation = pin ?? (kept.has(limit) ? "42" : "43"), page = Number(q.get("page") ?? q.get("cursor")?.split(".")[1] ?? 1);
      const part = rows.slice((page - 1) * limit, page * limit), isLast = page * limit >= rows.length;
      if (url.pathname === "/api/fixtures") return json({ data: { matches: part }, pagination: { generation, nextCursor: isLast ? null : `${generation}.${page + 1}` } });
      return json({ data: { ...ANSWERS["/api/read/club"](q).data, fixtures: part }, meta: { generation }, pagination: { page, pages: Math.ceil(101 / limit), limit, total: 101 } });
    };
    const club = await run("fiche_club", { club: "t_aaaaa1" }, { instead });
    assert.equal(club.ok, stale < 3, `club ${stale}`);
    if (club.ok) assert.equal(club.value.competitions[0].bilan.joues, 101);
    // A pinned page refused once is never asked again as it was.
    assert.equal(asked.length, 2 * Math.min(stale + 1, 3), `${asked}`);
    assert.equal((await run("calendrier", { club: "t_aaaaa1", adversaire: "t_aaaaa2", statut: "joues" }, { instead })).ok, stale < 3, `fixtures ${stale}`);
  }
});

test("official and provisional starters are chosen separately on each side as the team sheets arrive", async () => {
  const match = "m_aaaaa3", f = { id: match, home_team_id: "t_aaaaa1", away_team_id: "t_aaaaa3", home_internal_id: 1, away_internal_id: 3 };
  const probable = probableLineupsBody(f,
    ["home", "away"].map((side) => ({ side, players: [{ name: "Probable " + side, role: "starter" }] })),
    "2026-12-27T00:00:00.000Z");
  for (const confirmed of [true, false, null]) {
    const published = lineupsBody(f,
      [{ internal_team_id: 1, retained_team_id: "t_aaaaa1", coach: "Coach", confirmed }],
      [{ internal_team_id: 1, name: "Titulaire", is_starter: true }]);
    const instead = (url) => {
      if (url.pathname.endsWith("/lineups")) return json({ data: published });
      if (url.pathname.endsWith("/lineups/probable")) return json({ data: probable });
    };
    const res = await run("match", { match }, { instead });
    const lineups = res.value.compositions;
    assert.deepEqual(lineups.domicile.titulaires, ["Titulaire"]);
    assert.equal(lineups.domicile.statut, confirmed ? "officielle" : "probable");
    assert.equal(lineups.domicile.entraineur, "Coach");
    assert.deepEqual(lineups.exterieur.titulaires, ["Probable away"]);
    assert.equal(lineups.exterieur.statut, "probable");
    assert.doesNotMatch(JSON.stringify(res.value), /Probable home/);
  }
});

test("lineup forecasts replace every field and both open score intervals stay outside exact rankings", async (t) => {
  const earlier = { home: 0.908, draw: 0.065, away: 0.027, homeGoals: 3.5, awayGoals: 0.5, grid: scoreGrid(3.5, 0.5), score: [3, 0] };
  const updated = { home: 0.842, draw: 0.104, away: 0.054, homeGoals: 3.1, awayGoals: 0.7, grid: scoreGrid(3.1, 0.7), score: [3, 0] };
  for (const [label, lineups, selected] of [
    ["pre-lineup", undefined, earlier],
    ["missing the away side", { home: { deviation: 0 }, forecast: updated }, earlier],
    ["missing the home side", { away: { deviation: 0 }, forecast: updated }, earlier],
    ["both lineups", { home: { deviation: 0 }, away: { deviation: 0 }, forecast: updated }, updated],
  ]) await t.test(label, async () => {
    const instead = (url) => url.pathname === "/api/forecasts/match" && json({ forecast: earlier, lineups });
    const { value } = await run("prevision_match", { match: "m_aaaaa3" }, { instead });
    const percent = (n) => Math.round(n * 1000) / 10;
    assert.deepEqual(value.chances_pourcent, { domicile: percent(selected.home), nul: percent(selected.draw), exterieur: percent(selected.away) });
    assert.equal(Boolean(value.compositions_confirmees), selected === updated);
    assert.deepEqual(value.buts_attendus, { domicile: selected.homeGoals, exterieur: selected.awayGoals });
    assert.deepEqual(value.scores_probables[0], { score: "3-0", pourcent: percent(selected.grid[3][0]) });
    assert.equal(value.score_le_plus_probable, "3-0");
    assert.ok(value.scores_probables.every((r) => /^[0-4]-[0-4]$/.test(r.score)));
    for (const [label, h, a] of [["5+-0", 5, 0], ["0-5+", 0, 5], ["5+-5+", 5, 5]])
      assert.equal(value.scores_groupes.find((r) => r.score === label)?.pourcent, percent(selected.grid[h][a]));
  });
});

test("goals retain their half, a dismissal counts once, and shootout kicks stay out of the match score", async () => {
  const match = "m_aaaaa1", f = { id: match, home_team_id: "t_aaaaa1", away_team_id: "t_aaaaa2" };
  const goal = (minute, period, team_id) => ({ event_type: "goal", minute, period, team_id, is_penalty: true });
  const card = { event_type: "red_card", minute: 70, period: "second_half", team_id: f.home_team_id, player_id: "p_aaaaa1", player_name: "Dismissed" };
  const data = eventsBody(f, [
    goal(47, "second_half", f.away_team_id), goal(48, "first_half", f.home_team_id),
    card, { ...card, event_type: "second_yellow" }, { ...card, player_id: "p_aaaaa2", player_name: "Other" },
    { event_type: "yellow_card", minute: 73, period: "second_half" },
    goal(121, "penalties", f.home_team_id),
  ]);
  const instead = (url) => {
    if (url.pathname.endsWith("/events")) return json({ data });
    if (url.pathname.endsWith(match)) return json({ data: { ...ANSWERS[url.pathname].data, score_home: 1, score_away: 1, score_penalty_home: 1, score_penalty_away: 0 } });
  };
  const { value } = await run("match", { match }, { instead });
  assert.deepEqual([value.score, value.tirs_au_but], ["1-1", "1-0"]);
  assert.deepEqual(value.evenements.map((r) => [r.minute, r.type, r.equipe]), [
    ["45+3", "but", "Paris"], [47, "but", "Lyon"], [70, "deuxième carton jaune", "Paris"], [70, "carton rouge", "Paris"], [73, "carton jaune", undefined],
  ]);
  assert.equal(value.evenements[3].joueur, "Other");
  assert.deepEqual(value.seance_tirs_au_but.map((r) => r.equipe), ["Paris"]);
});

test("club leaders and a player who already has more games in the new year use the club calendar unless specified", async () => {
  const club = "t_aaaaa1", next = "2027/2028";
  const known = ANSWERS["/api/dashboard/manifest"];
  const instead = (url) => {
    if (url.pathname === "/api/dashboard/manifest") return json({ ...known, seasons: [{ id: next, chunks: [] }, ...known.seasons], clubsAhead: { clubs: [club], season: next } });
    if (url.pathname !== "/api/read/player") return;
    const { data } = ANSWERS["/api/read/player"](url.searchParams);
    return json({ data: { ...data, appearances: data.appearances.map((a) => ({ ...a, teamId: club, date: url.searchParams.get("season") === next ? "2027-03-10" : a.date })) } });
  };
  for (const saison of [undefined, known.defaultSeason, "2025/2026"]) {
    for (const [name, input] of [["meilleurs_joueurs", { club, statistique: "buts" }], ["fiche_joueur", { joueur: "p_aaaaa1" }]]) {
      const { context } = setup({ instead });
      const result = await runTool(name, { ...input, saison }, { ...context, today: "2027-03-22" });
      assert.equal(result.value.saison, saison ?? next);
      if (result.value.page) assert.ok(result.value.page.endsWith("season=" + (saison ?? next)));
    }
  }
});

test("the pre-match record includes head-to-heads on later pages", async () => {
  const match = ANSWERS["/api/matches/m_aaaaa1"].data;
  const instead = (url) => {
    if (url.pathname !== "/api/fixtures") return;
    const start = url.searchParams.has("cursor") ? Number(url.searchParams.get("cursor")) : 0;
    const n = Math.min(101 - start, Number(url.searchParams.get("limit")));
    const matches = Array.from({ length: n }, (_, i) => ({ ...match, id: "m_" + String(start + i).padStart(6, "0") }));
    return json({ data: { matches }, pagination: { nextCursor: start + n < 101 ? String(start + n) : null } });
  };
  const { value } = await run("match", { match: "m_aaaaa3" }, { instead });
  assert.equal(value.confrontations.joues, 101);
  assert.equal(value.confrontations.derniers.length, 5);
});

test("a known club remains identified when its selected season is empty", async () => {
  const { ok, value } = await run("fiche_club", { club: "t_aaaaa2", saison: "2025/26" });
  assert.equal(ok, true);
  assert.equal(value.nom, "Lyon");
  assert.match(value.remarque, /Aucun match.*2025\/2026/);
});

test("a cup from one of its rounds: the day it began, the last season that reached it (G1, G2)", async () => {
  const played = (season, rounds) => rounds.map(([date, round_name], i) => ({ id: `m_${season.slice(2, 4)}${String(i).padStart(4, "0")}`, date, round_name, status: "finished" }));
  const seasons = {
    "2026/2027": played("2026/2027", [["2026-12-09", "6"]]),
    "2025/2026": played("2025/2026", [["2026-07-19", "final"], ["2026-07-12", "1/4"], ["2026-07-09", "1/4"], ["2026-07-07", "1/8"], ["2026-07-04", "1/8"], ["2026-07-04", "1/16"], ["2026-06-24", "3"]]),
  };
  const instead = (url) => (url.pathname === "/api/fixtures" ? json({ data: { matches: seasons[url.searchParams.get("season")] ?? [] }, pagination: { nextCursor: null } }) : null);
  const ask = async (input, options) => {
    const { context, asked } = setup({ instead });
    const out = await runTool("meilleurs_joueurs", { statistique: "buts", competitions: ["Ligue 1"], ...input }, context, options);
    return { ...out, query: asked.findLast((a) => a.path === "/api/read/players")?.query };
  };
  const quarters = await ask({ a_partir_du_tour: "quarts", minutes_minimum: 34 }, { isDrawn: true });
  assert.deepEqual([quarters.value.saison, quarters.value.du], ["2025/2026", "2026-07-09"]);
  assert.equal(quarters.value.remarque, "Aucun match joué en 2026/2027 pour les quarts de finale : la saison lue est 2025/2026.");
  assert.equal((await ask({ a_partir_du_tour: "quarts", saison: "2025/2026" })).value.remarque, undefined, "the season asked needs no word");
  assert.deepEqual(["season", "from", "to", "minTotalMinutes", "depth"].map((key) => quarters.query.get(key)), ["2025/2026", "2026-07-09", null, "34", "full"]);
  assert.deepEqual([quarters.chart.scope, quarters.chart.round, quarters.chart.minutes], [["Ligue 1", "2025/2026"], "quarts", 34]);
  assert.match(quarters.value.joueurs[0].page, /season=2025\/2026/);
  // A round that starts the day the one before ends: dates cannot tell them apart, and the answer says so.
  assert.match((await ask({ a_partir_du_tour: "huitiemes" })).value.remarque, /1 match/);
  const coming = await ask({ a_partir_du_tour: "quarts", saison: "2026/2027" });
  assert.deepEqual([coming.ok, coming.query], [false, undefined]);
  assert.match(coming.value.erreur, /quarts de finale de Ligue 1 en 2026\/2027/);
  for (const input of [{ a_partir_du_tour: "quarts", competitions: ["Ligue 1", "World Cup"] }, { a_partir_du_tour: "quarts", du: "2026-07-01" }, { du: "2026-07-02", au: "2026-07-01" }])
    assert.equal((await ask(input)).ok, false, JSON.stringify(input));
});

test("a chart holds the read's own figures, more lines than the model reads, and only when asked (G3, G4)", async () => {
  const ask = async (name, input, options, setting) => runTool(name, input, setup(setting).context, options);
  assert.equal((await ask("meilleurs_joueurs", { statistique: "buts" })).chart, undefined);
  const scorers = await ask("meilleurs_joueurs", { statistique: "buts", limite: 5 }, { isDrawn: true });
  assert.deepEqual([scorers.value.joueurs.length, scorers.chart.isWhole], [5, false]);
  assert.deepEqual(scorers.chart.measures, [{ key: "goals", base: "total" }]);
  assert.deepEqual(scorers.chart.rows[0], { name: "Joueur 1", team: "Paris", page: "/joueurs/?id=p_rank00", matches: 12, minutes: 1010, values: [20] });
  assert.ok(!JSON.stringify(scorers.chart).includes(FORBIDDEN));
  // Four places in the invented projection, one club: under three lines there is nothing to draw.
  assert.equal((await ask("prevision_saison", { competition: "Ligue 1" }, { isDrawn: true })).chart, undefined);
  // Not drawable: the lowest first, a second page, a gap that goes under zero, a tool without lines.
  for (const [name, input] of [["meilleurs_joueurs", { statistique: "buts", ordre: "croissant" }], ["meilleurs_joueurs", { statistique: "buts", page: 2 }], ["meilleurs_joueurs", { statistique: "reussite_devant_le_but" }], ["classement", { competition: "Ligue 1" }]]) {
    const out = await ask(name, input, { isDrawn: true });
    assert.deepEqual([out.ok, out.chart], [true, undefined], JSON.stringify(input));
  }
  const teams = ["Paris", "Lyon", "Lille"].map((name, i) => ({ id: `t_aaaaa${i + 1}`, name, projectedPoints: 78.24 - i, places: [0.8 / (i + 1), 0.1, 0.1] }));
  const projection = await ask("prevision_saison", { competition: "Ligue 1", limite: 1 }, { isDrawn: true }, { instead: (url) => (url.pathname === "/api/forecasts/season" ? json({ season: "2026/2027", format: "league", teams }) : null) });
  assert.equal(projection.value.clubs.length, 1);
  assert.deepEqual(projection.chart.measures.map((m) => m.key), ["champion", "podium", "projectedPoints"]);
  assert.deepEqual(projection.chart.rows[1], { name: "Lyon", page: "/clubs/?id=t_aaaaa2", values: [40, 60, 77.2] });
});

test("a list cut among equals says who else has the last line's figure (A21)", async () => {
  const goals = [8, 6, 6, 6, 6, 6, 6, 5];
  const players = goals.map((n, i) => ({ id: `p_equal${i}`, name: `Joueur ${i + 1}`, team: "Paris", matches: 6, goals: n }));
  const instead = (url) => (url.pathname === "/api/read/players" ? json({ data: { players: players.slice(0, Number(url.searchParams.get("limit"))) }, pagination: { total: players.length } }) : null);
  const top = async (input, options) => (await runTool("meilleurs_joueurs", { statistique: "buts", ...input }, setup({ instead }).context, options)).value;
  const cut = await top({ limite: 5 });
  assert.equal(cut.joueurs.length, 5);
  assert.deepEqual(cut.a_egalite_avec_la_derniere_ligne, { nombre: 2, joueurs: ["Joueur 6 (Paris)", "Joueur 7 (Paris)"] });
  assert.deepEqual((await top({ limite: 5 }, { isDrawn: true })).a_egalite_avec_la_derniere_ligne, cut.a_egalite_avec_la_derniere_ligne);
  assert.equal((await top({ limite: 7 })).a_egalite_avec_la_derniere_ligne, undefined, "the next one has less");
  assert.equal((await top({ limite: 8 })).a_egalite_avec_la_derniere_ligne, undefined, "the whole list");
  assert.deepEqual(cut.joueurs.map((r) => r.rang), [1, 2, 2, 2, 2], "equals share their place");
  // More equals than were read: how many is not known, and is not said.
  const zeros = Array.from({ length: 60 }, (_, i) => ({ id: `p_zero${String(i).padStart(2, "0")}`, name: `Joueur ${i}`, matches: 1, goals: 0 }));
  const many = (await runTool("meilleurs_joueurs", { statistique: "buts", limite: 5 }, setup({ instead: (url) => (url.pathname === "/api/read/players" ? json({ data: { players: zeros.slice(0, Number(url.searchParams.get("limit"))) }, pagination: { total: 60 } }) : null) }).context)).value;
  assert.equal(many.a_egalite_avec_la_derniere_ligne.nombre, "plus de 10");
  assert.equal(many.a_egalite_avec_la_derniere_ligne.joueurs, undefined);
});

test("a projection's place is the site's, by its points; where a club ends most often is said apart (A22)", async () => {
  const teams = [["Paris", 83.2, 1], ["Monaco", 58.7, 3], ["Marseille", 57.8, 2]].map(([name, projectedPoints, place], i) => ({ id: `t_aaaaa${i + 1}`, name, projectedPoints, place }));
  const instead = (url) => (url.pathname === "/api/forecasts/season" ? json({ season: "2026/2027", format: "league", teams }) : null);
  const { value } = await run("prevision_saison", { competition: "Ligue 1" }, { instead });
  assert.deepEqual(value.clubs.map((c) => [c.club, c.rang, c.place_la_plus_frequente]), [["Paris", 1, 1], ["Monaco", 2, 3], ["Marseille", 3, 2]]);
  assert.equal((await run("prevision_saison", { competition: "Ligue 1", limite: 1, page: 2 }, { instead })).value.clubs[0].rang, 2);
});

test("Agon's own tools are unknown to who does not name them: the MCP server never runs one", async () => {
  assert.deepEqual(Object.keys(AGENT_TOOLS), [...Object.keys(TOOLS), ...Object.keys(OWN_TOOLS)]);
  const spent = [];
  const tools = { ...TOOLS, ecrire: { title: "Écrire", input: z.strictObject({}), run: async (input, { spend }) => (spend({ output_tokens: 5 }), { fait: true }) } };
  assert.deepEqual(await runTool("ecrire", {}, setup().context), { ok: false, value: { erreur: "Outil inconnu." } });
  assert.deepEqual(await runTool("ecrire", {}, setup().context, { tools, spend: (usage) => spent.push(usage) }), { ok: true, value: { fait: true } });
  assert.deepEqual(spent, [{ output_tokens: 5 }]);
});
