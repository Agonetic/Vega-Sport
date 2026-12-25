// 2026 → « 2026-2027 »; a league played in one calendar year keeps « 2026 ».
export const seasonLabel = (start, calendarYear = false) => (calendarYear ? `${start}` : `${start}-${start + 1}`);
