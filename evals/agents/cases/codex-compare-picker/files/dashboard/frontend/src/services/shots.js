export const SHOT_FILTERS = ['all', 'goals', 'onTarget', 'headers', 'openPlay'];
const SET_PIECES = ['corner', 'free_kick', 'throw_in', 'penalty'];

export function filterShots(shots, filter) {
  if (filter === 'goals') return shots.filter((s) => s.outcome === 'goal');
  if (filter === 'onTarget') return shots.filter((s) => ['goal', 'saved'].includes(s.outcome));
  if (filter === 'headers') return shots.filter((s) => s.body === 'head');
  if (filter === 'openPlay') return shots.filter((s) => !SET_PIECES.includes(s.situation));
  return shots;
}
