const isPair = (value) =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((item) => Number.isInteger(item) && item >= 0);

/** Two non-negative integer goals, or [null, null]: half a pair is no score. */
function historicalPair(value) {
  return isPair(value) ? [...value] : [null, null];
}

// worldcup.json writes a full-time result as {ft: [2, 1], ht: […]} or, in most editions from 1950
// to 2014 and seven matches of 2022, as [2, 1]: the same full-time result.
const scoreObject = (score) => (Array.isArray(score) ? { ft: score } : score);
const SCORE_PARTS = ["ft", "ht", "et", "p"];

/**
 * An OpenFootball score as the cup sources store it (open-cups.mjs, vega/sources/cups.py
 * score_parts): {ft, ht, et, p}, each a [home, away] pair, or null without a result. Throws on
 * anything else (an INVALID_SCORE: the edition is not written).
 */
export function openFootballScore(score) {
  if (score === undefined || score === null) return null;
  const parts = scoreObject(score);
  if (!parts || typeof parts !== "object" || Array.isArray(parts))
    throw invalidScore();
  const keys = Object.keys(parts);
  if (keys.some((key) => !SCORE_PARTS.includes(key) || !isPair(parts[key])))
    throw invalidScore();
  if (!keys.length) return null;
  // A half time or a shoot-out without the match's score is incomplete.
  if (!keys.includes("ft") && !keys.includes("et")) throw invalidScore();
  return Object.fromEntries(keys.map((key) => [key, [...parts[key]]]));
}

function invalidScore() {
  return Object.assign(new Error("Invalid OpenFootball score"), {
    code: "INVALID_SCORE",
  });
}

/** Show the final match score, with extra time distinguished from penalties. */
export function historicalScore(match) {
  const score = scoreObject(match?.score);
  const final = historicalPair(score?.final);
  if (final.every((value) => value !== null)) return final;
  const extra = historicalPair(score?.et);
  return extra.every((value) => value !== null)
    ? extra
    : historicalPair(score?.ft);
}

// A match the source says was never played (football.json: "cancelled"; the archive builders: "not_played").
const CANCELED = new Set(["not_played", "cancelled", "canceled"]);

export function historicalScoreNotes(match) {
  const notes = [];
  const score = scoreObject(match?.score);
  const extra = historicalPair(score?.et);
  const penalties = historicalPair(score?.p);
  if (extra.every((value) => value !== null)) notes.push("après prolongation");
  if (penalties.every((value) => value !== null))
    notes.push(`tirs au but ${penalties[0]} – ${penalties[1]}`);
  const fields = match?.sourceFields || {};
  if (CANCELED.has(match?.status))
    notes.push(
      `Rencontre non disputée${fields.nonmatch ? ` : ${fields.nonmatch}` : ""}`,
    );
  if ((fields.neutral || "").toLowerCase() === "yes")
    notes.push("terrain neutre");
  const comment = (fields.Comments || fields.notes || "").trim();
  if (comment && comment.toLowerCase() !== "na")
    notes.push(`Source : ${comment}`);
  return notes;
}
