// Coloured edge of a line of the table: Europe, play-offs, relegation.
export function zoneOf(rank, zones) {
  return zones.find((z) => rank >= z.from && rank <= z.to)?.kind ?? null;
}
