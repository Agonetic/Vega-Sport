/**
 * What some players did in a match, from its live events (GET /live/matches/{id}); `mine(playerId)` says whose.
 * An own goal is nobody's goal here, and the shoot-out counts for nothing.
 */
export function eventTally(events, mine) {
  const scorers = new Set(),
    sentOff = new Set();
  let goals = 0,
    assists = 0,
    yellowCards = 0;
  for (const e of events || []) {
    if (e.cancelled || e.period === "penalties") continue;
    if (e.type === "goal" || e.type === "penalty_goal") {
      if (mine(e.player)) {
        goals += 1;
        if (e.playerName) scorers.add(e.playerName);
      }
      if (mine(e.relatedPlayer)) assists += 1;
    } else if (mine(e.player)) {
      if (e.type === "yellow_card") yellowCards += 1;
      if (e.type === "red_card") sentOff.add(e.player);
    }
  }
  return {
    goals,
    assists,
    yellowCards,
    redCards: sentOff.size,
    scorers: [...scorers],
  };
}
