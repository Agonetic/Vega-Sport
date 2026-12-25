// PitchAPI competition IDs mapped to UEFA's official competition IDs.
export const UEFA_STANDINGS_COMPETITIONS = Object.freeze({
  l_0bfbkO: { id: "1", name: "Ligue des champions" },
  l_38d9HA: { id: "14", name: "Ligue Europa" },
  l_2WZ2tt: { id: "2019", name: "Ligue Conférence" },
});

export function uefaSeasonYear(season) {
  const match = /^(\d{4})\/(\d{4})$/.exec(String(season || ""));
  if (!match) return null;
  const start = Number(match[1]),
    end = Number(match[2]);
  return start >= 2021 && end === start + 1 ? end : null;
}

export function hasUefaStandings(competition, season) {
  return (
    Object.hasOwn(UEFA_STANDINGS_COMPETITIONS, competition || "") &&
    uefaSeasonYear(season) !== null
  );
}
