import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/handler.mjs';

const query = async (sql, values) => [{ sql, values }];

test('a match route answers its rows', async () => {
  const answer = await handle({ path: '/api/matches/m_1/shots', season: 27, account: null }, query);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body[0].values, [27, 'm_1']);
});
test('an unknown address is a 404', async () => assert.equal((await handle({ path: '/api/nothing', season: 27, account: null }, query)).status, 404));
