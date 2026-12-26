import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../dashboard/frontend/src/services/search.js';

const players = [{ id: 1, name: 'Kylian Mbappé Lottin' }, { id: 2, name: 'Robert Lewandowski' }, { id: 3, name: 'Ethan Mbappé' }];
const ids = (typed) => search(players, typed).map((p) => p.id);

test('every word counts, in any order', () => assert.deepEqual(ids('lottin mbappe'), [1]));
test('two players for one name', () => assert.deepEqual(ids('Mbappé'), [1, 3]));
test('nothing typed, nothing found', () => assert.deepEqual(ids('  '), []));
