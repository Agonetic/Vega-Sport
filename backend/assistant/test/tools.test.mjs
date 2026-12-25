// The twelve tools on invented answers (fixtures/api.mjs): what they give, what they refuse, what they never give.
// Failure modes: FAILURE_MODES.md, sections 1 (A) and 6 (E). The same tools on the real handler: tools-contract.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyring, verifyPass } from "../../account/src/pass.mjs";
import { createApi, ReadRefusal } from "../src/tools/api.mjs";
import { inputSchemaOf, runTool, TOOLS } from "../src/tools/index.mjs";
import { competitionOf, createCatalogue, seasonOf, ToolRefusal } from "../src/tools/scope.mjs";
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
  assert.equal(Object.keys(TOOLS).length, 12);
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
  assert.deepEqual(player.saison_total, { matchs: 2, titularisations: 1, minutes: 120, buts: 1, passes_decisives: 0, xg: 0.62, xa: 0.2, tirs: 6, note_agonetic: 57.1 });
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
  const paged = (url) => (url.pathname === "/api/read/player" ? json({ data: { appearances: season.slice(0, Number(url.searchParams.get("limit") ?? 25)), matches: [] }, pagination: { total: 52 } }) : null);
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

test("A5 a cancelled question stops its reads", async () => {
  const stop = new AbortController();
  stop.abort(new Error("left"));
  const { context } = setup({ signal: stop.signal, instead: () => Promise.reject(new Error("aborted")) });
  await assert.rejects(runTool("ballon_or", {}, context), /aborted/);
});

test("A6 the reads go to one exact origin, with no redirect followed and no path of the model's", async () => {
  for (const origin of ["http://read.test", "https://read.test/", "https://user@read.test"]) assert.throws(() => createApi({ origin, keyring }));
  const { context, asked } = setup();
  await runTool("fiche_joueur", { joueur: "p_aaaaa1" }, context);
  assert.ok(asked.length > 2 && asked.every(({ options }) => options.redirect === "error"));
  await assert.rejects(context.read("https://elsewhere.test/api/x"), ReadRefusal);
  await assert.rejects(context.read("/api/../account"), ReadRefusal);
});

test("A7 what does not exist is said, not made up", async () => {
  assert.deepEqual(await run("fiche_joueur", { joueur: "p_zzzzzz" }), { ok: false, value: { erreur: "Agonetic n'a pas cette donnée." } });
  assert.deepEqual(await run("fiche_selection", { selection: "Atlantide" }), { ok: false, value: { erreur: "Sélection inconnue d'Agonetic." } });
  assert.equal((await run("classement", { competition: "Ligue 1", saison: "1998/1999" })).value.saisons.length, 2);
});

test("A8 an input outside the schema never reaches a read", async () => {
  for (const [name, input] of [
    ["fiche_joueur", { joueur: "../../ops" }],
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
