import test from 'node:test';
import assert from 'node:assert/strict';
import { halves } from '../src/routes/halves.mjs';

test('the season is bound for the partitions', () => assert.match(halves.sql, /season_id = \$1::smallint/));
test('one entry per half', () => assert.deepEqual(halves.shape([{ half: 1, home_goals: 1, away_goals: 0 }]), { halves: [{ half: 1, home: 1, away: 0 }] }));
