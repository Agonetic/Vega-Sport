import { per90 } from './per90.js';

export const cardsPerMatch = (r) => +per90(r.yellow + r.red, r.minutes).toFixed(1);
export const strict = (r, average) => cardsPerMatch(r) > 1.2 * average;
