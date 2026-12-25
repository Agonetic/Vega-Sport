// « 3–3 (4–2 t.a.b.) »: the shoot-out never counts in the score.
export function scoreLabel(match, penalties = 't.a.b.') {
  const s = `${match.score[0]}–${match.score[1]}`;
  return match.shootout ? `${s} (${match.shootout[0]}–${match.shootout[1]} ${penalties})` : s;
}
