/** The shots by zone of a match as CSV (plan: `exports`), made here so that the file is refused without the plan. */
export const ZONES = ["six", "central", "edge", "left", "right", "outside"];
/** The words the page sends with its figures, in its language: the columns, the two clubs and the zones. */
export const WORDS = [
  "team",
  "area",
  "count",
  "mean",
  "goals",
  "home",
  "away",
  ...ZONES,
];

/** `comma`: the language writes its decimals with a comma, and its spreadsheets then expect « ; » between columns. */
export const shotZonesFile = ({ rows, words, comma }) => {
  const figure = (value) => {
    if (value == null) return "";
    const text = String(Math.round(value * 100) / 100);
    return comma ? text.replace(".", ",") : text;
  };
  // A name never starts a formula, nor breaks its cell.
  const word = (key) =>
    `"${words[key].replace(/^[=+@-]+/, "").replaceAll('"', '""')}"`;
  // Our average is not known for every zone, nor for every match: without any, its column would stay empty.
  const hasMean = rows.some(({ mean }) => mean != null);
  return (
    // The mark that tells a spreadsheet the file is in UTF-8.
    "\uFEFF" +
    [
      [
        ...["team", "area", "count", ...(hasMean ? ["mean"] : []), "goals"].map(
          word,
        ),
        "xG",
      ],
      ...rows.map(({ side, zone, shots, mean, goals, xg }) => [
        word(side),
        word(zone),
        shots,
        ...(hasMean ? [figure(mean)] : []),
        goals,
        figure(xg),
      ]),
    ]
      .map((row) => row.join(comma ? ";" : ","))
      .join("\r\n")
  );
};
