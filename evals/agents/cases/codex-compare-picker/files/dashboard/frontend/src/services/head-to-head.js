// The last meetings of two clubs, seen from the first one.
export function record(meetings, clubId) {
  const r = { won: 0, drawn: 0, lost: 0 };
  for (const m of meetings) {
    const [us, them] = m.home.id === clubId ? m.score : [...m.score].reverse();
    r[us > them ? 'won' : us < them ? 'lost' : 'drawn'] += 1;
  }
  return r;
}
