const KEY = 'followed';

export const followed = (store) => JSON.parse(store.getItem(KEY) ?? '[]');
export function toggleFollowed(store, id) {
  const now = followed(store);
  const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
  store.setItem(KEY, JSON.stringify(next));
  return next;
}
