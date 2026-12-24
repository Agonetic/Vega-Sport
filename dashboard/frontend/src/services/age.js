// A date of birth and the age it gives. A file of its own: small, and read by views that need nothing else of
// player-bio.js.

/** { year, month, day } of « 2005-02-25 », null for anything else. */
export const isoDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(
    typeof value === "string" ? value : "",
  );
  return match ? { year: +match[1], month: +match[2], day: +match[3] } : null;
};

/** An age in whole years. */
export function ageOn(birth, today = new Date()) {
  let age = today.getUTCFullYear() - birth.year;
  const month = today.getUTCMonth() + 1;
  if (
    month < birth.month ||
    (month === birth.month && today.getUTCDate() < birth.day)
  )
    age--;
  return age;
}
