/**
 * A player at another club: the formulas of backend/vega/signing.py (`vector`, `stat_terms`, `translate`), worked out from
 * the pieces it writes (api.signing_players, api.signing_clubs) and its model (api.signing_models). A test holds the two equal.
 */
const USUAL_MINUTES = 1200;
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

/** The chance's features for a player at a club. */
export function vector(player, club, winter) {
  const gap = (club.elo - player.elo) / 100, [regulars, top] = club.roles[player.role] ?? [0, 0];
  const five = club.five ? 1 : 0, w = winter ? 1 : 0;
  return [player.share, player.recent, player.starts, w, gap, Math.max(gap, 0), player.share * gap,
    (club.level - player.level) / 100, (club.elo - club.level) / 100, (player.elo - player.level) / 100,
    player.age, (player.age - 26) ** 2, player.line === "D" ? 1 : 0, player.line === "M" ? 1 : 0,
    club.league === player.league ? 1 : 0, regulars, top, ...player.skills, five, five * w];
}

/** The logit of the chance, before the fee: `price` moves it. */
export const logit = (model, player, club, winter) =>
  vector(player, club, winter).reduce((z, x, i) => z + (model.coef[i] * (x - model.mean[i])) / model.scale[i], model.intercept);

/** [expected per 90, low, high: the range holds eight times out of ten], or null where a league does not publish the stat. */
export function translate(model, player, club, stat, winter) {
  const [own, league, around] = player.rates[stat], [there, team] = club.lines[player.line][stat];
  const fitted = model.stats[player.line]?.[stat];
  if (!league || !there || !fitted) return null;
  const dx = own - league, dl = (club.level - player.level) / 100;
  const row = [1, dx, dl, dx * dl, (player.elo - player.level) / 100, (club.elo - club.level) / 100, around, team, player.age - 26, winter ? 1 : 0];
  const mean = Math.max(there + dot(row, fitted.coef), 0.01 * there);
  const spread = Math.sqrt((fitted.noise[0] * mean * 90) / USUAL_MINUTES + fitted.noise[1] * mean * mean);
  return [mean, Math.max(0, mean + fitted.range[0] * spread), mean + fitted.range[1] * spread];
}

/** What the fee adds to the logit, in millions of euros (0: free or on loan), and the chance in %, as it is shown. */
export const price = (fee, millions) => {
  const ln = Math.log1p(Math.max(millions, 0));
  return fee[0] + fee[2] * ln + fee[3] * Math.max(ln - Math.log(16), 0);
};
export const LEAST = 3, MOST = 92;
export const percent = (z) => Math.max(LEAST, Math.min(MOST, Math.round(100 / (1 + Math.exp(-z)))));

/** From September to January the next window is the winter's (signing.is_winter). */
export const isWinter = (day) => { const month = Number(day.slice(5, 7)); return month >= 9 || month === 1; };
