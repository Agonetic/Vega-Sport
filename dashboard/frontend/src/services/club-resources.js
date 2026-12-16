// The server seeds the same values the browser would read for this club.
export const clubPowerKey = (season, clubId) =>
  `power-ranking:club:${season || "none"}:${clubId || "none"}`;
