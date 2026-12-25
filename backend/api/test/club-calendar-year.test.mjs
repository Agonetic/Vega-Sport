// The clubs whose page opens on the next season from January to June (docs/audits/2026-12-25/FAILURE_MODES_CLUB_CALENDAR_YEAR.md, A; the
// numbers in the names). Written before the code.
//
// "Now" is 20 March 2026. The site is on 2025/2026. The calendar-year leagues' 2026 is filed under 2026/2027.
//   Brésil    2025 over since December. 2026: A and B have played (10 March), C and D start on 25 March, E was relegated. M and N played on
//             18 March: the result is known, not the statistics.
//   Norvège   2026: F and G have played (15 March). F is still in the Champions League (2025/2026) until April.
//   Mexique   H and I are in the middle of 2025/2026. H played twice in the CONCACAF cup, filed under 2026/2027, against J, whose own
//             season is over.
//   Automne   K and L are in the middle of 2025/2026. Their 2026/2027 calendar is published: qualifiers on 7 July, league from 15 August.
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";

const MANIFEST = "/api/dashboard/manifest";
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
    x("INSERT INTO core.countries(code) VALUES ('BRA'), ('NOR'), ('MEX'), ('AUT') ON CONFLICT DO NOTHING")
    for cid, name, country, key in ((9801, 'Série A', 'BRA', 'l_BraYea'), (9802, 'Eliteserien', 'NOR', 'l_NorYea'), (9803, 'Liga MX', 'MEX', 'l_MexAut'),
                                    (9804, 'Coupe CONCACAF', None, 'l_CncCup'), (9805, 'Ligue des champions', None, 'l_UefCup'), (9806, 'Automne', 'AUT', 'l_AutAut')):
        x("INSERT INTO core.competitions(id,name,country_code) VALUES (%s,%s,%s)", (cid, name, country))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi',%s,%s)", (key, cid))
    for eid, cid, season, label in ((9811, 9801, 2025, '2025'), (9812, 9801, 2026, '2026'), (9821, 9802, 2025, '2025'), (9822, 9802, 2026, '2026'),
                                    (9831, 9803, 2025, '2025/2026'), (9842, 9804, 2026, '2026'), (9851, 9805, 2025, '2025/2026'),
                                    (9861, 9806, 2025, '2025/2026'), (9862, 9806, 2026, '2026/2027')):
        x("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (%s,%s,%s,%s,false)", (eid, cid, season, label))
    A, B, C, D, E, F, G, H, I, J, K, L, M, N = clubs = range(9801, 9815)
    for tid in clubs:
        x("INSERT INTO core.teams(id,name) VALUES (%s,%s)", (tid, 'Club ' + chr(65 + tid - 9801)))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','pitchapi',%s,%s)", ('t_cal00' + chr(65 + tid - 9801), tid))
    # (edition, season, home, away, day, over: 1 with its statistics, 2 without)
    matches = [(9811, 2025, A, E, '2025-12-03', 1), (9811, 2025, B, C, '2025-12-03', 1), (9811, 2025, D, E, '2025-12-07', 1),
               (9812, 2026, A, B, '2026-03-10', 1), (9812, 2026, C, D, '2026-03-25', 0), (9812, 2026, B, C, '2026-04-02', 0), (9812, 2026, D, A, '2026-11-20', 0), (9812, 2026, M, N, '2026-03-18', 2),
               (9821, 2025, F, G, '2025-11-20', 1), (9851, 2025, F, K, '2026-02-18', 1), (9851, 2025, K, F, '2026-04-07', 0),
               (9822, 2026, F, G, '2026-03-15', 1), (9822, 2026, G, F, '2026-04-12', 0), (9822, 2026, F, G, '2026-05-10', 0),
               (9831, 2025, H, I, '2026-01-20', 1), (9831, 2025, I, H, '2026-02-20', 1), (9831, 2025, H, I, '2026-05-03', 0),
               (9842, 2026, H, J, '2026-02-04', 1), (9842, 2026, J, H, '2026-02-11', 1),
               (9861, 2025, K, L, '2026-02-01', 1), (9861, 2025, L, K, '2026-05-16', 0),
               (9862, 2026, K, L, '2026-07-07', 0), (9862, 2026, L, K, '2026-08-15', 0)]
    for n, (edition, season, home, away, day, over) in enumerate(matches):
        x("""INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
             VALUES (%s,%s,%s,'pitchapi',%s,%s,%s,%s,%s,%s,%s)""",
          (9871 + n, edition, season, 'finished' if over else 'not_started', home, away, over or None, 0 if over else None, day, day + 'T19:00Z'))
        if over == 1:
            x("INSERT INTO core.match_coverage(season_id,match_id,player_stats) VALUES (%s,%s,'ok')", (season, 9871 + n))
    x("SELECT ops.refresh_editions()")
    x("DELETE FROM ops.dirty_editions")
`;
  const done = spawnSync("python3", ["-c", script, fileURLToPath(new URL("../..", import.meta.url)), process.env.VEGA_V2_API_NODE_TEST_DSN], { encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
});
after(() => owner?.end());

/** The manifest on a day, and the statements it ran. */
async function manifest(day) {
  const statements = [];
  const handle = createHandler({
    read: (sql, values, ...rest) => (statements.push({ sql, values }), context.reader.read(sql, values, ...rest)), mediaBase: "https://media.test/",
    clock: () => Date.parse(day + "T12:00:00Z"), versions: { strict: true },
  });
  const response = await handle(new Request("https://api.test" + MANIFEST));
  return { status: response.status, body: await response.json(), statements };
}
const named = ({ body }) => (body.clubsAhead?.clubs || []).map((id) => id.replace("t_cal00", "")).join("");

test("A1 A2 A2b A3 A4 A5 A6 the clubs already playing in the next season", { skip }, async () => {
  const read = await manifest("2026-03-20");
  assert.equal(read.status, 200);
  assert.equal(read.body.defaultSeason, "2025/2026");
  assert.equal(read.body.clubsAhead.season, "2026/2027");
  assert.equal(named(read), "ABFGJ", "not C and D (no match yet), E (relegated), H and I (their league is in the site's season), K and L (autumn), M and N (no statistics)");
  assert.deepEqual(Object.keys(read.body.clubsAhead), ["season", "clubs"]);
  assert.equal(read.statements.length, 1, "A9: one statement");
});

test("A7 from August to December, and without the next season: no field, one and the same statement", { skip }, async () => {
  const [autumn, december] = [await manifest("2025-09-06"), await manifest("2025-12-31")];
  for (const read of [autumn, december]) {
    assert.equal("clubsAhead" in read.body, false);
    assert.equal(read.statements.length, 1);
    assert.doesNotMatch(read.statements[0].sql, /api\.fixtures/, "the matches are not read");
  }
  assert.equal(autumn.statements[0].sql, december.statements[0].sql);
  const later = await manifest("2027-02-10");
  assert.equal("clubsAhead" in later.body, false, "2027/2028 is not in the base");
});

test("A8 no field from the day the site opens the next season", { skip }, async () => {
  const [before, day] = [await manifest("2026-07-06"), await manifest("2026-07-07")];
  assert.deepEqual([before.body.defaultSeason, named(before)], ["2025/2026", "ABFGJ"]);
  assert.deepEqual([day.body.defaultSeason, "clubsAhead" in day.body], ["2026/2027", false]);
});

test("A9 no temporary block, and the matches of the two seasons only", { skip }, async () => {
  const [{ sql, values }] = (await manifest("2026-03-20")).statements;
  assert.deepEqual(values, [2026]);
  const { rows: [row] } = await owner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, values);
  const { Plan } = row["QUERY PLAN"][0];
  assert.equal((Plan["Temp Read Blocks"] || 0) + (Plan["Temp Written Blocks"] || 0), 0);
});
