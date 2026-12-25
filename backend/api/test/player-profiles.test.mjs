// GET /api/read/players?detail=profile: a selection's profiles alone, validated by what
// they are made from (the scope's editions) and not by the publication.
// Daily grades can change without minutes, edition versions or a new publication.
// A correction between resolving the scope and selecting the body must not attach
// a new page to an old version, even if the global generation never changed.
// An edition added between those statements invalidates the plan's bound IDs.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { createHandler } from "../src/handler.mjs";
import { context, get, profilesAlone, skip } from "./context.mjs";

const list = "/api/read/players?season=2025/2026&leagues=all&basis=total&sort=name&direction=asc&minutes=0";
const profiles = list + "&detail=profile";
const dated = [profiles, list].map(url => url + "&from=2025-09-01&whole=1");
const queries = (response) => Number(/desc="(\d+) quer/.exec(response.headers.get("server-timing"))[1]);

let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
});
after(() => owner?.end());

test("the profiles are the list's, without what a list adds to them", { skip }, async () => {
  const full = (await get(list)).body;
  const { response, body } = await get(profiles);
  assert.equal(response.status, 200);
  assert.ok(full.data.players.length > 1);
  assert.deepEqual(body.data.players, profilesAlone(full.data.players));
  assert.ok(full.data.players.every((p) => p.profile.identity.id && p.profile.latest.id), "the list keeps them whole");
  assert.deepEqual(body.data.teams, full.data.teams);
  assert.deepEqual(body.pagination, full.pagination);
  // Resolve the IDs, then read the selection and its version together.
  assert.equal(queries(response), 2);
  assert.match(body.meta.version, /^[a-f0-9]{16}$/);
  assert.match(response.headers.get("etag"), /^W\/"players-profile-[a-f0-9]{64}"$/);
  // The same when the appearances are read (a venue is asked), and for a role group.
  for (const filter of ["&venue=home", "&group=O", "&whole=1"]) {
    const wide = (await get(list + filter)).body,
      light = (await get(profiles + filter)).body;
    assert.deepEqual(light.data.players, profilesAlone(wide.data.players), filter);
    assert.equal(light.meta.version, body.meta.version, "one version for a scope, whatever is selected in it");
  }
  assert.equal((await get("/api/dashboard/manifest")).body.capabilities.playerProfiles, true);
});

test("whoever holds the answer is told it is unchanged, without working it out", { skip }, async () => {
  const first = await get(profiles);
  const etag = first.response.headers.get("etag");
  const again = await get(profiles, { "if-none-match": etag });
  assert.equal(again.response.status, 304);
  assert.equal(again.response.headers.get("etag"), etag);
  // Resolve the IDs and version together without reading the selection.
  assert.equal(queries(again.response), 1);
  assert.match(again.response.headers.get("cache-control"), /s-maxage=300/);
  // Another selection of the same scope is another answer.
  assert.equal((await get(profiles + "&group=O", { "if-none-match": etag })).response.status, 200);
});

test("it is fenced by its version, never by the publication", { skip }, async () => {
  const { body } = await get(profiles);
  assert.equal((await get(profiles + "&v=" + body.meta.version)).response.status, 200);
  const stale = await get(profiles + "&v=" + "0".repeat(16));
  assert.equal(stale.response.status, 409);
  assert.equal(stale.body.error.code, "PUBLICATION_CHANGED");
  for (const bad of ["&generation=7", "&v=xyz", "&detail=full"]) assert.equal((await get(profiles + bad)).response.status, 400, bad);
  // Directory reads are now also versioned (GH #394 SP-7): a profile version mismatches the directory shape -> 409,
  // while combining generation= and v= stays 400.
  assert.equal((await get(list + "&v=" + body.meta.version)).response.status, 409);
  assert.equal((await get(list + "&generation=7&v=" + body.meta.version)).response.status, 400);
});

test("the version changes with an edition, with its rows and with the day", { skip }, async () => {
  const read = async () => {
    const { response, body } = await get(profiles);
    return { version: body.meta.version, etag: response.headers.get("etag") };
  };
  const start = await read();
  assert.deepEqual(await read(), start);
  // A publication alone changes nothing: another resource's version.
  await owner.query("INSERT INTO ops.resource_versions(resource_kind,resource_id) VALUES ('home',1) ON CONFLICT(resource_kind,resource_id) DO UPDATE SET version=ops.resource_versions.version+1");
  await owner.query("UPDATE ops.publication SET generation=generation+1");
  try {
    assert.deepEqual(await read(), start);
  } finally {
    await owner.query("UPDATE ops.publication SET generation=generation-1");
  }
  // An edition of the scope written again.
  const { rows: [edition] } = await owner.query("SELECT competition_season_id AS id FROM agg.player_list_editions ORDER BY 1 LIMIT 1");
  await owner.query(
    "INSERT INTO ops.resource_versions(resource_kind,resource_id) VALUES ('competition_season',$1) ON CONFLICT(resource_kind,resource_id) DO UPDATE SET version=ops.resource_versions.version+1",
    [edition.id],
  );
  const written = await read();
  assert.notEqual(written.version, start.version);
  assert.equal((await get(profiles, { "if-none-match": start.etag })).response.status, 200);
  // Its rows recounted without a version (the daily pass).
  await owner.query("UPDATE agg.player_list_editions SET total_minutes=total_minutes+1 WHERE ctid=(SELECT ctid FROM agg.player_list_editions LIMIT 1)");
  const recounted = await read();
  assert.notEqual(recounted.version, written.version);
  // The next day: a name or an image is not in the version, and stays a day at most.
  const saved = context.now;
  try {
    context.now += 86_400_000;
    assert.notEqual((await read()).version, recounted.version);
  } finally {
    context.now = saved;
  }
});

test("daily regrading in either award year invalidates dated pages without evicting on unrelated runs", { skip }, async () => {
  const grade = result => result.body.data.players.find(p => p.id === "p_aaaab1").profile.grade;
  const generation = async () => (await owner.query("SELECT generation FROM api.publication")).rows[0].generation;
  const before = await generation();
  for (const season of [2024, 2025]) {
    const prior = await Promise.all(dated.map(url => get(url)));
    const held = i => ({ "if-none-match": prior[i].response.headers.get("etag") });
    const { rows: [run] } = await owner.query(`INSERT INTO agg.power_runs(kind,season_id,method_version,status)
      VALUES ('players',$1,'grade-test','running') RETURNING id`, [season]);
    for (const [i, url] of dated.entries()) {
      const cached = await get(url, held(i));
      assert.equal(cached.response.status, 304, "an unpublished run cannot change the response");
      assert.equal(queries(cached.response), 1);
    }
    // Same transaction as power.refresh_players. An earlier award year can
    // grade the following sporting season, even with no ranked players.
    await owner.query("BEGIN");
    try {
      await owner.query("UPDATE agg.power_runs SET status='superseded' WHERE kind='players' AND status='published' AND season_id=$1", [season]);
      await owner.query("UPDATE agg.power_runs SET status='published',finished_at=now() WHERE id=$1", [run.id]);
      await owner.query(`UPDATE agg.player_match_grades SET z=z-1,award_season=$1,run_id=$2
                         WHERE season_id=2025 AND match_id=1 AND player_id=101`, [season, run.id]);
      await owner.query("COMMIT");
    } catch (error) {
      await owner.query("ROLLBACK");
      throw error;
    }
    for (const [i, url] of dated.entries()) {
      const current = await get(url, held(i));
      assert.equal(current.response.status, 200, url);
      assert.notEqual(current.body.meta.version, prior[i].body.meta.version);
      assert.notEqual(grade(current), grade(prior[i]));
      assert.equal((await get(url + "&v=" + prior[i].body.meta.version)).response.status, 409);
    }
  }
  const prior = await Promise.all(dated.map(url => get(url)));
  await owner.query("INSERT INTO agg.power_runs(kind,season_id,method_version,status,finished_at) VALUES ('players',2023,'grade-test','published',now())");
  for (const [i, url] of dated.entries())
    assert.equal((await get(url, { "if-none-match": prior[i].response.headers.get("etag") })).response.status, 304);
  assert.equal(await generation(), before);
});

for (const url of dated) {
  const kind = url.includes("detail=profile") ? "profile" : "directory";
  for (const pinned of [true, false]) {
    test(`${kind} ${pinned ? "pinned" : "first"} page handles an edition correction before the body, same generation`, { skip }, async () => {
      const prior = await get(url);
      let selections = 0;
      const handle = createHandler({
        clock: () => context.now,
        read: async (sql, ...rest) => {
          if (sql.includes("/*vega:v2:players")) {
            selections++;
            await owner.query(`BEGIN;
              UPDATE core.player_match_stats SET goals=coalesce(goals,0)+1 WHERE season_id=2025 AND match_id=1 AND player_id=101;
              INSERT INTO ops.resource_versions(resource_kind,resource_id) VALUES ('competition_season',1)
              ON CONFLICT(resource_kind,resource_id) DO UPDATE SET version=ops.resource_versions.version+1;
              COMMIT`);
          }
          return context.reader.read(sql, ...rest);
        },
      });
      const response = await handle(new Request("https://api.test" + url + (pinned ? "&v=" + prior.body.meta.version : "")));
      const body = await response.json();
      assert.equal(selections, 1, "do not rerun the comparison");
      const after = await get(url);
      assert.equal(after.body.meta.generation, prior.body.meta.generation);
      assert.notEqual(after.body.meta.version, prior.body.meta.version);
      assert.notDeepEqual(after.body.data, prior.body.data);
      if (pinned) {
        assert.equal(response.status, 409);
        assert.equal(body.error.code, "PUBLICATION_CHANGED");
      } else {
        assert.equal(response.status, 200);
        assert.deepEqual(body.data, after.body.data);
        assert.equal(body.meta.version, after.body.meta.version);
        assert.equal(response.headers.get("etag"), after.response.headers.get("etag"));
      }
    });
  }
}

test("a new edition between scope and body cannot label a selection of the old edition IDs", { skip }, async () => {
  const url = dated[0];
  const handle = createHandler({
    clock: () => context.now,
    read: async (sql, ...rest) => {
      if (sql.includes("/*vega:v2:players")) {
        await owner.query(`WITH added AS (INSERT INTO core.competitions(name,kind) VALUES ('New competition','league') RETURNING id)
          INSERT INTO core.competition_seasons(competition_id,season_id,native_label,is_current)
          SELECT id,2025,'2025/2026',true FROM added`);
      }
      return context.reader.read(sql, ...rest);
    },
  });
  const response = await handle(new Request("https://api.test" + url));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).error.code, "PUBLICATION_CHANGED");
  assert.equal((await get(url)).response.status, 200);
});
