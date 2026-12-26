// Cumulated xG of each team, as steps: the line is flat between two shots and runs to the final whistle.
export function xgSteps(match, side) {
  const steps = [{ minute: 0, xg: 0 }];
  let sum = 0;
  for (const s of match.shots.filter((x) => x.side === side).sort((a, b) => a.minute - b.minute)) {
    steps.push({ minute: s.minute, xg: sum });
    sum += s.xg;
    steps.push({ minute: s.minute, xg: sum });
  }
  return [...steps, { minute: match.minutes, xg: sum }];
}
