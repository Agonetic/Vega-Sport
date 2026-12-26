import { per90 } from './per90.js';

// PPDA: passes the opponent makes in his own 60 % of the pitch for each defensive action there. Low = high press.
export const ppda = (t) => (t.defensive_actions ? +(t.opponent_passes / t.defensive_actions).toFixed(1) : null);
export const recoveriesPer90 = (t) => +per90(t.high_recoveries, t.minutes).toFixed(1);
