/** The shots by zone of a match as CSV (plan: `exports`), made here so that the file is refused without the plan. */
export const ZONES = ["six", "central", "edge", "left", "right", "outside"];

export const shotZonesFile = ({ rows }) =>
  [
    ["side", "zone", "shots", "prior_mean", "goals", "vega_xg"],
    ...rows.map(({ side, zone, shots, mean, goals, xg }) => [
      side,
      zone,
      shots,
      mean ?? "",
      goals,
      xg ?? "",
    ]),
  ]
    .map((row) => row.join(","))
    .join("\r\n");
