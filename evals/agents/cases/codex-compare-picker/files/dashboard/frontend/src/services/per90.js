// Figures are compared per 90 minutes played. Under MIN_MINUTES a player is not ranked: one goal in 90 minutes is not a rate.
export const MIN_MINUTES = 900;
export const per90 = (value, minutes) => (minutes ? (value * 90) / minutes : 0);
export const ranked = (player) => player.minutes >= MIN_MINUTES;
