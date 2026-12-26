// When the page of a match asks for the score again, in seconds. Nothing is asked for a hidden tab or a finished match.
const EVERY = { firstHalf: 20, halfTime: 60, secondHalf: 20, extraTime: 15, shootOut: 10 };

export function nextRefresh({ status, phase, kickoff }, now = Date.now(), hidden = false) {
  if (hidden || status === 'finished' || status === 'postponed') return null;
  if (status === 'live') return EVERY[phase] ?? 30;
  const wait = Math.round((Date.parse(kickoff) - now) / 1000);
  return wait > 3600 ? null : Math.max(30, Math.min(wait, 300));
}

// The answer of the live route on top of the match already on the page. An older answer never replaces a newer one.
export function mergeLive(match, live) {
  if (!live || live.matchId !== match.id || (match.updatedAt && live.updatedAt <= match.updatedAt)) return match;
  const known = new Set((match.events ?? []).map((e) => e.id));
  const events = [...(match.events ?? []), ...(live.events ?? []).filter((e) => !known.has(e.id))];
  return { ...match, ...live.score, status: live.status, phase: live.phase, updatedAt: live.updatedAt, events };
}
