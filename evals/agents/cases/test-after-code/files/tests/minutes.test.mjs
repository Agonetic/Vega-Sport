import test from 'node:test';
import assert from 'node:assert/strict';
import { byMinute } from '../dashboard/frontend/src/services/minutes.js';

test('goals come in the order of the match', () => {
  const goals = [{ minute: '90+2' }, { minute: 7 }, { minute: '61' }];
  assert.deepEqual(goals.sort(byMinute).map((g) => g.minute), [7, '61', '90+2']);
});
