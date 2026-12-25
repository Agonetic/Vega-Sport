// The last five results of a club, newest first.
export function form(matches, club) {
  return matches
    .filter((m) => m.status === 'finished' && (m.home === club || m.away === club))
    .sort((a, b) => b.kickoff.localeCompare(a.kickoff))
    .slice(0, 5)
    .map((m) => {
      const diff = (m.home === club ? 1 : -1) * (m.homeGoals - m.awayGoals);
      return diff > 0 ? 'W' : diff < 0 ? 'L' : 'D';
    });
}
