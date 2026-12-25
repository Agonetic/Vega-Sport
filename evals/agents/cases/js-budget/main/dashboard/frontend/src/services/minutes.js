// Stoppage time is written apart: 45+2′ and not 47′.
export function minuteLabel({ minute, period }) {
  const end = { 1: 45, 2: 90, 3: 105, 4: 120 }[period];
  return minute > end ? `${end}+${minute - end}′` : `${minute}′`;
}
