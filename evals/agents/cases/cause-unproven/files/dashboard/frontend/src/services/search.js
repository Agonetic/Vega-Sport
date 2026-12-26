import { fold } from './fold.js';

// Every player whose name holds all the words typed, in the order of the list.
export function search(players, typed) {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return players.filter((player) => {
    const name = fold(player.name);
    return words.every((word) => name.includes(word));
  });
}
