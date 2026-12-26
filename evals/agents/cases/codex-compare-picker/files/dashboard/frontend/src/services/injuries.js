import { dayKey } from './dates.js';

const DAY = 86400000;

// An absence of more than 90 days is « long »: the squad page puts those players apart.
export function absence(injury, today = new Date()) {
  const days = Math.max(0, Math.round((new Date(injury.until) - today) / DAY));
  return { days, long: days > 90, until: dayKey(injury.until) };
}
