import test from 'node:test';
import assert from 'node:assert/strict';
import {reactFixtures} from './react-runtime.mjs';
import {playerStats} from '../backend/api/src/match-families.mjs';
const { PitchExplorer, endpointKeys, media, normalizeShots, playerMetrics, safeImageUrl, xgTimeline }=await reactFixtures();

const player = {player:{id:'p_000001',name:'Player A'},team_id:'t_000001',stats:[{key:'top_stats',title:'Top stats',stats:{'Accurate passes':{key:'accurate_passes',stat:{value:4,total:4}},'Defensive actions':{key:'defensive_actions',stat:{value:1}},'Was fouled':{key:'was_fouled',stat:{value:null}}}}]};
const makeMatch = (id,league,leagueId,reliable=true) => ({id,league,leagueId,country:'FRA',season:'2026/2027',date:'2026-10-01',status:'finished',home:{id:'t_000001',name:'Home',score:1},away:{id:'t_000002',name:'Away',score:0},coverage:{teamStatsReliable:reliable,shots:reliable},shots:[],stats:[],warnings:[]});
const data = {meta:{endDate:'2026-10-01'},competitions:[],teams:[],matches:[makeMatch('m_000001','Ligue 1','l_000001'),makeMatch('m_000002','3. Liga','l_000002',false)],appearances:[{id:'m_000001:p_000001',playerId:'p_000001',name:'Player A',teamId:'t_000001',matchId:'m_000001'}]};
const makeShard = () => ({availability:{lineups:{state:'collected'},stats:{state:'collected'},players:{state:'collected'},shots:{state:'collected'}},lineups:{data:{home_team:{name:'Home'},away_team:{name:'Away'},home:{starters:[],subs:[]},away:{starters:[],subs:[]}}},stats:{data:{periods:[{period:'All',groups:[]}]}},players:{data:[structuredClone(player)]},shots:{data:{periods:[]}}});
const shards = new Map(data.matches.map(match=>[match.id,makeShard()]));
const explorer = () => new PitchExplorer({ data, redraw() {}, navigate() {}, openLocalMatch() {} });
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => structuredClone(body) });
const rejectExecutableMarkup = html => {
  assert.doesNotMatch(html, /<script(?:\s|>)/i);
  assert.doesNotMatch(html, /<img\s+src=["']?x(?:\s|>)/i);
  assert.doesNotMatch(html, /\son(?:error|load|click)=["']/i);
};

test('provider media allows only HTTPS CDN images, read through the image route, and escapes names and attributes', () => {
  const good = 'https://cdn.pitchapi.dev/images/teams/example.webp';
  assert.equal(safeImageUrl(good), '/api/assets?url=' + encodeURIComponent(good));
  for (const bad of ['javascript:alert(1)', 'data:image/svg+xml,<svg onload="alert(1)"/>', 'http://cdn.pitchapi.dev/a.png', 'https://cdn.pitchapi.dev.evil.example/a.png', 'https://cdn.pitchapi.dev@evil.example/a.png', 'https://user:secret@cdn.pitchapi.dev/a.png', '//cdn.pitchapi.dev/a.png', null]) {
    assert.equal(safeImageUrl(bad), '', String(bad));
    assert.doesNotMatch(media('Club', bad), /<img\s/);
  }
  const html = media('<script>alert(1)</script>', `${good}?name="<img src=x onerror='alert(1)'>`, 'crest" onclick="alert(1)');
  rejectExecutableMarkup(html);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /referrerpolicy="no-referrer"/i);
});

test('player metrics keep fractions and say when a metric is unknown', () => {
  const html = playerMetrics(player);
  assert.match(html, /4\/4<small>100 %<\/small>/);
  assert.match(html, /Fautes subies/);
  assert.match(html, /<dd class="missing-value">Non renseigné<\/dd>/);
});

test('every figure the API names for a match is named in the visitor\'s language, the grade out of 10', () => {
  // Every column known: the API then sends every label it has.
  const known = new Proxy({ grade: 84.37 }, { get: (row, column) => row[column] ?? 1 });
  const alike = new Set(['Corners', 'Interceptions', 'xG + xA']); // written alike in French
  for (const [layout, own] of [['outfield', 'Penaltys manqués'], ['keeper', 'Penaltys arrêtés'], ['half']]) {
    const stats = playerStats(known, layout);
    const html = playerMetrics({ stats });
    const rows = new Map([...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)/g)].map(([, name, value]) => [name, value]));
    for (const label of stats.flatMap((group) => Object.keys(group.stats)))
      if (!alike.has(label)) assert.ok(!rows.has(label), `${layout}: « ${label} » is shown as the API names it`);
    for (const name of rows.keys()) assert.doesNotMatch(name, /^\w+\.\w+/, `${layout}: the key of a text is shown`);
    if (own) assert.deepEqual([rows.has(own), rows.get('Note /10')], [true, '8,4'], layout);
  }
});

test('upcoming fixtures retain null scores instead of a zero draw', () => {
  const app = explorer();
  const fixture = { id: 'm_000001', status: 'not_started', date: '2026-11-01', time_utc: '2026-11-01T20:00:00Z', score_home: null, score_away: null, home_team: { id: 't_000001', name: 'Home' }, away_team: { id: 't_000002', name: 'Away' } };
  const normalized = app.normalizedRemote(fixture);
  assert.equal(normalized.home.score, null);
  assert.equal(normalized.away.score, null);
  assert.match(app.fixtureRow(fixture), /À venir/);
  assert.doesNotMatch(app.fixtureRow(fixture), />0\s*<span>–/);
});

test('offline season fixtures include upcoming matches', () => {
  const fixture={id:'m_000003',status:'not_started',season:'2026/2027',league:{id:'l_000001'},home_team:{name:'A'},away_team:{name:'B'},score_home:null,score_away:null};
  const app=new PitchExplorer({data:{...data,fixtures:[fixture]},redraw(){},navigate(){},openLocalMatch(){}});
  assert.equal(app.localFixtures('l_000001','2026/2027')[0].id,'m_000003');
  assert.match(app.fixtureRow(fixture),/À venir/);
});

test('documented own-goal flags are kept and excluded from cumulative xG', () => {
  const match = data.matches[0];
  const payload = { periods: [{ period: 'FirstHalf', shots: [
    { id: 's_000001', player: { id: 'p_000001', name: 'Scorer' }, team_id: match.home.id, x: 90, y: 34, expected_goals: 0.2, minute: 10, event_type: 'Goal', is_own_goal: false },
    { id: 's_000002', player: { id: 'p_000002', name: 'Own goal' }, team_id: match.away.id, x: 100, y: 34, expected_goals: 0.9, minute: 20, event_type: 'Goal', is_own_goal: true },
  ] }] };
  const shots = normalizeShots(payload);
  assert.deepEqual(shots.map(shot => [shot.type, shot.isGoal, shot.isOwnGoal]), [['Goal', true, false], ['OwnGoal', true, true]]);
  assert.match(xgTimeline({ ...match, shots }), /1 événement exclu/);
});

test('all thirteen live families use the match routes and preserve a successful null response', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    return response({ data: null });
  });
  const app = explorer();
  const match = data.matches[0];
  app.configured = true;
  for (const family of Object.keys(endpointKeys)) {
    await app.ensureEndpoint(match, family);
    const result = app.payloads.get(`${match.id}:${family}`);
    assert.equal(result.source, 'api');
    assert.equal(result.data, null);
  }
  assert.equal(calls.length, 13); // One read per family, no archive read.
  const routes = new Set(calls.map(call => call.url));
  assert.ok(routes.has(`/api/matches/${match.id}`));
  assert.ok(routes.has(`/api/matches/${match.id}/players/halves`));
  assert.ok(routes.has(`/api/matches/${match.id}/advanced/players`));
  assert.ok(routes.has(`/api/matches/${match.id}/advanced/network`));
  assert.ok(routes.has(`/api/matches/${match.id}/heatmaps`));
  assert.equal(routes.size, 13);
  assert.ok([...routes].every(route => route.startsWith(`/api/matches/${match.id}`)));
  assert.doesNotMatch(JSON.stringify(calls), /x-api-key|pk_live_|pk_test_|authorization/i);
});

test('an unconfigured backend loads known archive payloads once and keeps advanced data uncollected', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    const id = String(url).match(/^\/api\/archive\/matches\/(m_[A-Za-z0-9]{6})$/)?.[1];
    if (!id) throw new Error(`Unexpected network route: ${url}`);
    return shards.has(id) ? response(shards.get(id)) : response({}, 404);
  });
  const app = explorer();
  app.configured = false;
  app.statusKnown = true;
  for (const match of data.matches) {
    await app.ensureEndpoint(match, 'players');
    await app.ensureEndpoint(match, 'stats');
    const value = app.payloads.get(`${match.id}:players`);
    assert.equal(value.source, 'snapshot');
    assert.deepEqual(value.data, shards.get(match.id).players.data);
    await app.ensureEndpoint(match, 'advanced');
    const absent = app.payloads.get(`${match.id}:advanced`);
    assert.equal(absent.code, 'NOT_COLLECTED');
    assert.equal(Object.hasOwn(absent, 'data'), false);
  }
  assert.equal(calls.length, data.matches.length); // One archive read per match, shared by its families.
  assert.ok(calls.every(call => call.url.startsWith('/api/archive/matches/')));
  assert.doesNotMatch(JSON.stringify(calls), /x-api-key|pk_live_|pk_test_|authorization/i);
});

test('a configured backend failure does not trigger a larger archive read or send an API credential', async t => {
  const match = data.matches[0];
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), options });
    assert.ok(String(url).startsWith('/api/matches/'));
    return response({ error: { code: 'PITCHAPI_NOT_CONFIGURED', message: 'Server key missing' } }, 503);
  });
  const app = explorer();
  app.configured = true;
  await app.ensureEndpoint(match, 'lineups');
  assert.equal(app.payloads.get(`${match.id}:lineups`).code, 'PITCHAPI_NOT_CONFIGURED');
  assert.equal(Object.hasOwn(app.payloads.get(`${match.id}:lineups`), 'data'), false);
  await app.ensureEndpoint(match, 'advanced/network');
  assert.equal(app.payloads.get(`${match.id}:advanced/network`).code, 'PITCHAPI_NOT_CONFIGURED');
  assert.equal(Object.hasOwn(app.payloads.get(`${match.id}:advanced/network`), 'data'), false);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(calls), /x-api-key|pk_live_|pk_test_|authorization/i);
});

test('fixture fallback is scoped to the original competition and season, including while navigation changes', async () => {
  const app = explorer();
  const original = data.matches[0];
  const other = data.matches.find(m => m.leagueId !== original.leagueId);
  app.competitionId = original.leagueId;
  app.season = original.season;
  let releaseStatus;
  app.statusPromise = new Promise(resolve => { releaseStatus = resolve; });
  const loading = app.loadFixtures();
  app.competitionId = other.leagueId;
  app.season = other.season;
  releaseStatus();
  await loading;
  const result = app.fixtures.get(`${original.leagueId}:${original.season}`);
  assert.equal(result.source, 'snapshot');
  assert.deepEqual(result.matches.map(match => match.id), [original.id]);
});

test('explicit retry recovers a temporarily missing archive', async t => {
  const match = data.matches[0];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => ++calls <= 1 ? response({}, 404) : response(shards.get(match.id)));
  const app = explorer();
  await app.ensureEndpoint(match, 'lineups');
  assert.equal(app.payloads.get(`${match.id}:lineups`).code, 'NOT_COLLECTED');
  await app.ensureEndpoint(match, 'lineups', true);
  assert.equal(app.payloads.get(`${match.id}:lineups`).source, 'snapshot');
  assert.equal(calls, 2); // One archive read per attempt.
});
