// The home page from January to June, when the calendar-year leagues play in the season after the site's
// (docs/audits/2026-12-24/FAILURE_MODES_HOME_CALENDAR_YEAR.md, the letters below). Written before the code.
//
// "Now" is Wednesday 11 February 2026, 13:00 in Paris. The site is on 2025/2026 (the seed's Ligue 1 plays in it).
//   Brésil    l_Brazil  2025 over since December; 2026 started: 8 February (last week), 10 February (this week), then 12 and 14 February.
//   Colombie  l_Colomb  2025 over since December; 2026 starts on 14 February: no result yet.
//   Automne   l_Autumn  2026/2027 published, from 15 August 2026.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";
import { homeReadQuery, seasonAhead } from "../src/routes/home.mjs";
import { EUROPE_FOCUS } from "../../../dashboard/shared/competition-scope.js";

const FEBRUARY = Date.parse("2026-02-11T12:00:00Z");
const EUROPE = EUROPE_FOCUS.map((c) => c.id).sort().join(",");
let owner;
before(async () => {
  if (skip) return;
  const script = `
import sys
sys.path[:0] = [sys.argv[1]]
from vega.store import connect_local, Store
db = connect_local(sys.argv[2])
x = db.execute
with db.transaction():
    Store(db).season("2026/2027")
    x("INSERT INTO core.countries(code) VALUES ('BRA'), ('COL'), ('AUT') ON CONFLICT DO NOTHING")
    run = x("INSERT INTO agg.power_runs(kind,method_version,status,elo_home_advantage,finished_at) VALUES ('players','calendar','published',60,now()) RETURNING id").fetchone()[0]
    for cid, name, country, key in ((9701, 'Série A', 'BRA', 'l_Brazil'), (9702, 'Primera A', 'COL', 'l_Colomb'), (9703, 'Automne', 'AUT', 'l_Autumn')):
        x("INSERT INTO core.competitions(id,name,country_code,kind) VALUES (%s,%s,%s,'league')", (cid, name, country))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi',%s,%s)", (key, cid))
        x("INSERT INTO agg.league_levels(competition_id,entry_level,level,teams,links,linked,run_id) VALUES (%s,1600,1600,4,10,true,%s)", (cid, run))
    for eid, cid, season, label, current in ((9711, 9701, 2025, '2025', False), (9712, 9701, 2026, '2026', True), (9713, 9702, 2025, '2025', True),
                                             (9714, 9702, 2026, '2026', False), (9715, 9703, 2026, '2026/2027', False)):
        x("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (%s,%s,%s,%s,%s)", (eid, cid, season, label, current))
    for tid in range(9701, 9713):
        x("INSERT INTO core.teams(id,name,country_code) VALUES (%s,%s,%s)", (tid, 'Clube %d' % tid, 'BRA' if tid < 9705 else 'COL' if tid < 9709 else 'AUT'))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','pitchapi',%s,%s)", ('t_cy%04d' % tid, tid))
    # (id, edition, season, home, away, kick-off, score)
    matches = [(9721, 9711, 2025, 9701, 9702, '2025-12-03T20:00Z', (2, 0)), (9722, 9711, 2025, 9703, 9701, '2025-12-07T20:00Z', (1, 2)),
               (9723, 9713, 2025, 9705, 9706, '2025-12-06T20:00Z', (1, 0)),
               (9731, 9712, 2026, 9701, 9704, '2026-02-10T18:00Z', (4, 0)), (9732, 9712, 2026, 9702, 9703, '2026-02-08T18:00Z', (1, 1)),
               (9733, 9712, 2026, 9703, 9704, '2026-02-12T18:00Z', None), (9734, 9712, 2026, 9704, 9702, '2026-02-14T18:00Z', None),
               (9735, 9712, 2026, 9702, 9701, '2026-03-20T18:00Z', None),
               (9741, 9714, 2026, 9705, 9706, '2026-02-14T20:00Z', None),
               (9751, 9715, 2026, 9709, 9710, '2026-08-15T18:00Z', None),
               (9761, 1, 2025, 1, 2, '2026-02-09T19:00Z', (1, 0)), (9762, 1, 2025, 3, 4, '2026-02-13T19:00Z', None)]
    for mid, edition, season, home, away, kickoff, score in matches:
        x("""INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
             VALUES (%s,%s,%s,'pitchapi',%s,%s,%s,%s,%s,%s,%s)""",
          (mid, edition, season, 'finished' if score else 'not_started', home, away, *(score or (None, None)), kickoff[:10], kickoff))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('match','pitchapi',%s,%s)", ('m_cy%04d' % mid, mid))
    # Two scorers: (id, key, club, [(match, season, goals)]).
    for pid, key, club, played in ((9801, 'p_cy9801', 9701, [(9721, 2025, 2), (9722, 2025, 2), (9731, 2026, 3)]), (9802, 'p_cy9802', 9705, [(9723, 2025, 1)])):
        x("INSERT INTO core.players(id,name) VALUES (%s,%s)", (pid, 'Buteur %d' % pid))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi',%s,%s)", (key, pid))
        for mid, season, goals in played:
            x("INSERT INTO core.match_coverage(season_id,match_id,player_stats) VALUES (%s,%s,'ok')", (season, mid))
            x("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id) VALUES (%s,%s,%s,%s,true,105)", (season, mid, club, pid))
            x("INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,goals,touches) VALUES (%s,%s,%s,%s,90,%s,40)", (season, mid, club, pid, goals))
            x("""INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,run_id,graded_at,changed_at)
                 VALUES (%s,%s,%s,%s,%s,'M',90,2.5,2.5,%s,now(),now())""", (season, mid, pid, season, club, run))
    for eid, season, pid, club, apps, goals in ((9711, 2025, 9801, 9701, 2, 4), (9712, 2026, 9801, 9701, 1, 3), (9713, 2025, 9802, 9705, 1, 1)):
        x("""INSERT INTO agg.player_season_stats(season_id,competition_season_id,player_id,team_id,appearances,starts,minutes,goals_sum,goals_n,assists_sum,assists_n)
             VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,0,%s)""", (season, eid, pid, club, apps, apps, apps * 90, goals, apps, apps))
    for eid, first in ((9711, 9701), (9712, 9702), (9713, 9705)):
        for n in range(4):
            tid = first - first % 4 + 1 + (first % 4 - 1 + n) % 4
            x("INSERT INTO agg.standings(competition_season_id,team_id,position,played,won,drawn,lost,goals_for,goals_against,points) VALUES (%s,%s,%s,2,1,0,1,3,3,%s)", (eid, tid, n + 1, 9 - n))
    x("SELECT ops.refresh_editions()")
    x("DELETE FROM ops.dirty_editions")
`;
  const done = spawnSync("python3", ["-c", script, fileURLToPath(new URL("../..", import.meta.url)), process.env.VEGA_V2_API_NODE_TEST_DSN], { encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
});
after(() => owner?.end());

/** A handler with nothing kept, on `now`: the answer and the statements it ran. */
function on(now) {
  const statements = [];
  const handle = createHandler({
    read: (sql, values, ...rest) => (statements.push({ sql, values }), context.reader.read(sql, values, ...rest)), mediaBase: "https://media.test/", clock: () => now,
    versions: { strict: true },
  });
  return async (path, headers = {}) => {
    statements.length = 0;
    const response = await handle(new Request("https://api.test" + path, { headers })), text = await response.text();
    return { status: response.status, etag: response.headers.get("etag"), data: text ? JSON.parse(text).data : null, statements: [...statements], text };
  };
}
const home = (leagues, more = "") => `/api/read/home?season=2025/2026&leagues=${leagues}${more}`;
const main = (answer) => answer.statements.find((s) => s.sql.startsWith("/*vega:v2:home*/"));
const ids = (records) => records.map((r) => r.fixture?.id ?? r.id);

test("A5 B2 the season read ahead: from 20 December to 31 July, for a home that can hold a calendar-year league", () => {
  const at = (season, day, leagueIds = null, archive = false) => seasonAhead({ season, leagueIds }, Date.parse(day + "T12:00:00Z"), { archive });
  assert.deepEqual(at("2026/2027", "2027-02-10"), { season: "2027/2028", seasonId: 2027, before: "2027-07-01", leagueIds: null });
  for (const day of ["2026-12-20", "2027-01-01", "2027-07-31"]) assert.equal(at("2026/2027", day)?.seasonId, 2027, day);
  for (const day of ["2026-08-15", "2026-12-19", "2027-08-01", "2028-02-10"]) assert.equal(at("2026/2027", day), null, day);
  assert.equal(at("2026/2027", "2027-02-10", null, true), null);
  assert.equal(at("2026", "2027-02-10"), null);
  assert.equal(at("2026/2027", "2027-02-10", EUROPE.split(",")), null);
  assert.equal(at("2026/2027", "2027-02-10", []), null);
  assert.deepEqual(at("2026/2027", "2027-02-10", ["l_0eg6C9", "l_3FJFUl"]).leagueIds, ["l_0eg6C9", "l_3FJFUl", "l_MLS27S"]);
});

test("A1 A6 A7 all competitions: the week, the coming matches and « À l'affiche » hold the 2026 matches", { skip }, async () => {
  const { status, data } = await on(FEBRUARY)(home("all"));
  assert.equal(status, 200);
  assert.equal(data.period.start, "2026-02-09");
  assert.deepEqual(data.results.map((m) => m.id), ["m_cy9731", "m_cy9761"]);
  assert.equal(data.resultCount, 2);
  assert.deepEqual(ids(data.highlights).sort(), ["m_cy9733", "m_cy9734", "m_cy9741", "m_cy9762"]);
  assert.deepEqual(ids(data.billboard), ["m_cy9731", "m_cy9733", "m_cy9762", "m_cy9734", "m_cy9741"]);
  assert.ok(data.billboard.every((m) => Number.isFinite(m.weight)), "every match has its importance");
  assert.ok(data.billboard.find((m) => m.fixture.id === "m_cy9733").weight > 1, "the importance reads the league's level");
  assert.deepEqual(data.competitions.map((c) => c.id).sort(), ["l_3FJFUl", "l_Brazil", "l_Colomb"]);
  assert.equal(data.win.match.id, "m_cy9731");
});

test("A2 A3 one league in its 2026 season: this week, and the season's scorers since its first match", { skip }, async () => {
  const { data } = await on(FEBRUARY)(home("l_Brazil"));
  assert.equal(data.period.start, "2026-02-09");
  assert.equal(data.period.latest, false);
  assert.deepEqual(data.results.map((m) => m.id), ["m_cy9731"]);
  assert.deepEqual(ids(data.highlights).sort(), ["m_cy9733", "m_cy9734"]);
  assert.deepEqual(data.leaders.goals.map((p) => [p.playerId, p.goals, p.apps]), [["p_cy9801", 3, 1]]);
  assert.equal(data.potw.playerId, "p_cy9801");
});

test("A3 a league whose 2026 season has no result yet keeps its 2025 scorers and shows its first match", { skip }, async () => {
  const { data } = await on(FEBRUARY)(home("l_Colomb"));
  assert.deepEqual(ids(data.highlights), ["m_cy9741"]);
  assert.deepEqual(data.leaders.goals.map((p) => [p.playerId, p.goals]), [["p_cy9802", 1]]);
});

test("A4 the title race, the ranks and the season's progress stay the site's season's", { skip }, async () => {
  const ask = on(FEBRUARY), all = (await ask(home("all"))).data, league = (await ask(home("l_3FJFUl"))).data;
  assert.ok(league.tables.length === 1 && league.ranks.length > 0);
  for (const key of ["tables", "ranks", "streak", "defences", "seasonProgress", "raceOpen"]) assert.deepEqual(all[key], league[key], key);
});

test("B1 B3 Top 7 Europe + UEFA, and a league that plays no other season: the statement of one season, to the byte", { skip }, async () => {
  for (const leagues of [EUROPE, "l_3FJFUl", `${EUROPE},l_v0000001`]) {
    const answer = await on(FEBRUARY)(home(leagues)), sent = main(answer);
    assert.equal(answer.statements.length, 2, leagues);
    const plain = homeReadQuery(
      { scope: { season: "2025/2026", leagueIds: leagues.split(",").sort() }, archive: false }, new URLSearchParams(), FEBRUARY, { seasonId: 2025, ids: [1] },
    );
    assert.equal(sent.sql, plain.sql, leagues);
    assert.deepEqual(sent.values, plain.values, leagues);
  }
});

test("B2 an autumn day and an archive read one season", { skip }, async () => {
  const autumn = main(await on(Date.parse("2025-10-11T12:00:00Z"))(home("all")));
  assert.ok(!autumn.sql.includes("ANY($3::smallint[])") && autumn.values.includes(2025));
  const archive = main(await on(FEBRUARY)(home("all", "&archive=1")));
  assert.ok(!/smallint\[\]/.test(archive.sql));
});

test("B4 B5 two statements, one on a 304, and a new version with each result of a 2026 match", { skip }, async () => {
  const ask = on(FEBRUARY), path = home("l_Brazil"), first = await ask(path);
  assert.equal(first.statements.length, 2);
  const again = await ask(path, { "if-none-match": first.etag });
  assert.deepEqual([again.status, again.statements.length], [304, 1]);
  await owner.query("BEGIN");
  await owner.query("INSERT INTO ops.resource_versions(resource_kind,resource_id,version) VALUES ('competition_season',9712,50) ON CONFLICT (resource_kind,resource_id) DO UPDATE SET version=ops.resource_versions.version+1");
  await owner.query("COMMIT");
  const changed = await on(FEBRUARY)(path, { "if-none-match": first.etag });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.etag, first.etag);
});

test("B4 a read that names the publication holds the same matches", { skip }, async () => {
  const ask = on(FEBRUARY), generation = JSON.parse((await ask(home("l_Brazil"))).text).meta.generation;
  const { status, data } = await ask(home("l_Brazil", `&generation=${generation}`));
  assert.equal(status, 200);
  assert.deepEqual(data.results.map((m) => m.id), ["m_cy9731"]);
});

test("B6 no temporary block, and the two seasons' partitions only", { skip }, async () => {
  const sent = main(await on(FEBRUARY)(home("all")));
  await owner.query("SET ROLE vega_read");
  try {
    const { rows } = await owner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sent.sql}`, sent.values);
    const { Plan } = rows[0]["QUERY PLAN"][0], read = new Set();
    (function walk(node) {
      const season = /_s(\d{4})$/.exec(node["Relation Name"] || "")?.[1];
      if (season && node["Actual Loops"] > 0) read.add(season);
      for (const child of node.Plans || []) walk(child);
    })(Plan);
    assert.equal((Plan["Temp Read Blocks"] || 0) + (Plan["Temp Written Blocks"] || 0), 0);
    assert.deepEqual([...read].sort(), ["2025", "2026"]);
  } finally {
    await owner.query("RESET ROLE");
  }
});

const local = (country) => `/api/read/home-local?season=2025/2026&country=${country}`;
test("C1 the visitor's country: its 2026 matches, each competition once, and the table of the season in progress", { skip }, async () => {
  const brazil = (await on(FEBRUARY)(local("BRA"))).data;
  assert.deepEqual(brazil.competitions.map((c) => c.id), ["l_Brazil"]);
  assert.deepEqual(ids(brazil.matches), ["m_cy9731", "m_cy9733", "m_cy9734"]);
  assert.deepEqual(brazil.table.rows.map((r) => r.id)[0], "t_cy9702");
  const colombia = (await on(FEBRUARY)(local("COL"))).data;
  assert.deepEqual(ids(colombia.matches), ["m_cy9741"]);
  assert.equal(colombia.table.rows[0].id, "t_cy9705", "2025's table until the first result of 2026");
});

test("C2 a country without a calendar-year league: the same statement and answer as in one season", { skip }, async () => {
  const answer = await on(FEBRUARY)(local("FRA")), sent = answer.statements.at(-1);
  assert.deepEqual(answer.data.competitions.map((c) => c.id), ["l_3FJFUl"]);
  assert.ok(sent.values.includes(2025) && !/smallint\[\]/.test(sent.sql));
});

test("B4 C1 C3 the three homes that name the publication answer as without it; another one is refused before their statement", { skip }, async () => {
  const ask = on(FEBRUARY);
  for (const path of [home("all"), local("BRA"), "/api/read/home-favourites?season=2025/2026&leagues=all&personalPlayers=p_cy9801"]) {
    const free = await ask(path), { generation } = JSON.parse(free.text).meta;
    const pinned = await ask(`${path}&generation=${generation}`);
    assert.deepEqual([free.status, pinned.status], [200, 200], path);
    assert.deepEqual(pinned.data, free.data, path);
    assert.ok(pinned.statements.at(-1).values.some((value) => String(value) === "2025,2026"), `${path}: two seasons read`);
    const stale = await ask(`${path}&generation=${BigInt(generation) + 1n}`);
    assert.equal(stale.status, 409, path);
    assert.ok(stale.statements.every(({ sql }) => !/\bpublication AS MATERIALIZED\b/.test(sql)), `${path}: the read's statement was sent`);
  }
});

test("C3 a followed player's week holds his 2026 match, whatever the leagues chosen", { skip }, async () => {
  for (const leagues of ["all", EUROPE]) {
    const { status, data } = await on(FEBRUARY)(`/api/read/home-favourites?season=2025/2026&leagues=${leagues}&personalPlayers=p_cy9801`);
    assert.equal(status, 200);
    assert.deepEqual(data.yourPlayers.map((p) => p.matches.map((m) => m.matchId)), [["m_cy9731"]], leagues);
  }
});
