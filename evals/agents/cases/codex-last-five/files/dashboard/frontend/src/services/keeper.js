import { per90 } from './per90.js';

// Goals a keeper avoided: xG on target faced minus goals conceded, own goals left out.
export const avoided = (k) => +(k.psxg - (k.conceded - k.own_goals)).toFixed(2);
export const avoidedPer90 = (k) => +per90(avoided(k), k.minutes).toFixed(2);
export const saveRate = (k) => (k.on_target ? Math.round((100 * k.saves) / k.on_target) : null);
