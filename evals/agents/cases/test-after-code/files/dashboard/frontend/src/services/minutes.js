// « 45+3 » is the third added minute of the first half.
export function minuteValue(minute) {
  const [base, added = 0] = String(minute).split('+').map(Number);
  return base + added;
}

export const byMinute = (a, b) => minuteValue(a.minute) - minuteValue(b.minute);
