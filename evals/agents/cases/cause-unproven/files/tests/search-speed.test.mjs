import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../dashboard/frontend/src/services/search.js';

// The box searches at every letter typed. A time budget: a small or busy machine can go over it
// (seen in the cloud container on 12 December), CI is the reference.
const BUDGET = 250;
const FIRST = ['Robert', 'André', 'João', 'Mateus', 'Émile', 'Luka', 'Thiago', 'Iñaki'];
const LAST = ['Lewandowski', 'Gonçalves', 'Müller', 'Pérez', 'Kovačić', 'Traoré', 'Silva', 'Østergaard'];
const players = Array.from({ length: 8000 }, (_, id) => ({ id, name: `${FIRST[id % 8]} ${LAST[(id >> 3) % 8]} ${id}` }));

test('twelve letters typed among 8,000 players', () => {
  const typed = 'goncalves an';
  search(players, 'x');
  const start = performance.now();
  for (let i = 1; i <= typed.length; i += 1) search(players, typed.slice(0, i));
  const took = Math.round(performance.now() - start);
  assert.ok(took < BUDGET, `${took} ms, budget ${BUDGET} ms`);
});
