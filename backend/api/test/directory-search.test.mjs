/**
 * Red before code: docs/audits/2026-12-23/FAILURE_MODES_DIRECTORY_SEARCH.md, whose items name the tests.
 * A text searched in the directory with a venue, role, result or period, against a plain statement over the appearances whose
 * texts are compared here, in every state of the prepared facts; then what its statement reads.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { skip, vacuum } from "./context.mjs";
import { ask, bare, cte, everyPage, FILTERS, fold, HOME, identity, LIMIT, owner, plain, plan, reach, scans, STATES } from "./directory-search.mjs";

// Name, accents and case, alias, club, part of a club, competition, everyone, no name, signs, an accent alone, nobody. Then, from the seed's
// first player with two clubs at home, texts across his fields (A10).
const TEXTS = ["egal 7", "ÉGAL 3", "reserviste", "club large 31005", "31012", "ligue large b", "large", "joueur", "7", "la", "·", "%", "_", "\\", "\u0301", "zzzz"];

test("A1-A7, A9: the players whose text holds the search, for every filter, whatever is prepared", { skip }, async () => {
  const first = {}, [, name, one, two, league] = (await plain(HOME, true)).map((r) => r.text.match(/^(.+?) (Club large \d+) · (Club large \d+).*? (Ligue large \w)/)).find(Boolean);
  const across = [`${name} ${one}`, `${one} · ${two}`, `${name.slice(-1)} ${one} · ${two.slice(0, 6)}`, `${two.slice(-3)} ${league}`, `${name} ${one} · ${two} ${league}`,
    `${one}  ${two}`, `${name.slice(-1)} club`, "large large", "· club large"], texts = [...TEXTS, ...across];
  for (const [filter, where] of FILTERS) {
    const everyone = await plain(where, !filter.includes("minutes=0"));
    first[filter] = Object.fromEntries(texts.map((text) => [text, { wanted: everyone.filter((r) => fold(r.text).includes(fold(text))) }]));
  }
  const counts = Object.fromEntries(texts.map((text) => [text, FILTERS.map(([f]) => first[f][text].wanted.length)]));
  // The seed must exercise what each text is for.
  for (const text of ["egal 7", "ÉGAL 3", "reserviste", "club large 31005", "31012", "ligue large b", "large", "joueur", "·", ...across.slice(0, 3), across[6], across[8]])
    assert.ok(counts[text][0] > 0, `${text}: ${counts[text]}`);
  assert.deepEqual([counts["%"], counts._, counts.zzzz].flat().filter(Boolean), []);
  // Each text under each filter in two of the four states: every text and every filter meets all four.
  for (const [s, state] of Object.keys(STATES).entries()) {
    await reach(state);
    for (const [f, [filter]] of FILTERS.entries())
      await Promise.all(texts.filter((_, t) => (s + f + t) % 2 === 0).map(async (text) => {
        const name = `${filter}, ${text}, ${state}`, kept = first[filter][text], answer = bare(await ask(`${filter}&limit=${LIMIT}&q=${encodeURIComponent(text)}`));
        assert.equal(answer.total, kept.wanted.length, name);
        assert.deepEqual(answer.players.map((p) => [p.id, p.matches]), kept.wanted.slice(0, LIMIT).map((r) => [r.id, r.matches]), name);
        kept.answer ??= answer;
        assert.deepEqual(answer, kept.answer, `${name}: every field of the page`);
      }));
  }
});

test("A2, A3: a player's text is that of the matches kept, his numbers those of all of them", { skip }, async () => {
  await reach("half");
  const clubs = (await owner.query(`SELECT k.public_id id,array_agg(DISTINCT a.team_id) FILTER(WHERE ${HOME}) home,array_agg(DISTINCT a.team_id) FILTER(WHERE NOT ${HOME}) away
    FROM api.player_appearances a JOIN api.player_keys k USING(player_id) WHERE a.season_id=2025 AND a.minutes>0 GROUP BY 1`)).rows;
  const several = clubs.find((r) => r.home?.length > 1), elsewhere = clubs.find((r) => r.home && r.away?.some((t) => !r.home.includes(t)));
  assert.ok(several && elsewhere, "the seed has both cases");
  const everyone = await everyPage("venue=home&minutes=0");
  for (const club of several.home) {
    const found = (await everyPage(`venue=home&minutes=0&q=${club}`)).find((p) => p.id === several.id);
    assert.equal(found?.matches, everyone.find((p) => p.id === several.id).matches, "every home match, whatever the club");
  }
  const away = elsewhere.away.find((t) => !elsewhere.home.includes(t));
  assert.equal((await everyPage(`venue=home&minutes=0&q=${away}`)).some((p) => p.id === elsewhere.id), false, "a club of his away matches only");
  assert.equal((await everyPage(`venue=away&minutes=0&q=${away}`)).some((p) => p.id === elsewhere.id), true);
});

test("A8: with any other condition, the search keeps from its answer the players whose text matches", { skip }, async () => {
  await reach("half");
  const AWAY = "a.team_id=a.away_team_id", SINCE = "a.date>='2025-07-05'", WIN = FILTERS[2][1];
  for (const [more, where] of [["venue=home&group=O", HOME], ["result=win&pos=D", WIN], ["role=starter&sort=goals&basis=total", "a.starter"], ["venue=home&sort=score", HOME], ["result=win&ranking=goals", WIN], ["venue=home&sort=name&minutes=0", HOME],
    ["venue=away&smin=20", AWAY], ["from=2025-07-05&stats=goals:1", SINCE], ["venue=home&leagues=l_wideAA,l_wideBB", HOME],
    ["from=2025-07-05&league=l_wideBB", `${SINCE} AND a.competition_season_id=31001`], ["venue=home&teams=t_w31005,t_w31006", HOME], ["venue=home&gmin=60", HOME]]) {
    const texts = new Map((await plain(where, false)).map((r) => [r.id, fold(r.text)])), all = await everyPage(more);
    await Promise.all(["egal 7", "31005", "al", "ligue large b"].map(async (text) => {
      const everyone = all.filter((p) => texts.get(p.id).includes(text)), name = `${more}, ${text}`;
      const page = await ask(`${more}&limit=5&page=2&q=${text}`);
      assert.deepEqual([page.total, page.players], [everyone.length, everyone.slice(5, 10)], `${name}: second page, every field`);
      // The whole answer costs a statement per page: for one text that few players hold.
      if (text === "egal 7") assert.deepEqual(await everyPage(`${more}&q=${text}`), everyone, `${name}: whole`);
    }));
  }
});

test("2026-12-25 C1, C2: clubs asked with a condition: their players, with all the matches kept", { skip }, async () => {
  const CLUBS = "(31005,31006)";
  for (const state of ["half", "all"]) {
    await reach(state);
    for (const [filter, where] of FILTERS) {
      const theirs = new Set((await owner.query(`SELECT DISTINCT k.public_id id FROM api.player_appearances a JOIN api.player_keys k USING(player_id)
        WHERE a.season_id=2025 AND a.status='finished' AND a.minutes>0 AND a.team_id IN${CLUBS} AND ${where}`)).rows.map((r) => r.id));
      const wanted = (await plain(where, !filter.includes("minutes=0"))).filter((r) => theirs.has(r.id));
      assert.ok(wanted.length > 20 || filter.startsWith("from"), `${filter}: ${wanted.length}`);
      const answer = await ask(`${filter}&limit=${LIMIT}&teams=t_w31005,t_w31006`);
      assert.deepEqual([answer.total, identity(answer.players)], [wanted.length, wanted.slice(0, LIMIT).map((r) => [r.id, r.matches])], `${filter}, ${state}`);
      assert.deepEqual(identity(await everyPage(`${filter}&teams=t_w31005,t_w31006`)), wanted.map((r) => [r.id, r.matches]), `${filter}, ${state}, whole`);
    }
  }
});


for (const [text, clubs] of [["egal 7", false], ["club large 31005", true]])
  test(`B1-B3: ${text}: the details of the players who can match alone, no disk`, { skip }, async () => {
    await reach("all");
    await vacuum(owner, "agg.dated_player_facts");
    const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&q=${encodeURIComponent(text)}`), season = Number((await owner.query("SELECT count(*) n FROM api.player_appearances a WHERE season_id=2025 AND " + HOME)).rows[0].n);
    assert.equal(temp, 0, "B2");
    const facts = cte(nodes, "facts");
    assert.ok(facts["Actual Rows"] > 0 && facts["Actual Rows"] < season / 8, `B1: ${facts["Actual Rows"]} of ${season} appearances kept`);
    assert.equal(scans(nodes, "dated_player_facts").length, clubs ? 2 : 1, "B3: a second read only when a club or a competition matches");
  });

test("B4: two letters: the page's appearances alone are read whole, the season's from the index", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&q=la`), reads = scans(nodes, "dated_player_facts");
  assert.equal(temp, 0);
  assert.equal(cte(nodes, "facts"), undefined, "the season's appearances are not copied");
  assert.ok(reads.length >= 2 && reads.length <= 4, `${reads.length} reads`);
  const whole = reads.filter((n) => n["Node Type"] !== "Index Only Scan");
  assert.ok(whole.reduce((sum, n) => sum + n["Actual Rows"] * n["Actual Loops"], 0) <= LIMIT * 30, "only the page's appearances are read whole");
});

test("2026-12-25 C3: clubs asked with a condition: the appearances of their players alone", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes, temp } = await plan(`venue=home&limit=${LIMIT}&teams=t_w31005`), season = Number((await owner.query("SELECT count(*) n FROM api.player_appearances a WHERE season_id=2025 AND " + HOME)).rows[0].n);
  assert.equal(temp, 0);
  assert.ok(cte(nodes, "facts")["Actual Rows"] < season / 4, `${cte(nodes, "facts")["Actual Rows"]} of ${season} appearances kept`);
});
test("2026-12-25 C4: a page of the whole selection keeps its players' appearances alone", { skip }, async () => {
  await reach("all");
  await vacuum(owner, "agg.dated_player_facts");
  const { nodes } = await plan("from=2025-07-05&to=2025-09-20&whole=1&page=1", "4MB"), kept = cte(nodes, "page_facts");
  assert.ok(kept, "the page's appearances are kept apart");
  assert.equal(cte(nodes, "facts"), undefined, "the season's are not copied");
});
