import test from 'node:test';
import assert from 'node:assert/strict';
import { inOrder, minuteLabel } from '../dashboard/frontend/src/services/timeline.js';

test('added time', () => assert.equal(minuteLabel({ minute: 45, added: 2 }), '45+2’'));
test('normal time', () => assert.equal(minuteLabel({ minute: 63 }), '63’'));
test('45+2 comes before 46', () => assert.deepEqual(inOrder([{ minute: 46 }, { minute: 45, added: 2 }]).map((e) => e.minute), [45, 46]));
