import { fold } from './fold.js';

// The filters above the ranking: a position, a club.
export function filterRows(rows, { position = '', club = '' }) {
  return rows.filter((r) => (!position || r.position === position) && (!club || fold(r.club).includes(fold(club))));
}
