const YEAR = 365.25 * 24 * 3600 * 1000;

// Age of a player on a given day, both written YYYY-MM-DD.
export function ageOn(birth, day) {
  return Math.floor((Date.parse(day) - Date.parse(birth)) / YEAR);
}
